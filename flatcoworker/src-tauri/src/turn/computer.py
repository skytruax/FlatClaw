"""Turn-scoped X11 driver. One approved JSON line per step inside bubblewrap."""

import base64
import ctypes as C
import json
import os
import signal
import socket
import struct
import subprocess
import sys
import time
import zlib
from contextlib import contextmanager
from pathlib import Path


WIDTH, HEIGHT = 1024, 768


class Failure(Exception):
    pass


def request(line, *, first):
    try:
        data = json.loads(line)
    except (ValueError, RecursionError):
        raise Failure("Invalid request JSON.") from None
    if not isinstance(data, dict) or data.keys() - {"command", "actions", "capture"}:
        raise Failure("Expected a command and optional actions.")
    command, actions, capture = data.get("command"), data.get("actions", []), data.get("capture", True)
    if type(capture) is not bool or (not first and ("command" in data or "actions" not in data)):
        raise Failure("Expected actions on the current display.")
    if first and (not isinstance(command, str) or not command.strip() or "\0" in command
                  or len(command.encode()) > 8192):
        raise Failure("Expected a nonempty command of at most 8192 bytes.")
    if not isinstance(actions, list) or len(actions) > 16:
        raise Failure("Expected at most 16 actions.")
    typed = waited = 0
    for action in actions:
        kind = action.get("type") if isinstance(action, dict) else None
        if kind in ("click", "scroll"):
            fields = {"type", "x", "y"}
            if kind == "scroll":
                fields.update(("direction", "amount"))
                amount = action.get("amount")
                if (action.get("direction") not in ("up", "down", "left", "right")
                        or type(amount) is not int or not 1 <= amount <= 20):
                    raise Failure("Use a scroll direction and 1-20 wheel steps.")
            if action.keys() != fields:
                raise Failure("Expected virtual pointer coordinates.")
            x, y = action["x"], action["y"]
            if type(x) is not int or type(y) is not int or not (0 <= x < WIDTH and 0 <= y < HEIGHT):
                raise Failure("Coordinates must be integers inside the virtual screen.")
        elif kind == "type" and action.keys() == {"type", "text"}:
            text = action["text"]
            if not isinstance(text, str) or not text or not text.isascii() or not text.isprintable():
                raise Failure("Type requires nonempty printable ASCII text.")
            typed += len(text)
            if typed > 1024:
                raise Failure("Type at most 1024 characters per run.")
        elif kind == "key" and action.keys() == {"type", "key"}:
            key = action["key"]
            if (not isinstance(key, str) or not 1 <= len(key) <= 64
                    or not key.isascii() or not key.isprintable()):
                raise Failure("Expected a key name or chord of at most 64 ASCII characters.")
        elif kind == "wait" and action.keys() == {"type", "ms"}:
            ms = action["ms"]
            if type(ms) is not int or not 0 <= ms <= 5000 or waited + ms > 10000:
                raise Failure("Wait 0-5000 integer milliseconds, at most 10000 total.")
            waited += ms
        else:
            raise Failure("Invalid action. Use click, scroll, type, key or wait.")
    return command, actions, capture


Int, UInt, Long, XID, Ptr = C.c_int, C.c_uint, C.c_long, C.c_ulong, C.c_void_p


class Attributes(C.Structure):
    _fields_ = [
        ("x", Int), ("y", Int), ("width", Int), ("height", Int), ("border", Int), ("depth", Int),
        ("visual", Ptr), ("root", XID), ("kind", Int), ("bit_gravity", Int), ("win_gravity", Int),
        ("backing_store", Int), ("planes", XID), ("pixel", XID), ("save_under", Int),
        ("colormap", XID), ("installed", Int), ("map_state", Int), ("masks", Long * 3),
        ("override_redirect", Int), ("screen", Ptr),
    ]


