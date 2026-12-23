"""Linux integration tests. Never start an X client or server outside bubblewrap."""

import base64
import json
import os
from pathlib import Path
import struct
import subprocess
import unittest
import zlib


TURN = Path(__file__).resolve().parents[1] / "src-tauri/src/turn"
SCRIPT = (TURN / "computer.py").read_text()
BOOTSTRAP = (TURN / "sandbox.py").read_text()
COMMAND = "/usr/bin/python3 -I demo.py"

# A disposable project app. Only the test's X server sees these windows or events.
APP = r'''
import ctypes as C
import os, socket, sys, time

assert os.getcwd() == '/project' and os.environ['DISPLAY'].startswith(':')
assert 'WAYLAND_DISPLAY' not in os.environ and 'XAUTHORITY' not in os.environ
assert os.environ['HOME'] == '/tmp/home' and not os.path.exists('/home')
assert not os.path.exists('/run/user') and all(name == 'lo' for _, name in socket.if_nameindex())
print('secret stdout', flush=True)
print('secret stderr', file=sys.stderr)
x = C.CDLL('libX11.so.6')
x.XOpenDisplay.restype = C.c_void_p
d = C.c_void_p(x.XOpenDisplay(os.environ['DISPLAY'].encode()))
assert d.value
root = x.XDefaultRootWindow(d)
w = x.XCreateSimpleWindow(d, root, 40, 30, 240, 120, 0, 0, 0x214365)
x.XStoreName(d, w, b'Fixture')
x.XSelectInput(d, w, 1 | 4)  # KeyPressMask, ButtonPressMask
x.XMapWindow(d, w)
other = x.XCreateSimpleWindow(d, root, 400, 200, 100, 80, 0, 0, 0xffffff)
x.XStoreName(d, other, b'Other')
x.XMapWindow(d, other)
hidden = x.XCreateSimpleWindow(d, root, 0, 0, 1, 1, 0, 0, 0)
x.XStoreName(d, hidden, b'secret hidden window')
x.XSync(d, 0)

if 'noise' in sys.argv:
    x.XGetImage.restype = x.XDefaultGC.restype = C.c_void_p
    image = C.c_void_p(x.XGetImage(d, root, 0, 0, 1024, 768, C.c_ulong(-1), 2))
    pixels = C.c_void_p.from_address(image.value + C.sizeof(C.c_int) * 4)
    C.memmove(pixels, os.urandom(1024 * 768 * 4), 1024 * 768 * 4)
    x.XPutImage(d, root, C.c_void_p(x.XDefaultGC(d, 0)), image, 0, 0, 0, 0, 1024, 768)
    x.XSync(d, 0)

event = (C.c_long * 24)()
text = b''
clicked = None
wheel = []
while True:
    x.XNextEvent(d, event)
    kind = C.c_int.from_buffer(event).value
    if kind == 4:
        clicked = time.monotonic()
        # XButtonEvent.button follows the four coordinates and modifier state.
        button = C.c_uint.from_buffer(event, C.sizeof(C.c_long) * 8 + 20).value
        if button >= 4:
            wheel.append(button)
            if wheel == [5, 5, 4, 6, 7]:
                x.XStoreName(d, w, b'Scrolled')
                x.XFlush(d)
    if kind == 2 and clicked is not None and time.monotonic() - clicked >= 0.1:
        buf = C.create_string_buffer(8)
        size = x.XLookupString(event, buf, len(buf), None, None)
        text += buf.raw[:size]
        if text == b'Hi, X!+\x01\r':
            title = b'Received: caf\xc3\xa9\nOK' + b'.' * 500
            x.XChangeProperty(d, w, x.XInternAtom(d, b'_NET_WM_NAME', 0),
                              x.XInternAtom(d, b'UTF8_STRING', 0), 8, 0, title, len(title))
            x.XSetWindowBackground(d, w, 0x138f44)
            x.XClearWindow(d, w)
            x.XFlush(d)
'''


