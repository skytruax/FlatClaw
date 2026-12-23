"""Offline tests. Never launch Chrome outside a new, networkless bubblewrap."""

import base64
import json
import os
from pathlib import Path
import runpy
import socket
import subprocess
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / 'src-tauri/src/turn/chrome.py'
chrome = runpy.run_path(str(SCRIPT))


class Policy(unittest.TestCase):
    def test_arguments(self):
        parse = chrome['request']
        self.assertEqual(parse('{"url":"demo/a b.html"}'),
                         (None, 'https://project.invalid/demo/a%20b.html', [], False))
        self.assertEqual(parse('{"url":"https://example.org:443/a?q=1"}')[0], 'example.org')
        bad = ['not-json', '[]', '{}', '{"url":"a","url":"b"}', '{"url":"a","js":"1"}']
        for url in ('', 'a' * 2049, '/etc/passwd', '../x', 'a/../x', './x', 'a//x', 'a\\b',
                    'a/%2e%2e/x', '.env', 'x/token.json', 'id_rsa', 'api-key.txt', 'clientsecret.json',
                    'service-account.json', 'javascript:alert(1)', 'file:///tmp/a',
                    'http://example.org', 'https://localhost/', 'https://127.0.0.1', 'https://[::1]',
                    'https://user:pass@example.org', 'https://example.org:8443', 'https://corp.local',
                    'https://example.org\\@other.org', 'https://0x7f000001', ' https://example.org'):
            bad.append(json.dumps({'url': url}))
        click = {'type': 'click', 'selector': '#btn'}
        bad += [json.dumps({'url': 'https://example.org', 'screenshot': True}),
                json.dumps({'url': 'a.html', 'screenshot': 1}),
                json.dumps({'url': 'https://example.org', 'actions': [{'type': 'key', 'key': 'Enter'}]})]
        for key in ('ctrl+l', 'F12', 'a\n', '', True, ['Enter']):
            bad.append(json.dumps({'url': 'a.html', 'actions': [{'type': 'key', 'key': key}]}))
        wait = {'type': 'wait', 'ms': 3000}
        for actions in (None, {}, ['click'], [click] * 13, [wait] * 3, [dict(wait, ms=True)],
                        [dict(wait, ms=0)], [dict(wait, ms=3001)], [dict(click, selector='a'*257)],
                        [dict(click, type='evaluate')], [dict(click, script='1')],
                        [dict(click, type='type', text='x'*2001)], [dict(click, type='type', text='')]):
            bad.append(json.dumps({'url': 'a.html', 'actions': actions}))
        for raw in bad:
            with self.subTest(raw=raw[:80]), self.assertRaises(SystemExit):
                parse(raw)

    @patch.object(socket, 'getaddrinfo')
    def test_pins_only_public_origin_without_network(self, lookup):
        flags = chrome['network_flags']
        public = (None, None, None, None, ('93.184.216.34', 443))
        for ip in ('127.0.0.1', '169.254.169.254', '10.1.2.3', '100.64.0.1', '::1', 'fc00::1', 'ff02::1'):
            lookup.return_value = [public, (None, None, None, None, (ip, 443))]
            with self.subTest(ip=ip), self.assertRaises(SystemExit):
                flags('example.org')
        lookup.return_value = [public]
        options = flags('example.org')
        self.assertIn('--host-resolver-rules=MAP example.org 93.184.216.34, MAP * ~NOTFOUND', options)
        self.assertIn('--proxy-bypass-list=<-loopback>;https://example.org:443', options)

    def test_requires_external_sandbox(self):
        with patch('os.getpid', return_value=42), self.assertRaises(SystemExit):
            chrome['sandbox_flags'](False)

    def test_online_page_routing_without_network(self):
        page = chrome['Page'](None, 'https://example.org')
        page.frame = 'main'
        event = dict(requestId='1', frameId='main', resourceType='Document',
                     request={'url': 'https://example.org/next'})
        with patch.object(page, 'send') as send:
            page.route(event)
            send.assert_called_once_with('Fetch.continueRequest', requestId='1')
            for redirect in ('https://example.org.evil.invalid/', 'http://example.org/',
                             'https://127.0.0.1/', 'file:///project/index.html'):
                event['request']['url'] = redirect
                with self.subTest(redirect=redirect), self.assertRaises(SystemExit):
                    page.route(event)
            event['resourceType'] = 'Image'
            page.route(event)
            send.assert_called_with('Fetch.failRequest', requestId='1', errorReason='BlockedByClient')


@unittest.skipUnless(Path('/usr/bin/bwrap').is_file() and Path(chrome['CHROME']).is_file(),
                     'requires Linux bubblewrap and Google Chrome')