class Image(C.Structure):
    # XGetImage owns the struct; only the prefix through the color masks is read.
    _fields_ = [
        ("width", Int), ("height", Int), ("offset", Int), ("format", Int), ("data", Ptr),
        ("order", Int), ("bitmap", Int * 3), ("depth", Int), ("stride", Int), ("bits", Int),
        ("red", XID), ("green", XID), ("blue", XID),
    ]


def bind(function, result, *args):
    function.restype = result
    function.argtypes = args


def libraries():
    x, test = C.CDLL("libX11.so.6"), C.CDLL("libXtst.so.6")
    bind(x.XOpenDisplay, Ptr, C.c_char_p)
    bind(x.XCloseDisplay, Int, Ptr)
    bind(x.XDefaultRootWindow, XID, Ptr)
    bind(x.XGrabServer, Int, Ptr)
    bind(x.XUngrabServer, Int, Ptr)
    bind(x.XSync, Int, Ptr, Int)
    bind(x.XFree, Int, Ptr)
    bind(x.XQueryTree, Int, Ptr, XID, Ptr, Ptr, Ptr, Ptr)
    bind(x.XGetWindowAttributes, Int, Ptr, XID, C.POINTER(Attributes))
    bind(x.XInternAtom, XID, Ptr, C.c_char_p, Int)
    bind(x.XGetWindowProperty, Int, Ptr, XID, XID, Long, Long, Int, XID, Ptr, Ptr, Ptr, Ptr, Ptr)
    bind(x.XSetInputFocus, Int, Ptr, XID, Int, XID)
    bind(x.XStringToKeysym, XID, C.c_char_p)
    bind(x.XKeysymToKeycode, C.c_ubyte, Ptr, XID)
    bind(x.XkbKeycodeToKeysym, XID, Ptr, C.c_ubyte, Int, Int)
    bind(x.XGetImage, C.POINTER(Image), Ptr, XID, Int, Int, UInt, UInt, XID, Int)
    bind(x.XDestroyImage, Int, C.POINTER(Image))
    bind(test.XTestQueryExtension, Int, Ptr, Ptr, Ptr, Ptr, Ptr)
    bind(test.XTestFakeMotionEvent, Int, Ptr, Int, Int, Int, XID)
    bind(test.XTestFakeButtonEvent, Int, Ptr, UInt, Int, XID)
    bind(test.XTestFakeKeyEvent, Int, Ptr, UInt, Int, XID)
    return x, test


@contextmanager
def windows(x, display, root):
    # Keep short-lived windows from disappearing between XQueryTree and inspection.
    children, count = C.POINTER(XID)(), UInt()
    x.XGrabServer(display)
    try:
        if not x.XQueryTree(display, root, C.byref(XID()), C.byref(XID()),
                            C.byref(children), C.byref(count)):
            raise Failure("Cannot list virtual windows.")
        visible = []
        for index in reversed(range(max(0, count.value - 64), count.value)):
            window, attrs = children[index], Attributes()
            if (x.XGetWindowAttributes(display, window, C.byref(attrs))
                    and attrs.map_state == 2 and attrs.kind == 1):  # IsViewable, InputOutput
                visible.append((window, attrs))
        yield visible
    finally:
        x.XFree(children)
        x.XUngrabServer(display)
        x.XSync(display, False)


def title(x, display, window):
    for name in (b"_NET_WM_NAME", b"WM_NAME"):
        atom = x.XInternAtom(display, name, False)
        kind, fmt, size, remaining, data = XID(), Int(), XID(), XID(), Ptr()
        status = x.XGetWindowProperty(display, window, atom, 0, 64, False, 0, C.byref(kind),
                                      C.byref(fmt), C.byref(size), C.byref(remaining), C.byref(data))
        try:
            if not status and data and fmt.value == 8 and size.value:
                value = C.string_at(data, size.value).decode("utf-8", "replace")
                return "".join(c if c.isprintable() else " " for c in value[:128])
        finally:
            x.XFree(data)
    return "(untitled)"