class ComputerTest(unittest.TestCase):
    def invoke(self, data, *, failure=False, server=None, followups=()):
        args = [
            "/usr/bin/bwrap", "--unshare-all", "--unshare-user", "--disable-userns", "--cap-drop", "ALL",
            "--new-session", "--die-with-parent", "--clearenv", "--ro-bind", "/usr", "/usr",
            "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/bin", "/bin",
            "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--dir", "/tmp/home",
            "--ro-bind", "/etc/fonts", "/etc/fonts", "--dir", "/project", "--chdir", "/project",
        ]
        with os.fdopen(os.memfd_create("fixture"), "w+b") as fixture:
            fixture.write((server or APP).encode())
            fixture.seek(0)
            fd = str(fixture.fileno())
            if server:
                args += ["--ro-bind", "/usr/bin/Xvfb", "/private-xvfb", "--perms", "0700",
                         "--ro-bind-data", fd, "/usr/bin/Xvfb"]
            else:
                args += ["--file", fd, "/project/demo.py"]
            args += ["--", "/usr/bin/python3", "-I", "-c", BOOTSTRAP, "computer_use", SCRIPT, "", ""]
            steps = (data, *followups)
            payload = "".join((s if isinstance(s, str) else json.dumps(s)) + "\n" for s in steps)
            result = subprocess.run(args, env={}, capture_output=True, input=payload.encode(),
                                    pass_fds=[fixture.fileno()], timeout=25)
        self.assertEqual(result.stderr, b"")
        self.assertNotIn(b"secret", result.stdout)
        replies = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual(len(replies), len(steps))
        for reply in replies:
            self.assertEqual(reply.keys(), {"text", "image"})
        self.assertEqual(result.returncode, 2 if failure else 0, reply["text"])
        if failure:
            self.assertTrue(reply["text"].startswith("Computer use failed: "))
            self.assertEqual(reply["image"], "")
            self.assertLess(len(json.dumps(reply)), 256)
        return replies if followups else reply

    def pixels(self, reply, width=1024, height=768):
        self.assertLessEqual(len(reply["image"]), 1024 * 1024)
        png = base64.b64decode(reply["image"], validate=True)
        self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
        chunks = {}
        offset = 8
        while offset < len(png):
            size, name = struct.unpack_from(">I4s", png, offset)
            end = offset + 8 + size
            chunks[name] = png[offset + 8:end]
            self.assertEqual(struct.unpack_from(">I", png, end)[0], zlib.crc32(png[offset + 4:end]))
            offset = end + 4
        self.assertEqual(chunks[b"IEND"], b"")
        self.assertEqual(struct.unpack(">IIBBBBB", chunks[b"IHDR"]), (width, height, 8, 2, 0, 0, 0))
        pixels = zlib.decompress(chunks[b"IDAT"])
        stride = width * 3 + 1
        self.assertEqual(len(pixels), height * stride)
        self.assertEqual(pixels[::stride], bytes(height))
        return pixels[50 * stride + 1 + 3 * 60:50 * stride + 1 + 3 * 61]

    def test_click_wait_type_and_key_on_fresh_displays(self):
        actions = [
            {"type": "click", "x": 60, "y": 50}, {"type": "wait", "ms": 200},
            {"type": "type", "text": "Hi, X!+"}, {"type": "key", "key": "ctrl+a"},
            {"type": "key", "key": "Return"},
        ]
        reply = self.invoke({"command": COMMAND, "actions": actions})
        self.assertIn("240x120 at (40,30): Received: caf\xe9 OK", reply["text"])
        self.assertIn("Other", reply["text"])
        self.assertLess(len(reply["text"]), 256)
        self.assertEqual(self.pixels(reply), b"\x13\x8f\x44")
        fresh = self.invoke({"command": COMMAND})
        self.assertIn("Fixture", fresh["text"])
        self.assertEqual(self.pixels(fresh), b"\x21\x43\x65")

    def test_incompressible_screen(self):
        reply = self.invoke({"command": COMMAND + " noise", "actions": [{"type": "wait", "ms": 200}]})
        self.assertIn("double image coordinates", reply["text"])
        self.pixels(reply, 512, 384)

    def test_same_private_app_survives_scrolling_typing_and_inspection(self):
        scroll = [{"type": "scroll", "x": 60, "y": 50, "direction": direction, "amount": amount}
                  for direction, amount in (("down", 2), ("up", 1), ("left", 1), ("right", 1))]
        first, second, third, fourth = self.invoke({"command": COMMAND}, followups=[
            {"actions": scroll, "capture": False},
            {"actions": [{"type": "click", "x": 60, "y": 50}, {"type": "wait", "ms": 200},
                         {"type": "type", "text": "Hi, X!+"}, {"type": "key", "key": "ctrl+a"},
                         {"type": "key", "key": "Enter"}]},
            {"actions": []},
        ])
        self.assertIn("Fixture", first["text"])
        self.assertEqual(second["image"], "")
        self.assertIn("Scrolled", second["text"])
        for reply in (third, fourth):
            self.assertIn("Received:", reply["text"])
            self.assertEqual(self.pixels(reply), b"\x13\x8f\x44")

    def test_missing_command_and_replacement_rejected_by_worker(self):
        self.invoke({"actions": []}, failure=True)
        replies = self.invoke({"command": COMMAND}, failure=True, followups=[{"command": COMMAND}])
        self.assertIn("current display", replies[1]["text"])

    def test_unsafe_tree_rechecked_before_next_step(self):
        replies = self.invoke({"command": "mkfifo pipe && " + COMMAND}, failure=True,
                              followups=[{"actions": []}])
        self.assertIn("Fixture", replies[0]["text"])
        self.assertIn("Unsafe project tree", replies[1]["text"])

    def test_browser_key_names_and_missing_command(self):
        result = self.invoke({"command": COMMAND, "actions": [
            {"type": "key", "key": key} for key in
            ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space", "Enter", "Backspace"]]})
        self.assertIn("Completed 7 actions", result["text"])
        result = self.invoke({"command": "unavailable-private-command"}, failure=True)
        self.assertIn("Command not found", result["text"])
        self.assertNotIn("unavailable-private-command", result["text"])

    def test_rejects_invalid_requests_before_launch(self):
        for invalid in ["secret", {}, {"command": "", "actions": []},
                        {"command": "x" * 8193, "actions": []},
                        {"command": COMMAND, "actions": [], "display": ":0"}]:
            with self.subTest(request=str(invalid)[:24]):
                self.invoke(invalid, failure=True)
        for actions in [
            None, [None], [{"type": "wait", "ms": 0}] * 17,
            [{"type": "click", "x": 1024, "y": 50}], [{"type": "click", "x": 0, "y": True}],
            [{"type": "scroll", "x": 1, "y": 2, "amount": 3, "direction": "wrong"}],
            [{"type": "scroll", "x": 1, "y": 2, "amount": 21, "direction": "down"}],
            [{"type": "scroll", "x": 1, "y": 2, "amount": False, "direction": "down"}],
            [{"type": "scroll", "x": -1, "y": 2, "amount": 2, "direction": "up"}],
            [{"type": "wait", "ms": -1}], [{"type": "wait", "ms": 5001}],
            [{"type": "wait", "ms": 4000}] * 3, [{"type": "wait", "ms": 0, "extra": 1}],
            [{"type": "type", "text": "a" * 513}] * 2, [{"type": "type", "text": "\x00"}],
            [{"type": "type", "text": "\xe9"}], [{"type": "key", "key": "secret+1"}],
            [{"type": "key", "key": "secretNonexistentKey"}], [{"type": "secret"}],
        ]:
            with self.subTest(actions=str(actions)[:60]):
                reply = self.invoke({"command": "exit 1", "actions": actions}, failure=True)
                self.assertNotIn("command failed", reply["text"])

    def test_command_failure_is_private(self):
        result = self.invoke({"command": "printf secret; printf secret >&2; exit 7", "actions": []},
                             failure=True)
        self.assertIn("command failed", result["text"])

    def test_no_display_fallback(self):
        result = self.invoke({"command": COMMAND, "actions": []}, failure=True,
                             server="#!/usr/bin/bash\nprintf secret >&2\nexit 1\n")
        self.assertIn("start a private Xvfb", result["text"])

    def test_display_loss_is_json(self):
        result = self.invoke({"command": "sleep 30", "actions": []}, failure=True,
                             server='#!/usr/bin/bash\nexec /usr/bin/timeout 1 /private-xvfb "$@"\n')
        self.assertIn("display stopped unexpectedly", result["text"])

    def test_no_visible_app(self):
        result = self.invoke({"command": "sleep 30", "actions": []}, failure=True)
        self.assertIn("No visible GUI window", result["text"])


if __name__ == "__main__":
    unittest.main()