class Browser(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def visit(self, url, actions=None, *, bootstrap=False, error=None, screenshot=False):
        payload = {'url': url}
        if screenshot:
            payload['screenshot'] = True
        if actions is not None:
            payload['actions'] = actions
        raw = json.dumps(payload)
        fd = os.open(self.root, os.O_DIRECTORY)
        self.addCleanup(os.close, fd)
        args = ['/usr/bin/bwrap', '--unshare-all', '--unshare-user', '--disable-userns',
                '--new-session', '--die-with-parent', '--cap-drop', 'ALL', '--clearenv',
                '--setenv', 'LANG', 'C.UTF-8', '--ro-bind', '/usr', '/usr',
                '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
                '--symlink', 'usr/lib64', '/lib64', '--ro-bind', '/etc/fonts', '/etc/fonts',
                '--ro-bind', '/opt/google/chrome', '/opt/google/chrome', '--dev', '/dev',
                '--proc', '/proc', '--size', '536870912', '--tmpfs', '/tmp',
                '--ro-bind-fd', str(fd), '/project', '--chdir', '/project',
                '--', '/usr/bin/python3', '-I', '-c']
        if bootstrap:
            args.extend([SCRIPT.with_name('sandbox.py').read_text(), 'chrome', SCRIPT.read_text()])
        else:
            args.extend([SCRIPT.read_text(), raw])
        result = subprocess.run(args, input=raw if bootstrap else '', timeout=25,
                                capture_output=True, text=True, env={}, pass_fds=(fd,))
        if error:
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')
            self.assertIn(error, result.stderr)
            self.assertNotIn('Traceback', result.stderr)
            self.assertNotIn('PRIVATE', result.stderr)
        else:
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stderr, '')
        return result.stdout

    def test_interact_with_local_assets_and_fresh_profile(self):
        (self.root / 'example page.html').write_text('''<!doctype html><title>Order</title>
            <label>Name <input id="name" value="PRIVATE"></label>
            <label hidden for="notes">PRIVATE</label><textarea id="notes">PRIVATE</textarea>
            <input type="password" value="PRIVATE"><span hidden>PRIVATE</span>
            <button id="go">Confirm</button><output id="result"></output>
            <script src="app.js"></script>''')
        (self.root / 'app.js').write_text('''
            const result = document.querySelector('output');
            result.textContent = localStorage.seen || 'Fresh profile';
            localStorage.seen = 'PRIVATE';
            let current;
            document.querySelector('input').oninput = e => current = e.target.value;
            document.querySelector('button').onclick = () => setTimeout(() => {
              result.textContent = 'Confirmed ' + current;
            }, 180);
            console.error('PRIVATE');
        ''')
        text = self.visit('example page.html', [
            {'type': 'type', 'selector': '#name', 'text': "Ada 'quoted'"},
            {'type': 'click', 'selector': '#go'}, {'type': 'wait', 'ms': 300},
        ], bootstrap=True)
        for item in ('Order', '#name [input]', '#go [button]', "Confirmed Ada 'quoted'"):
            self.assertIn(item, text)
        self.assertNotIn('PRIVATE', text)
        again = self.visit('example page.html')
        self.assertIn('Fresh profile', again)
        self.assertNotIn('PRIVATE', again)

    def test_local_game_keys_and_viewport(self):
        (self.root / 'game.html').write_text('''<canvas></canvas><output></output><script>
            const log = document.querySelector('output');
            for (const event of ['keydown','keyup']) addEventListener(event, e => {
                log.textContent += `${event}:${e.code}:${e.key};`;
            });
        </script>''')
        reply = json.loads(self.visit('game.html', [{'type':'key','key':k} for k in ('ArrowRight','w','Space')],
                                      screenshot=True, bootstrap=True))
        for event in ('keydown','keyup'):
            for code in ('ArrowRight:ArrowRight','KeyW:w','Space: '):
                self.assertIn(event + ':' + code, reply['text'])
        png = base64.b64decode(reply['image'], validate=True)
        self.assertLessEqual(len(png), 1024**2)
        self.assertEqual(png[:8], b'\x89PNG\r\n\x1a\n')
        self.assertEqual(png[16:24], (1024).to_bytes(4,'big') + (768).to_bytes(4,'big'))

    def test_navigation_and_limits(self):
        (self.root / 'a.html').write_text('<a id="go" href="b.html?PRIVATE">Next</a>')
        (self.root / 'b.html').write_text('<title>Second</title><p>' + '&#x4e00;'*18000)
        text = self.visit('a.html', [{'type': 'click', 'selector': '#go'}])
        self.assertIn('Second', text)
        self.assertNotIn('PRIVATE', text)
        self.assertIn('[Output truncated]', text)
        self.assertLessEqual(len(text.encode()), 32000)

    def test_blocked_paths_and_navigation(self):
        (self.root / 'link.html').symlink_to('/proc/self/cmdline')
        (self.root / 'a.html').write_text('<a href="https://other.invalid/PRIVATE">Go</a>')
        self.visit('link.html', error='unavailable')
        self.visit('a.html', [{'type': 'click', 'selector': 'a'}], error='approved origin')
        self.visit('https://other.example/PRIVATE', error='isolated')

    def test_interaction_failures_do_not_echo_input(self):
        (self.root / 'a.html').write_text('<input type=password><button disabled>No</button>')
        for action in ({'type': 'click', 'selector': '#PRIVATE'},
                       {'type': 'click', 'selector': 'button'},
                       {'type': 'type', 'selector': 'input', 'text': 'PRIVATE'}):
            self.visit('a.html', [action], error='Chrome action 1')


if __name__ == '__main__':
    unittest.main()
