"""Offline CLI tests: /usr/bin/python3 -I flatcoworker/test/websearch_test.py"""

import json
import subprocess
import unittest
from html import escape
from pathlib import Path
from urllib.parse import quote


SCRIPT = (Path(__file__).resolve().parents[1] / "src-tauri/src/turn/websearch.py").read_text()
QUERY = '{"query":"fixture only"}'

# Replace just the TLS transport. Exercise http.client request encoding and
# response parsing with a synthetic HTTP response on stdin, never a server.
OFFLINE = r'''
import os
import sys

def guard(event, args):
    if event.startswith("socket.") or event == "subprocess.Popen":
        raise SystemExit("unexpected network or subprocess operation")
    if event == "open" and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT):
        raise SystemExit("unexpected file write")

sys.addaudithook(guard)
import http.client
import json
import ssl
from urllib.parse import parse_qs

class Transport:
    request = b""

    def sendall(self, data):
        self.request += data

    def makefile(self, mode):
        head, body = self.request.split(b"\r\n\r\n")
        assert head.startswith(b"POST /html/ HTTP/1.1\r\n")
        assert b"Host: html.duckduckgo.com" in head
        assert b"application/x-www-form-urlencoded" in head
        assert b"Authorization" not in head and b"Cookie" not in head
        assert parse_qs(body.decode("ascii")) == {"q": [json.loads(sys.argv[1])["query"]]}
        return sys.stdin.buffer

    def close(self):
        pass

requests = 0
def connect(conn):
    global requests
    requests += 1
    assert requests == 1 and not os.environ
    assert conn.host == "html.duckduckgo.com" and conn.port == 443
    assert conn._context.check_hostname and conn._context.verify_mode == ssl.CERT_REQUIRED
    assert 0 < conn.timeout <= 10
    if sys.stdin.buffer.peek(1).startswith(b"timeout"):
        raise TimeoutError("fixture detail")
    conn.sock = Transport()

http.client.HTTPSConnection.connect = connect
'''


def run(*args, response=b""):
    return subprocess.run(
        ["/usr/bin/python3", "-I", "-c", OFFLINE + SCRIPT, *args],
        cwd="/tmp", env={"HTTPS_PROXY": "http://proxy.invalid"},
        input=response, capture_output=True, timeout=5,
    )


def page(html, status=200, headers="", content_type="text/html", query=QUERY):
    head = (f"HTTP/1.1 {status} Fixture\r\nContent-Type: {content_type}; charset=utf-8\r\n"
            f"{headers}\r\n").encode()
    return run(query, response=head + html.encode())


def result(url, title="Fixture", snippet="Details", classes=""):
    return (f'<div class="result results_links web-result {classes}"><div class="result__body">'
            f'<h2><a class="result__a" href="{escape(url)}">{title}</a></h2>'
            f'<a class="result__snippet" href="{escape(url)}">{snippet}</a></div></div>')