def chord(x, display, key):
    modifiers = {"ctrl": "Control_L", "alt": "Alt_L", "shift": "Shift_L", "super": "Super_L"}
    held = []
    while len(key) > 1 and "+" in key:
        prefix, key = key.split("+", 1)
        modifier = modifiers.get(prefix.lower())
        if not modifier or modifier in held:
            raise Failure("Invalid key modifier. Use ctrl, alt, shift or super.")
        held.append(modifier)
    if held and len(key) == 1:
        key = key.lower()
    key = {"ArrowLeft": "Left", "ArrowRight": "Right", "ArrowDown": "Down", "ArrowUp": "Up",
           "Enter": "Return", "Space": "space", "Backspace": "BackSpace"}.get(key, key)
    symbol = ord(key) if len(key) == 1 else x.XStringToKeysym(key.encode())
    code = x.XKeysymToKeycode(display, symbol) if symbol else 0
    if not code:
        raise Failure("Unknown or unavailable X11 key.")
    if x.XkbKeycodeToKeysym(display, code, 0, 0) != symbol:
        if x.XkbKeycodeToKeysym(display, code, 0, 1) != symbol:
            raise Failure("Key unavailable on the virtual keyboard.")
        if "Shift_L" not in held:
            held.append("Shift_L")
    codes = [x.XKeysymToKeycode(display, x.XStringToKeysym(k.encode())) for k in held]
    if not all(codes) or code in codes:
        raise Failure("Invalid key chord.")
    return codes + [code]


def chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))


def screenshot(x, display, root):
    image = x.XGetImage(display, root, 0, 0, WIDTH, HEIGHT, -1, 2)  # AllPlanes, ZPixmap
    if not image:
        raise Failure("Cannot capture the virtual display.")
    try:
        img = image.contents
        if (img.width, img.height, img.bits, img.stride, img.red, img.green, img.blue) != (
                WIDTH, HEIGHT, 32, WIDTH * 4, 0xff0000, 0xff00, 0xff):
            raise Failure("Unsupported virtual display pixel format.")
        pixels = C.string_at(img.data, img.stride * HEIGHT)
        channels = (2, 1, 0) if img.order == 0 else (1, 2, 3)
    finally:
        x.XDestroyImage(image)

    # Halving both dimensions fits even incompressible pixels under the encoded limit.
    for step in (1, 2):
        width, height = WIDTH // step, HEIGHT // step
        rows = bytearray((3 * width + 1) * height)
        for y in range(height):
            start = y * step * WIDTH * 4
            row = y * (3 * width + 1) + 1  # leave filter byte zero
            for i, channel in enumerate(channels):
                rows[row + i:row + 3 * width:3] = pixels[start + channel:start + WIDTH * 4:4 * step]
        header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
        png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows))
               + chunk(b"IEND", b""))
        encoded = base64.b64encode(png)
        if len(encoded) <= 1024 * 1024:
            return encoded.decode("ascii"), step
    raise Failure("Screenshot exceeded the size limit.")


@contextmanager
def process(args, env, *, cwd="/project", stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL):
    with subprocess.Popen(args, cwd=cwd, env=env, stdin=stdin, stdout=stdout,
                          stderr=subprocess.DEVNULL) as child:
        try:
            yield child
        finally:
            child.kill()


def perform(x, test, display, root, action):
    if action["type"] == "wait":
        time.sleep(action["ms"] / 1000)
        return
    if action["type"] in ("click", "scroll"):
        px, py = action["x"], action["y"]
        if action["type"] == "click":
            button = 1
            with windows(x, display, root) as visible:
                for window, a in visible:
                    if a.x <= px < a.x + a.width and a.y <= py < a.y + a.height:
                        if not a.override_redirect:
                            x.XSetInputFocus(display, window, 1, 0)
                        break
        else:
            button = {"up": 4, "down": 5, "left": 6, "right": 7}[action["direction"]]
        if not test.XTestFakeMotionEvent(display, 0, px, py, 0):
            raise Failure("Virtual pointer motion failed.")
        for _ in range(action.get("amount", 1)):
            if (not test.XTestFakeButtonEvent(display, button, True, 0)
                    or not test.XTestFakeButtonEvent(display, button, False, 0)):
                raise Failure("Virtual pointer input failed.")
    else:
        for codes in action["keys"]:
            for pressed, sequence in ((True, codes), (False, reversed(codes))):
                for code in sequence:
                    if not test.XTestFakeKeyEvent(display, code, pressed, 0):
                        raise Failure("Virtual keyboard input failed.")
                if pressed and action["type"] == "key":
                    # Hold the keys for a few frames, so that a program which
                    # polls the keyboard sees them down.
                    x.XSync(display, False)
                    time.sleep(0.08)
    x.XSync(display, False)
    time.sleep(0.04)


