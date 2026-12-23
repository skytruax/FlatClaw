"""Bootstrap inside bubblewrap. No policy or credentials come from the project."""
import json
import os
import resource
import stat
import sys


def limit(kind, value):
    hard = resource.getrlimit(kind)[1]
    if hard != resource.RLIM_INFINITY:
        value = min(hard, value)
    resource.setrlimit(kind, (value, value))


def check_project():
    # Bind mounts, sockets and hard links can connect a project to files or
    # services outside it even when the host file system isn't mounted.
    with open('/proc/self/mountinfo', 'rb') as mounts:
        for line in mounts:
            fields = line.split()
            # The launcher mounts the repository's own folder read-only for
            # commands that do not ask for git. Nothing else may be mounted here.
            guarded = fields[4] == b'/project/.git' and b'ro' in fields[5].split(b',')
            if fields[4].startswith(b'/project/') and not guarded:
                raise ValueError('nested mount')
    # Installers and build tools link files to each other inside a project
    # (esbuild in node_modules, Cargo in target). Only a link whose other name
    # lies outside the project connects it to anything, so count the names
    # found here against each file's link count.
    outside = {}
    stack = ['/project']
    while stack:
        try:
            entries = os.scandir(stack.pop())
        except FileNotFoundError:
            continue  # Removed by another process during the walk.
        with entries:
            for entry in entries:
                try:
                    st = entry.stat(follow_symlinks=False)
                except FileNotFoundError:
                    continue
                if stat.S_ISDIR(st.st_mode):
                    stack.append(entry.path)
                elif stat.S_ISREG(st.st_mode):
                    if st.st_nlink > 1:
                        key = (st.st_dev, st.st_ino)
                        outside[key] = outside.get(key, st.st_nlink) - 1
                elif not stat.S_ISLNK(st.st_mode):
                    raise ValueError('special file')
    if any(outside.values()):
        raise ValueError('hard link outside the project')


def identity():
    # Tools look up their own user, group and localhost. /etc is a private
    # tmpfs in this sandbox, so these three files describe only the sandbox.
    uid, gid = os.getuid(), os.getgid()
    try:
        for path, text in (
                ('/etc/passwd', f'user:x:{uid}:{gid}:user:/tmp/home:/usr/bin/bash\n'),
                ('/etc/group', f'user:x:{gid}:\n'),
                ('/etc/hosts', '127.0.0.1 localhost\n::1 localhost\n')):
            if not os.path.lexists(path):
                with open(path, 'x') as entry:
                    entry.write(text)
    except OSError as error:
        # The command can still run. Say why names may not resolve.
        print(f'Sandbox note: could not prepare /etc ({error.strerror}).', file=sys.stderr)


def confirm(handle, path):
    # Bubblewrap mounts a folder by the path that its handle resolved to. What
    # is mounted must be the folder the member approved, and a handle from
    # outside must not stay open for the command: through it a program could
    # walk out of the project. Bubblewrap 0.10 does both for --bind-fd. Older
    # versions do neither, so it is done here for every version.
    held, mounted = os.fstat(handle), os.lstat(path)
    os.close(handle)
    if (held.st_dev, held.st_ino) != (mounted.st_dev, mounted.st_ino):
        raise ValueError('folder replaced')


try:
    for handle, path in zip(sys.argv[3:5], ('/project', '/project/.git')):
        if handle:
            confirm(int(handle), path)
except (OSError, ValueError):
    sys.exit('Unsafe project tree')
limit(resource.RLIMIT_CORE, 0)
limit(resource.RLIMIT_NOFILE, 1024)
limit(resource.RLIMIT_FSIZE, 256 * 1024**2)
# CPU time is counted over all threads of a process. The wall-clock timeout
# bounds the run, so this only stops a runaway that outlives its launcher.
limit(resource.RLIMIT_CPU, 120 * (os.cpu_count() or 1))
limit(resource.RLIMIT_NPROC, 2048)
if os.getcwd() == '/project':
    try:
        check_project()
    except (OSError, ValueError):
        sys.exit('Unsafe project tree')

payload = '{}' if sys.argv[1] == 'computer_use' else sys.stdin.read()
if sys.argv[1] == 'bash':
    request = json.loads(payload)
    try:
        os.chdir(request.get('workdir', '.'))
        if os.path.commonpath(['/project', os.getcwd()]) != '/project':
            raise ValueError('outside project')
    except (ValueError, OSError):
        sys.exit('Invalid project workdir')
    if request['command'] in ('git status', 'git diff'):
        # An automatic read must not invoke user-provided hooks, fsmonitor,
        # external diff commands or text conversion drivers.
        git = ['git', '--no-pager', '-c', 'core.fsmonitor=false', '-c',
               'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false']
        # Nor fetch missing objects through a command named in the repository.
        os.environ['GIT_NO_LAZY_FETCH'] = '1'
        os.environ['GIT_ALLOW_PROTOCOL'] = ''
        if request['command'] == 'git diff':
            # This read needs no approval, so it must not print what the file
            # tools refuse to read: a tracked .env or key file with local changes.
            private = ['**/.env', '**/.env.*', '**/.npmrc', '**/.netrc', '**/*.pem', '**/*.key',
                       '**/*.p12', '**/*.pfx', '**/id_rsa*', '**/id_ed25519*']
            named = ['**/*credential*', '**/*secret*']
            git.extend(['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--', ':(top)'])
            git.extend(f':(top,exclude,glob){pattern}' for pattern in private)
            git.extend(f':(top,exclude,icase,glob){pattern}' for pattern in named)
        else:
            git.extend(['status', '--ignore-submodules=all'])
        os.execv('/usr/bin/git', git)
    identity()
    # Only approved shells may run project executables. Never let them shadow
    # system commands or influence the helper processes or automatic Git reads.
    os.environ['PATH'] += ':/project/node_modules/.bin'
    # Keep shell input off the process command line. The command cannot
    # supply arguments to the sandbox launcher or its own environment. Bash
    # reads it as a script file, not from standard input: a program that reads
    # its input would otherwise consume the rest of the command.
    script = os.memfd_create('command', 0)
    os.set_inheritable(script, True)
    os.write(script, request['command'].encode())
    os.lseek(script, 0, os.SEEK_SET)
    os.dup2(os.open('/dev/null', os.O_RDONLY), 0)
    os.execv('/usr/bin/bash', ['bash', '--noprofile', '--norc', f'/proc/self/fd/{script}'])

if sys.argv[1] == 'computer_use':
    identity()
helper = sys.argv[2]
sys.argv = ['project-tool', payload]
exec(compile(helper, '<project-tool>', 'exec'), {'__name__': '__main__', 'check_project': check_project})
