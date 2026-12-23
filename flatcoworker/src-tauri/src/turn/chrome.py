"""One approved page in a disposable Linux sandbox, controlled over CDP pipes."""

import base64
import ipaddress
import json
import mimetypes
import os
from pathlib import Path
import re
import select
import signal
import socket
import stat
import sys
import tempfile
import time
import unicodedata
from urllib.parse import quote, unquote, urlsplit


CHROME = '/opt/google/chrome/chrome'
PROJECT = 'https://project.invalid'
INVALID = 'Expected a project file or public HTTPS URL and up to 12 click, type or wait actions. Keys and screenshots are for project pages only.'
KEYS = {'ArrowLeft': 37, 'ArrowUp': 38, 'ArrowRight': 39, 'ArrowDown': 40,
        'Space': 32, 'Enter': 13, 'Escape': 27}
ISOLATION = 'Chrome requires the isolated project browser environment.'
FAILED = 'Chrome could not start or complete the page request.'
PRIVATE = re.compile(
    r'(?:^|[./ _-])(?:credentials?|(?:client)?secrets?|passwords?|passwd|(?:access|refresh|auth)?tokens?|'
    r'env|envrc|(?:api|private|secret)?keys?|pem|p8|p12|pfx|ppk|keystore|kdbx?|gpg|tfstate|netrc|'
    r'kubeconfig|oauth2?|auth2?|service[ _-]?accounts?|id[ _-](?:rsa|dsa|ecdsa|ed25519))(?:[./ _-]|$)', re.I)


