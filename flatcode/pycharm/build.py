"""Build the install-from-disk ZIP: python3 -I pycharm/build.py /path/to/pycharm

Run from flatcode/ with the published source-built Mac VSIX in .work/out/.
The PyCharm SDK and its Java runtime are only used at compile time.
"""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
import zipfile


HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
WORK = ROOT / '.work/pycharm'
GSON = 'gson-2.13.2.jar'
GSON_SHA = 'dd0ce1b55a3ed2080cb70f9c655850cda86c206862310009dcb5e5c95265a5e0'


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def add(archive, name, data, executable=False):
    info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
    info.create_system = 3
    info.external_attr = (0o100755 if executable else 0o100644) << 16
    archive.writestr(info, data, zipfile.ZIP_DEFLATED, compresslevel=6)


def build(ide):
    WORK.mkdir(parents=True, exist_ok=True)
    descriptor = (HERE / 'plugin.xml').read_bytes()
    version = ET.fromstring(descriptor).findtext('version')
    release = json.loads((ROOT.parent / 'web/data/flatcode.json').read_text())
    mac = next(f for f in release['files'] if f['file'].endswith('-darwin-arm64.vsix'))
    source = ROOT / '.work/out/flatcode-darwin-arm64.vsix'
    if digest(source) != mac['sha256']:
        sys.exit('Expected the verified Apple silicon release listed in web/data/flatcode.json')
    subprocess.run([sys.executable, '-I', ROOT / 'build/check-package.py', source], check=True)
    gson = WORK / GSON
    if not gson.exists():
        with urllib.request.urlopen('https://repo.maven.apache.org/maven2/com/google/code/gson/gson/2.13.2/' + GSON, timeout=30) as response:
            gson.write_bytes(response.read())
    if digest(gson) != GSON_SHA:
        sys.exit('Gson checksum mismatch')
    jar = io.BytesIO()
    with tempfile.TemporaryDirectory(dir=WORK) as temp:
        javac = os.getenv('JAVAC', ide / 'jbr/bin/javac')
        cp = os.pathsep.join(str(p) for p in [gson, ide / 'lib/*', ide / 'lib/modules/*'])
        subprocess.run([javac, '--release', '21', '-proc:none', '-encoding', 'UTF-8', '-classpath', cp,
                        '-d', temp, *sorted(HERE.glob('src/*.java'))], check=True)
        with zipfile.ZipFile(jar, 'w') as plugin:
            add(plugin, 'META-INF/plugin.xml', descriptor)
            for mode, suffix in [('light', ''), ('dark', '_dark')]:
                icon = (ROOT / f'layer/icons/kilo-{mode}.svg').read_bytes()
                add(plugin, f'META-INF/pluginIcon{suffix}.svg', icon)
                add(plugin, f'icons/claw{suffix}.svg', icon.replace(b'<svg ', b'<svg width="13" height="13" '))
            for file in sorted(Path(temp).rglob('*.class')):
                add(plugin, file.relative_to(temp).as_posix(), file.read_bytes())

    target = WORK / f'flatcode-pycharm-{version}-darwin-arm64.zip'
    with zipfile.ZipFile(source) as vsix, zipfile.ZipFile(target, 'w') as out:
        add(out, 'FlatCode/lib/flatcode.jar', jar.getvalue())
        add(out, 'FlatCode/lib/' + GSON, gson.read_bytes())
        add(out, 'FlatCode/licenses/branding.txt', (ROOT.parent / 'branding/NOTICE.md').read_bytes())
        add(out, 'FlatCode/licenses/gson.txt', b'Gson 2.13.2, Copyright Google LLC. Apache License 2.0 (see LICENSE.txt).\n')
        for entry in sorted(vsix.namelist()):
            name = entry.removeprefix('extension/')
            if name.startswith(('bin/', 'licenses/')) or name in ('LICENSE.txt', 'NOTICE.md', 'THIRD_PARTY_NOTICES.txt'):
                add(out, 'FlatCode/' + name, vsix.read(entry), name == 'bin/kilo')
    with zipfile.ZipFile(target) as archive, zipfile.ZipFile(source) as original:
        engine = archive.getinfo('FlatCode/bin/kilo')
        if archive.testzip() or not (engine.external_attr >> 16 & 0o111) or archive.read(engine) != original.read('extension/bin/kilo'):
            sys.exit('Invalid plugin ZIP or changed Mac executable')
    checksum = digest(target)
    target.with_suffix('.zip.sha256').write_text(f'{checksum}  {target.name}\n')
    print(json.dumps(dict(version=version, engine=release['version'], file=target.name,
                          bytes=target.stat().st_size, sha256=checksum), indent=2))


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    build(Path(sys.argv[1]).resolve())