def resolve_keys(x, display, actions):
    # Resolve every key before starting or resuming the app.
    for action in actions:
        if action["type"] == "type":
            action["keys"] = [chord(x, display, c) for c in action["text"]]
        elif action["type"] == "key":
            action["keys"] = [chord(x, display, action["key"])]


def app_state(first_pid, *, pause):
    # In this fresh PID namespace all processes from the command onward are
    # untrusted, including detached children. Do not let them run while waiting
    # for another approval. Re-scan until every remaining child has stopped.
    for _ in range(20):
        pending = False
        for name in os.listdir("/proc"):
            if not name.isdecimal() or int(name) < first_pid:
                continue
            try:
                if pause:
                    state = Path(f"/proc/{name}/stat").read_bytes().rsplit(b") ", 1)[1][:1]
                    if state in (b"T", b"t", b"Z", b"X"):
                        continue
                    pending = True
                os.kill(int(name), signal.SIGSTOP if pause else signal.SIGCONT)
            except (FileNotFoundError, ProcessLookupError):
                continue  # Exited during inspection.
        if not pending:
            return
        time.sleep(0.005)
    raise Failure("Could not pause the private app.")


def next_line():
    signal.alarm(180)  # Idle expiry, even if the controlling webview disappears.
    line = sys.stdin.buffer.readline(20 * 1024 + 1)
    signal.alarm(20)
    if line and (len(line) > 20 * 1024 or not line.endswith(b"\n")):
        raise Failure("Incomplete or oversized request.")
    return line


def drive(x, test, display, command, actions, capture, env):
    root = x.XDefaultRootWindow(display)
    if not test.XTestQueryExtension(display, *(C.byref(Int()) for _ in range(4))):
        raise Failure("XTEST input is unavailable.")
    resolve_keys(x, display, actions)

    # As in sandbox.py, keep the command out of the process argument list.
    with os.fdopen(os.memfd_create("command"), "w+b") as script:
        script.write(command.encode())
        script.seek(0)
        with process(["/usr/bin/bash", "--noprofile", "--norc", "-s"], env, stdin=script) as app:
            deadline = time.monotonic() + 5
            while True:
                if app.poll() == 127:
                    raise Failure("Command not found in the offline desktop. For project pages use the chrome tool.")
                if app.poll() not in (None, 0):
                    raise Failure("The GUI command failed.")
                with windows(x, display, root) as visible:
                    if visible:
                        # No window manager runs in the private display.
                        x.XSetInputFocus(display, visible[0][0], 1, 0)
                        break
                if time.monotonic() >= deadline:
                    raise Failure("No visible GUI window appeared within five seconds.")
                time.sleep(0.05)
            time.sleep(0.15)
            while True:
                for action in actions:
                    perform(x, test, display, root, action)
                time.sleep(0.15)
                if app.poll() not in (None, 0):
                    raise Failure("The GUI command failed.")
                app_state(app.pid, pause=True)
                with windows(x, display, root) as visible:
                    lines = [f"{a.width}x{a.height} at ({a.x},{a.y}): {title(x, display, w)}"
                             for w, a in visible[:16]]
                image, step = screenshot(x, display, root) if capture else ("", 1)
                summary = f"Private {WIDTH}x{HEIGHT} display. Completed {len(actions)} actions."
                if step == 2:
                    summary += " Half-size screenshot: double image coordinates for clicks."
                text = summary + "\n" + ("\n".join(lines) or "No visible windows remain.")
                print(json.dumps({"text": text, "image": image}), flush=True)
                line = next_line()
                if not line:
                    return
                _, actions, capture = request(line, first=False)
                try:
                    check_project()  # Provided by the trusted bootstrap, as at startup.
                except (OSError, ValueError):
                    raise Failure("Unsafe project tree. Use a separate working copy.") from None
                resolve_keys(x, display, actions)
                app_state(app.pid, pause=False)


