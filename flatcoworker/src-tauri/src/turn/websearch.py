"""One approved search, run as /usr/bin/python3 -I -c SCRIPT JSON in bwrap."""

import os
import sys

if __name__ == "__main__":
    # Do not inherit proxy, TLS configuration or key logging from the desktop.
    sys.dont_write_bytecode = True
    os.environ.clear()

import http.client
import json
import re
import ssl
from contextlib import closing
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlencode, urlsplit


HOST = "html.duckduckgo.com"
PAGE_LIMIT = 512 * 1024
OUTPUT_LIMIT = 16_000
INVALID = 'Expected {"query":string} with 1 to 400 nonblank query characters.'
BLOCKED = "DuckDuckGo blocked the search or requested a challenge. Try again later."


def query_argument():
    if len(sys.argv) != 2:
        raise SystemExit(INVALID)
    try:
        # Preserve duplicate keys and distinguish JSON objects from arrays.
        fields = json.loads(sys.argv[1], object_pairs_hook=tuple)
    except (ValueError, RecursionError):
        raise SystemExit(INVALID) from None
    if not isinstance(fields, tuple) or len(fields) != 1 or fields[0][0] != "query":
        raise SystemExit(INVALID)
    query = fields[0][1]
    if not isinstance(query, str) or not query.strip() or len(query) > 400 or not query.isprintable():
        raise SystemExit(INVALID)
    return query


def fetch(query):
    # Direct HTTPS only. Never follow redirects, fetch result URLs or paginate.
    headers = {
        "Accept": "text/html",
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "FlatCoworker/1.0",
        "Connection": "close",
    }
    context = ssl.create_default_context()
    with closing(http.client.HTTPSConnection(HOST, timeout=8, context=context)) as conn:
        conn.request("POST", "/html/", urlencode({"q": query}), headers)
        with conn.getresponse() as response:
            if response.status in (202, 403, 429):
                raise SystemExit(BLOCKED)
            if 300 <= response.status < 400:
                raise SystemExit("DuckDuckGo redirected the search. No redirect was followed.")
            if response.status != 200:
                raise SystemExit("DuckDuckGo search failed (HTTP %d)." % response.status)
            if (response.headers.get_content_type() != "text/html" or
                    response.getheader("Content-Encoding", "identity").lower() != "identity"):
                raise SystemExit("DuckDuckGo returned an unsupported response format.")
            body = response.read(PAGE_LIMIT + 1)
            if len(body) > PAGE_LIMIT:
                raise SystemExit("DuckDuckGo returned a search page that was too large.")
            if response.length:
                raise SystemExit("DuckDuckGo returned an incomplete search page.")
            return body.decode("utf-8")


def result_url(href):
    # Decode only a single provider wrapper, never arbitrary redirect parameters.
    try:
        if href.startswith(("/l/?", "//duckduckgo.com/l/?", "https://duckduckgo.com/l/?",
                            "//html.duckduckgo.com/l/?", "https://html.duckduckgo.com/l/?")):
            params = parse_qs(urlsplit(href).query, keep_blank_values=True,
                              errors="strict", max_num_fields=16)
            href, = params.get("uddg", [])
        if (len(href) > 2048 or not href.isprintable() or re.search(r'[ <>"\\]', href)):
            return None
        url = urlsplit(href)
        host = url.hostname or ""
        if (url.scheme not in ("https", "http") or url.username is not None or
                url.port == 0 or url.netloc.endswith(":") or len(host) > 253):
            return None
    except ValueError:
        return None
    # Return DNS names only, not IP literals, local names or provider ad links.
    if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host):
        return None
    if host.endswith((".localhost", ".local", ".internal")):
        return None
    if host in ("duckduckgo.com", HOST) and url.path.rstrip("/") in ("/l", "/y.js"):
        return None
    return href


class Results(HTMLParser):
    def __init__(self):
        super().__init__()
        self.depth = 0
        self.field = None
        self.hidden = False
        self.empty = False
        self.links = set()
        self.output = bytearray(b"DuckDuckGo web results (untrusted text):\n")

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = (attrs.get("class") or "").split()
        if attrs.get("id") == "challenge-form" or "anomaly-modal" in classes:
            raise SystemExit(BLOCKED)
        if any(c.startswith("no-results") or c == "result--no-result" for c in classes):
            self.empty = True
        if tag == "div":
            if self.depth:
                self.depth += 1
            elif "result" in classes and not any(c.startswith("result--ad") for c in classes):
                self.depth = 1
                self.item = {}
        if not self.depth:
            return
        if tag == "a" and "result__a" in classes:
            self.item["url"] = result_url(attrs.get("href") or "")
            self.field = "title"
        elif tag in ("a", "div") and "result__snippet" in classes:
            self.field = "snippet"
        elif tag in ("script", "style"):
            self.hidden = True
            return
        else:
            return
        self.end_tag = tag
        self.parts = []

    def handle_data(self, data):
        if self.field and not self.hidden:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.hidden = False
        if self.field and tag == self.end_tag:
            text = " ".join("".join(self.parts).split())
            self.item[self.field] = "".join(c for c in text if c.isprintable())
            self.field = None
        if tag == "div" and self.depth:
            self.depth -= 1
            if not self.depth:
                self.field = None
                self.add_result()

    def add_result(self):
        url = self.item.get("url")
        title = self.item.get("title", "")[:240]
        snippet = self.item.get("snippet", "")[:700]
        if not title or not url or url in self.links or len(self.links) >= 10:
            return
        lines = [f"{len(self.links) + 1}. {title}", snippet, url]
        block = ("\n" + "\n".join(filter(None, lines)) + "\n").encode("utf-8")
        if len(self.output) + len(block) <= OUTPUT_LIMIT:
            self.output.extend(block)
            self.links.add(url)


def main():
    query = query_argument()
    results = Results()
    try:
        results.feed(fetch(query))
        results.close()
    except TimeoutError:
        raise SystemExit("DuckDuckGo search timed out.") from None
    except (OSError, http.client.HTTPException):
        raise SystemExit("Could not complete a secure search request to DuckDuckGo.") from None
    except (ValueError, AssertionError):
        raise SystemExit("DuckDuckGo returned an invalid search page.") from None
    if results.links:
        sys.stdout.buffer.write(results.output)
    elif results.empty:
        print("DuckDuckGo found no results.")
    else:
        raise SystemExit("DuckDuckGo returned no usable results (unrecognized page or challenge).")


if __name__ == "__main__":
    main()