def fields(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise SystemExit(INVALID)
    return result


def valid_path(path):
    name = unicodedata.normalize('NFKC', path)
    return (0 < len(path) <= 2048 and path.isprintable() and not PRIVATE.search(name)
            and not re.search(r'[\\:?#%]', name)
            and all(part and not part.startswith('.') and part == part.strip()
                    for part in name.split('/')))


def request(raw):
    try:
        data = json.loads(raw, object_pairs_hook=fields)
    except (ValueError, RecursionError):
        raise SystemExit(INVALID) from None
    if not isinstance(data, dict) or data.keys() - {'url', 'actions', 'screenshot'}:
        raise SystemExit(INVALID)
    url, actions = data.get('url'), data.get('actions', [])
    if (not isinstance(url, str) or not 1 <= len(url) <= 2048 or not url.isprintable()
            or not isinstance(actions, list) or len(actions) > 12):
        raise SystemExit(INVALID)
    local = valid_path(url)
    if type(data.get('screenshot', False)) is not bool or (data.get('screenshot') and not local):
        raise SystemExit(INVALID)
    delay = 0
    for action in actions:
        if not isinstance(action, dict):
            raise SystemExit(INVALID)
        kind = action.get('type')
        if kind == 'key' and local and action.keys() == {'type', 'key'}:
            key = action['key']
            if not isinstance(key, str) or not (key in KEYS or re.fullmatch('[a-zA-Z0-9]', key)):
                raise SystemExit(INVALID)
            continue
        if kind == 'wait':
            ms = action.get('ms')
            if (action.keys() != {'type', 'ms'} or type(ms) is not int
                    or not 1 <= ms <= 3000 or delay + ms > 6000):
                raise SystemExit(INVALID)
            delay += ms
            continue
        selector = action.get('selector')
        if (not isinstance(selector, str) or not selector.strip() or len(selector) > 256
                or not selector.isprintable()):
            raise SystemExit(INVALID)
        if kind == 'click' and action.keys() == {'type', 'selector'}:
            continue
        text = action.get('text')
        if (kind != 'type' or action.keys() != {'type', 'selector', 'text'}
                or not isinstance(text, str) or not 1 <= len(text) <= 2000
                or any(not c.isprintable() and c not in '\n\t' for c in text)):
            raise SystemExit(INVALID)
    if local:
        return None, PROJECT + '/' + quote(url), actions, data.get('screenshot', False)
    try:
        parts = urlsplit(url)
        host = parts.hostname or ''
    except ValueError:
        raise SystemExit(INVALID) from None
    if (not url.startswith('https://') or re.search(r'[\s\\]', url)
            or parts.netloc.lower() not in (host, host + ':443') or len(host) > 253
            or not re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', host)
            or host.endswith(('.localhost', '.local', '.internal', '.invalid', '.onion'))):
        raise SystemExit(INVALID)
    return host, url, actions, False


def sandbox_flags(online):
    # In this launcher PID 1 is bwrap, not the host init. Never fall back to an
    # unsandboxed desktop launch when Chrome's nested user namespace is unavailable.
    if (os.getpid() != 2 or os.getppid() != 1 or not sys.flags.isolated
            or os.readlink('/proc/1/exe') != '/usr/bin/bwrap'):
        raise SystemExit(ISOLATION)
    args = Path('/proc/1/cmdline').read_bytes().split(b'\0--\0', 1)[0].split(b'\0')
    required = {b'--unshare-all', b'--new-session', b'--die-with-parent', b'--clearenv'}
    if not required.issubset(args) or online != (b'--share-net' in args):
        raise SystemExit(ISOLATION)
    private = {'/': 'tmpfs', '/tmp': 'tmpfs', '/dev': 'tmpfs', '/proc': 'proc'}
    readonly = {'/usr', '/opt/google/chrome', '/etc/fonts', '/etc/ld.so.cache', '/etc/alternatives', '/etc/localtime'}
    if online:
        readonly.update(('/etc/resolv.conf', '/etc/nsswitch.conf', '/etc/ssl/certs', '/etc/pki/tls/certs'))
        if os.path.lexists('/project'):
            raise SystemExit(ISOLATION)
    else:
        readonly.add('/project')
        if os.getcwd() != '/project' or any(name != 'lo' for _, name in socket.if_nameindex()):
            raise SystemExit(ISOLATION)
    mounts = set()
    for line in Path('/proc/self/mountinfo').read_text().splitlines():
        left, right = line.split(' - ')
        root, path, options = left.split()[3:6]
        filesystem = right.split()[0]
        mounts.add(path)
        if path in private and (path == '/' or root == '/') and filesystem == private[path]:
            continue
        if path.startswith('/dev/') and filesystem in ('devpts', 'devtmpfs'):
            continue
        if path not in readonly or 'ro' not in options.split(','):
            raise SystemExit(ISOLATION)
    if not mounts.issuperset(private) or not {'/usr', '/opt/google/chrome'} <= mounts:
        raise SystemExit(ISOLATION)
    if not online and '/project' not in mounts:
        raise SystemExit(ISOLATION)
    # Chrome's setuid sandbox cannot work on nosuid mounts. Keep its namespace
    # sandbox unless the outer sandbox explicitly disables nested user namespaces.
    return ['--no-sandbox'] if b'--disable-userns' in args else []


def network_flags(host):
    # Fail closed for other origins (including loopback and IP literals) even
    # outside the page target. Pin DNS once, retaining Chrome's TLS verification.
    rules, bypass = 'MAP * ~NOTFOUND', '<-loopback>'
    if host:
        try:
            answers = socket.getaddrinfo(host + '.', 443, type=socket.SOCK_STREAM)
        except OSError:
            raise SystemExit('Could not resolve the public HTTPS host.') from None
        ips = [ipaddress.ip_address(answer[4][0]) for answer in answers]
        if not ips or any(not ip.is_global or ip.is_multicast or ip.is_reserved for ip in ips):
            raise SystemExit('Chrome requires a public HTTPS host.')
        ip = ips[0]
        address = str(ip) if ip.version == 4 else f'[{ip}]'
        rules = f'MAP {host} {address}, ' + rules
        bypass += f';https://{host}:443'
    return ['--proxy-server=blocked.invalid:1', '--proxy-bypass-list=' + bypass,
            '--host-resolver-rules=' + rules, '--disable-quic',
            '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']


def project_resource(path):
    # Serve relative assets through Fetch, not file://. A page cannot navigate
    # to /proc, read the profile, or follow a project symlink to another mount.
    if not valid_path(path):
        return None
    fd = os.open('/project', os.O_DIRECTORY)
    try:
        for part in path.split('/'):
            child = os.open(part, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            os.close(fd)
            fd = child
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            return None
        with open(fd, 'rb', closefd=False) as stream:
            body = stream.read(4 * 1024**2 + 1)
        if len(body) > 4 * 1024**2:
            raise SystemExit('Project browser files must be at most 4 MiB each.')
        mime = mimetypes.guess_type(path)[0] or 'text/plain'
        if mime.startswith('text/'):
            mime += '; charset=utf-8'
        return dict(responseCode=200, body=base64.b64encode(body).decode('ascii'),
                    responseHeaders=[{'name': 'Content-Type', 'value': mime}])
    except OSError:
        return None
    finally:
        os.close(fd)


# Run fixed functions in an isolated JS world. User strings are CDP arguments,
# never JavaScript source. Do not read cookies, script source or form values.
INTERACT = r'''function(action) {
    let nodes;
    try { nodes = document.querySelectorAll(action.selector) } catch { return 'invalid CSS selector' }
    if (nodes.length !== 1) return 'expected one matching element';
    const node = nodes[0];
    if (!(node instanceof HTMLElement) || !node.checkVisibility({opacityProperty:true, visibilityProperty:true}) ||
        !node.getClientRects().length || node.matches(':disabled, [aria-disabled=true], input:is([type=password i],[type=file i])'))
        return 'element is not available for interaction';
    if (action.type === 'click') {
        node.click();
    } else {
        if (!(node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement &&
              ['text','search','email','url','tel'].includes(node.type)) || node.readOnly ||
            /password|one-time-code|cc-/i.test(node.autocomplete)) return 'expected an editable text field';
        node.focus();
        node.value = action.text;
        if (node.value !== action.text) return 'text not accepted by this field';
        node.dispatchEvent(new Event('input', {bubbles:true}));
        node.dispatchEvent(new Event('change', {bubbles:true}));
    }
    return null;
}'''

SNAPSHOT = r'''function() {
    const controls = [];
    for (const el of document.querySelectorAll('a[href],button,input,textarea,select,[role=button]')) {
        if (!el.checkVisibility({opacityProperty:true, visibilityProperty:true}) || !el.getClientRects().length ||
            el.matches('input:is([type=password i],[type=file i])')) continue;
        const path = [];
        for (let n = el; n && n !== document.body; n = n.parentElement) {
            if (n.id) { path.unshift('#' + CSS.escape(n.id)); break }
            path.unshift(n.localName + ':nth-child(' + (Array.prototype.indexOf.call(n.parentNode.children, n)+1) + ')');
        }
        const selector = path.join(' > ');
        if (selector.length > 256) continue;
        const labelNode = el.labels?.[0];
        const label = el.getAttribute('aria-label') || (labelNode?.checkVisibility() && labelNode.innerText) ||
                      (el.matches('a,button') ? el.innerText : '');
        controls.push(`${selector} [${el.localName}${el.disabled ? ', disabled' : ''}] ${label.slice(0,100)}`);
        if (controls.length === 40) break;
    }
    const text = document.body?.checkVisibility() ? document.body.innerText : '';
    return {title:document.title.slice(0,256), text:text.slice(0,12000), controls,
            partial:text.length>12000 || controls.length===40,
            status:performance.getEntriesByType('navigation')[0]?.responseStatus};
}'''


class Page:
    def __init__(self, pipe, origin):
        self.pipe, self.origin = pipe, origin
        self.buffer = bytearray()
        self.seq = self.blocked = 0
        self.session = self.frame = None
        self.loading = False

    def send(self, method, **params):
        self.seq += 1
        message = dict(id=self.seq, method=method, params=params)
        if self.session:
            message['sessionId'] = self.session
        self.pipe.sendall(json.dumps(message).encode() + b'\0')
        return self.seq

    def receive(self):
        while b'\0' not in self.buffer:
            chunk = self.pipe.recv(65536)
            if not chunk or len(self.buffer) + len(chunk) > 2 * 1024**2:
                raise SystemExit(FAILED)
            self.buffer.extend(chunk)
        end = self.buffer.index(0)
        message = json.loads(self.buffer[:end])
        del self.buffer[:end + 1]
        if 'error' in message:
            raise SystemExit('Chrome could not complete a browser command.')
        method, params = message.get('method'), message.get('params', {})
        if method == 'Fetch.requestPaused':
            self.route(params)
        elif method in ('Page.javascriptDialogOpening', 'Page.windowOpen', 'Page.fileChooserOpened'):
            raise SystemExit('Chrome cannot handle dialogs, new tabs or file pickers.')
        elif method in ('Page.frameStartedLoading', 'Page.frameStoppedLoading') and params['frameId'] == self.frame:
            self.loading = method == 'Page.frameStartedLoading'
        return message

    def route(self, params):
        request_id, req = params['requestId'], params['request']
        if req['url'].startswith(self.origin + '/'):
            if self.origin != PROJECT:
                self.send('Fetch.continueRequest', requestId=request_id)
                return
            if req['method'] == 'GET':
                path = unquote(urlsplit(req['url']).path[1:], errors='strict')
                response = project_resource(path)
                if response:
                    self.send('Fetch.fulfillRequest', requestId=request_id, **response)
                    return
        if params.get('frameId') == self.frame and params['resourceType'] == 'Document':
            raise SystemExit('Page unavailable or navigation outside the approved origin.')
        self.blocked += 1
        self.send('Fetch.failRequest', requestId=request_id, errorReason='BlockedByClient')

    def call(self, method, **params):
        wanted = self.send(method, **params)
        while True:
            message = self.receive()
            if message.get('id') == wanted:
                return message['result']

    def settle(self, seconds):
        # Keep fulfilling requests during waits, including click-driven navigation.
        end = time.monotonic() + seconds
        while self.loading or time.monotonic() < end:
            remaining = max(0, end - time.monotonic())
            if self.loading or b'\0' in self.buffer or select.select([self.pipe], [], [], remaining)[0]:
                self.receive()

    def run(self, function, *args):
        frame = self.call('Page.getFrameTree')['frameTree']['frame']
        if frame.get('unreachableUrl') or not frame['url'].startswith(self.origin + '/'):
            raise SystemExit('Chrome could not load the requested page.')
        context = self.call('Page.createIsolatedWorld', frameId=frame['id'])
        reply = self.call('Runtime.callFunctionOn', executionContextId=context['executionContextId'],
                          functionDeclaration=function, arguments=[{'value': arg} for arg in args],
                          returnByValue=True)
        if 'exceptionDetails' in reply:
            raise SystemExit('Chrome could not inspect the current document.')
        return reply['result']['value']

    def press(self, key):
        if len(key) == 1:
            code = ('Digit' if key.isdigit() else 'Key') + key.upper()
            value, number = key.lower(), ord(key.upper())
        else:
            code, number = key, KEYS[key]
            value = ' ' if key == 'Space' else key
        for event in ('rawKeyDown', 'keyUp'):
            self.call('Input.dispatchKeyEvent', type=event, key=value, code=code,
                      windowsVirtualKeyCode=number, nativeVirtualKeyCode=number)
            # A game that reads the keyboard once per frame only sees a key that
            # stays down for a few frames. Handlers of the key events see it either way.
            if event == 'rawKeyDown':
                self.settle(0.08)

    def visit(self, url, actions, screenshot=False):
        self.call('Browser.setDownloadBehavior', behavior='deny')
        target = self.call('Target.createTarget', url='about:blank')
        self.session = self.call('Target.attachToTarget', targetId=target['targetId'], flatten=True)['sessionId']
        self.call('Page.enable')
        if self.origin == PROJECT:
            self.call('Emulation.setDeviceMetricsOverride', width=1024, height=768,
                      deviceScaleFactor=1, mobile=False)
        self.call('Page.setInterceptFileChooserDialog', enabled=True)
        self.frame = self.call('Page.getFrameTree')['frameTree']['frame']['id']
        self.call('Fetch.enable')
        navigation = self.call('Page.navigate', url=url)
        if navigation.get('errorText') or navigation.get('isDownload'):
            raise SystemExit('Chrome could not load the requested page.')
        self.settle(0.1)
        for index, action in enumerate(actions, 1):
            if action['type'] == 'wait':
                self.settle(action['ms'] / 1000)
                continue
            if action['type'] == 'key':
                self.press(action['key'])
            else:
                error = self.run(INTERACT, action)
                if error:
                    raise SystemExit(f'Chrome action {index}: {error}.')
            self.settle(0.1)
        page = self.run(SNAPSHOT)
        if page.get('status', 0) >= 400:
            raise SystemExit(f"Chrome received HTTP {page['status']}.")
        source = 'Project' if self.origin == PROJECT else self.origin
        lines = [f"{source} page (untrusted): {page['title']}", 'Controls:', *page['controls'],
                 'Visible text:', page['text']]
        if self.blocked:
            lines.append('[Some page resources were blocked or unavailable.]')
        text = '\n'.join(lines)
        output = ''.join(c for c in text if c.isprintable() or c in '\n\t').encode('utf-8', 'replace')
        if page['partial'] or len(output) > 30000:
            output = output[:30000].decode('utf-8', 'ignore').encode() + b'\n[Output truncated]'
        if screenshot:
            png = self.call('Page.captureScreenshot', format='png', captureBeyondViewport=False)['data']
            if len(png) > 1_398_104:
                raise SystemExit('Project screenshot too large. Retry without the screenshot.')
            return json.dumps({'text': output.decode(), 'image': png}, ensure_ascii=False).encode()
        return output


def browse(host, url, actions, screenshot=False):
    flags = sandbox_flags(bool(host)) + network_flags(host)
    # bwrap discards this private tmpfs after *all* browser children have exited.
    home = tempfile.mkdtemp(dir='/tmp')
    args = [CHROME, '--headless', '--remote-debugging-pipe', '--user-data-dir=' + home + '/profile',
            '--disable-extensions', '--disable-background-networking', '--disable-component-update',
            '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-dev-shm-usage',
            '--password-store=basic', *flags, 'about:blank']
    # Chrome reads fd 3 and writes fd 4. Both refer to one private socket
    # endpoint; no DevTools port, command shell or inherited desktop profile.
    pipe, child = socket.socketpair()
    with pipe, child:
        dup = os.POSIX_SPAWN_DUP2
        pid = os.posix_spawn(CHROME, args, {'HOME': home, 'LANG': 'C.UTF-8', 'PATH': '/usr/bin'},
                             file_actions=[(os.POSIX_SPAWN_OPEN, 0, '/dev/null', os.O_RDWR, 0),
                                           (dup, 0, 1), (dup, 0, 2), (dup, child.fileno(), 3),
                                           (dup, child.fileno(), 4)])
        child.close()
        try:
            return Page(pipe, 'https://' + host if host else PROJECT).visit(url, actions, screenshot)
        finally:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)


def timeout(*_):
    raise SystemExit('Chrome timed out. Check for partial actions before retrying.')


if __name__ == '__main__':
    signal.signal(signal.SIGALRM, timeout)
    signal.alarm(20)
    try:
        if len(sys.argv) != 2:
            raise SystemExit(INVALID)
        sys.stdout.buffer.write(browse(*request(sys.argv[1])) + b'\n')
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        # No exception, DevTools response, filesystem path or page log to the model.
        raise SystemExit(FAILED) from None