def run():
    command, actions, capture = request(next_line(), first=True)
    env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/tmp/home", "LANG": "C.UTF-8",
           "GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0"}
    os.mkdir("/tmp/.X11-unix", 0o700)
    x, test = libraries()
    # -displayfd reports a freshly allocated display only after it is ready.
    args = ["/usr/bin/Xvfb", "-displayfd", "1", "-nolisten", "tcp", "-noreset",
            "-screen", "0", f"{WIDTH}x{HEIGHT}x24"]
    with process(args, env, cwd="/tmp", stdout=subprocess.PIPE) as server:
        number = server.stdout.readline(8).strip()
        if not number.isdigit() or server.poll() is not None:
            raise Failure("Could not start a private Xvfb display.")
        env["DISPLAY"] = ":" + number.decode("ascii")
        display = x.XOpenDisplay(env["DISPLAY"].encode())
        if not display:
            raise Failure("Could not open the private Xvfb display.")
        try:
            env["PATH"] += ":/project/node_modules/.bin"
            drive(x, test, display, command, actions, capture, env)
        finally:
            x.XCloseDisplay(display)


def main():
    # A private display number alone would not isolate X11's abstract sockets.
    # Require our PID, network, proc and temporary directory namespaces first.
    isolation = "A private project sandbox is required."
    if (os.getpid() != 2 or os.getppid() != 1 or not sys.flags.isolated
            or os.readlink("/proc/1/exe") != "/usr/bin/bwrap" or os.getcwd() != "/project"):
        raise Failure(isolation)
    flags = Path("/proc/1/cmdline").read_bytes().split(b"\0--\0", 1)[0].split(b"\0")
    required = {b"--unshare-all", b"--unshare-user", b"--disable-userns", b"--new-session",
                b"--die-with-parent", b"--clearenv"}
    mounts = {line.split()[4]: line.split(b" - ", 1)[1].split()[0]
              for line in Path("/proc/self/mountinfo").read_bytes().splitlines()}
    if (not required.issubset(flags) or b"--share-net" in flags
            or any(name != "lo" for _, name in socket.if_nameindex())
            or mounts.get(b"/tmp") != b"tmpfs" or mounts.get(b"/proc") != b"proc"
            or os.path.lexists("/home") or os.path.lexists("/run/user")):
        raise Failure(isolation)
    # Prevent a same-UID app from reopening the controller's protocol pipes via /proc.
    if C.CDLL(None).prctl(4, 0, 0, 0, 0) != 0:  # PR_SET_DUMPABLE
        raise Failure(isolation)
    # Xlib can exit the process on I/O errors, or block in C if an app grabs
    # the server. Supervise it so both cases still produce a bounded JSON error.
    pid = os.fork()
    if pid:
        status = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
        if status in (0, 2):
            return status
        if status == -signal.SIGALRM:
            raise Failure("The private display timed out.")
        raise Failure("The private display stopped unexpectedly.")
    os.dup2(os.open(os.devnull, os.O_WRONLY), 2)
    run()
    signal.alarm(0)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Failure as error:
        reason = str(error)
    except UnicodeEncodeError:
        reason = "Command must be valid UTF-8."
    except (OSError, AttributeError):
        reason = "Check the private sandbox, Bash, Xvfb, libX11 and libXtst."
    print(json.dumps({"text": "Computer use failed: " + reason, "image": ""}))
    sys.exit(2)