class WebSearchTest(unittest.TestCase):
    def success(self, proc):
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(proc.stderr, b"")
        self.assertLessEqual(len(proc.stdout), 16_000)
        return proc.stdout.decode("utf-8")

    def failure(self, proc, message):
        self.assertNotEqual(proc.returncode, 0)
        self.assertEqual(proc.stdout, b"")
        self.assertIn(message, proc.stderr.decode())
        self.assertNotIn(b"Traceback", proc.stderr)
        self.assertNotIn(b"fixture detail", proc.stderr)

    def test_strict_query_before_network(self):
        for args in [(), (QUERY, QUERY), ("{",), ("[]",), ('{"query":1}',),
                     ('{"query":""}',), ('{"query":"  "}',), ('{"query":"\\ud800"}',),
                     ('{"query":"a","query":"b"}',), ('{"query":"a","url":"x"}',),
                     (json.dumps({"query": "x" * 401}),)]:
            with self.subTest(args=args):
                self.failure(run(*args), "Expected")
        for query in ("?", "\u754c" * 400, "a & q=b+#/% \u00e9"):
            self.success(page(result("https://example.test/"), query=json.dumps({"query": query})))

    def test_organic_results_only_in_provider_order(self):
        link = "https://example.test/docs?x=1&y=%2B#top"
        wrapped = "//duckduckgo.com/l/?uddg=" + quote(link, safe="") + "&rut=discard"
        html = ('<a class="result__a" href="https://outside.test/">Navigation</a>'
                + result("https://ad.test/", classes="result--ad")
                + result(wrapped, "One &amp; <b>two</b>",
                         "\n<b>Some</b>\t text<script>ignore()</script>\u202e &amp; more")
                + result(link, "Duplicate")
                + result("http://other.test/", "Other", "No results for captcha"))
        text = self.success(page(html, headers=f"Content-Length: {len(html.encode())}\r\n"))
        self.assertEqual(text.split("\n", 1)[1],
                         f"\n1. One & two\nSome text & more\n{link}\n"
                         "\n2. Other\nNo results for captcha\nhttp://other.test/\n")

    def test_bad_links_and_nested_redirects_are_not_returned(self):
        good = "https://example.test/"
        wrapper = "/l/?uddg=" + quote(good, safe="")
        bad = ["javascript:void(0)", "file:///tmp/a", "//other.test/", "https:///nohost",
               "https://user@example.test/", "https://[broken/", "https://example.test:99999/",
               "https://127.0.0.1/", "http://localhost/", "https://host.internal/",
               good + "a\nb", good + "\\other", good + "x" * 2048,
               "/l/?uddg=javascript%3Avoid", wrapper + "&uddg=bad", "/l/?uddg=%ff",
               "/l/?uddg=" + quote("https://duckduckgo.com" + wrapper, safe="")]
        html = "".join(result(url, "Rejected") for url in bad) + result(wrapper, "Accepted")
        text = self.success(page(html))
        self.assertNotIn("Rejected", text)
        self.assertIn("Accepted\nDetails\n" + good, text)

    def test_empty_challenge_and_unknown_are_distinct(self):
        empty = '<div class="no-results__message">No results for fixture detail</div>'
        self.assertEqual(self.success(page(empty)), "DuckDuckGo found no results.\n")
        self.failure(page(empty + '<form id="challenge-form"></form>'), "challenge")
        self.failure(page('<div class="anomaly-modal"></div>'), "challenge")
        self.failure(page("<h1>fixture detail</h1>"), "unrecognized")
        for status in (202, 403, 429):
            self.failure(page("fixture detail", status), "challenge")

    def test_redirects_and_request_failures(self):
        for location in ("https://other.test/", "http://html.duckduckgo.com/", "/next"):
            self.failure(page("", 302, f"Location: {location}\r\n"), "redirect")
        self.failure(page("fixture detail", 503), "HTTP 503")
        self.failure(run(QUERY, response=b"timeout"), "timed out")
        self.failure(run(QUERY, response=b"fixture detail"), "secure search")

    def test_unsupported_oversized_and_truncated_responses(self):
        html = result("https://example.test/")
        self.failure(page(html, content_type="application/json"), "unsupported")
        self.failure(page(html, headers="Content-Encoding: gzip\r\n"), "unsupported")
        self.failure(page(html + "x" * (512 * 1024)), "too large")
        self.failure(page(html, headers="Content-Length: 1000000\r\n"), "incomplete")

    def test_count_and_utf8_byte_limits_keep_whole_links(self):
        links = [f"https://example.test/{i}/end" for i in range(15)]
        text = self.success(page("".join(result(url) for url in links)))
        self.assertEqual(text.splitlines()[-1], links[9])
        text = self.success(page("".join(result(url, "\u754c" * 300, "\u754c" * 800) for url in links)))
        self.assertGreater(len(text.encode()), 12_000)
        self.assertIn(text.splitlines()[-1], links[:9])


if __name__ == "__main__":
    unittest.main()
