#!/usr/bin/env python3
"""fetch-folder.py: copy one folder from a plain HTTP file server, patiently.

  fetch-folder.py <address of the folder> <destination folder> [--marker FILE]

Reads the folder's index page (the listing `python3 -m http.server`, nginx
autoindex and similar servers return) and downloads every file under it. A file
that is already in place with the size the server announces is kept, so a
second run costs one request per file. A download goes to "<name>.part" and
takes its name only when its size matches.

Every request is retried. On a pod that has just been scheduled a service name
can fail to resolve for a while, and a weights server that is still starting
refuses connections. Each failure is printed with its reason. After the last
attempt the error is raised: the script never reports success with a file
missing. An answer that waiting cannot change (HTTP 404, 403 and the like) is
raised at once.

With --marker, a JSON list of the files and their sizes is written to FILE when
everything is in place. Standard library only (Python 3.8 or later).
"""
import html.parser
import http.client
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ATTEMPTS = int(os.environ.get("FETCH_ATTEMPTS", "40"))
CHUNK = 8 * 1024 * 1024
RETRYABLE = (urllib.error.URLError, http.client.HTTPException, ConnectionError, TimeoutError, OSError)


def say(text):
    print(f"[fetch] {text}", flush=True)


def retried(what, action):
    """Run action(); on a network failure wait and run it again, up to ATTEMPTS times."""
    for attempt in range(1, ATTEMPTS + 1):
        try:
            return action()
        except RETRYABLE as err:
            # The server answered and said no (the folder is not there, access is
            # refused): waiting does not change that, and on a GPU pod waiting costs money.
            if isinstance(err, urllib.error.HTTPError) and 400 <= err.code < 500 and err.code not in (408, 429):
                say(f"{what}: the server answered HTTP {err.code}; not retrying")
                raise
            if attempt == ATTEMPTS:
                say(f"{what}: failed {ATTEMPTS} times, giving up: {err!r}")
                raise
            wait = min(5 * attempt, 30)
            say(f"{what}: attempt {attempt} failed ({err!r}); again in {wait}s")
            time.sleep(wait)


class Links(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.hrefs.extend(value for name, value in attrs if name == "href" and value)


def listing(url):
    """The names an index page links to: (files, folders), both relative to url."""
    def read():
        with urllib.request.urlopen(url, timeout=60) as resp:
            return resp.read().decode("utf-8", "replace")
    parser = Links()
    parser.feed(retried(f"list {url}", read))
    files, folders = [], []
    for href in parser.hrefs:
        if href.startswith(("?", "/", "#", "..")) or "://" in href:
            continue  # sort links, the parent folder, other sites
        (folders if href.endswith("/") else files).append(href)
    return files, folders


def announced_size(url):
    def head():
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=60) as resp:
            length = resp.headers.get("Content-Length")
            return int(length) if length is not None else None
    return retried(f"size of {url}", head)


def download(url, dest, size):
    part = dest + ".part"

    def get():
        started = time.time()
        last = started
        done = 0
        with urllib.request.urlopen(url, timeout=120) as resp, open(part, "wb") as out:
            while True:
                block = resp.read(CHUNK)
                if not block:
                    break
                out.write(block)
                done += len(block)
                if time.time() - last >= 30:
                    last = time.time()
                    say(f"  {os.path.basename(dest)}: {done / 1e9:.1f} GB so far")
        if size is not None and done != size:
            raise http.client.IncompleteRead(b"", size - done)
        return done, time.time() - started

    done, seconds = retried(f"get {url}", get)
    os.replace(part, dest)
    say(f"{os.path.relpath(dest, found_root[0])}: {done:,} bytes in {seconds:.0f}s")
    return done


def fetch_folder(url, dest, found, depth=0):
    if depth > 8:
        raise SystemExit(f"[fetch] {url}: folders nested deeper than 8 levels; refusing to follow")
    os.makedirs(dest, exist_ok=True)
    files, folders = listing(url)
    for href in files:
        name = urllib.parse.unquote(href)
        target = os.path.join(dest, name)
        file_url = urllib.parse.urljoin(url, href)
        size = announced_size(file_url)
        if size is not None and os.path.isfile(target) and os.path.getsize(target) == size:
            say(f"{os.path.relpath(target, found_root[0])}: already here ({size:,} bytes)")
        else:
            size = download(file_url, target, size)
        found.append({"path": os.path.relpath(target, found_root[0]), "bytes": size})
    for href in folders:
        fetch_folder(urllib.parse.urljoin(url, href), os.path.join(dest, urllib.parse.unquote(href).rstrip("/")), found, depth + 1)


found_root = [""]


def main(argv):
    marker = None
    args = list(argv)
    if "--marker" in args:
        at = args.index("--marker")
        marker = args[at + 1]
        del args[at:at + 2]
    if len(args) != 2:
        raise SystemExit(__doc__)
    url, dest = args
    if not url.endswith("/"):
        url += "/"
    found_root[0] = dest
    found = []
    started = time.time()
    say(f"from {url} to {dest}")
    fetch_folder(url, dest, found)
    if not found:
        raise SystemExit(f"[fetch] {url} lists no files: nothing was copied")
    total = sum(item["bytes"] or 0 for item in found)
    say(f"done: {len(found)} files, {total / 1e9:.1f} GB, {time.time() - started:.0f}s")
    if marker:
        with open(marker, "w") as out:
            json.dump({"source": url, "files": found, "bytes": total, "finished": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, out, indent=1)
        say(f"marker written: {marker}")


if __name__ == "__main__":
    main(sys.argv[1:])
