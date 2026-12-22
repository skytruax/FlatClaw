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
        if any(line.split()[4].startswith(b'/project/') for line in mounts):
            raise ValueError('nested mount')
    stack = ['/project']
    while stack:
        with os.scandir(stack.pop()) as entries:
            for entry in entries:
                st = entry.stat(follow_symlinks=False)
                if stat.S_ISDIR(st.st_mode):
                    stack.append(entry.path)
                elif not (stat.S_ISLNK(st.st_mode) or
                          (stat.S_ISREG(st.st_mode) and st.st_nlink == 1)):
                    raise ValueError('special file')


limit(resource.RLIMIT_CORE, 0)
limit(resource.RLIMIT_NOFILE, 1024)
limit(resource.RLIMIT_FSIZE, 256 * 1024**2)
limit(resource.RLIMIT_CPU, 120)
limit(resource.RLIMIT_NPROC, 2048)
if os.getcwd() == '/project':
    try:
        check_project()
    except (OSError, ValueError):
        sys.exit('Unsafe project tree')

payload = sys.stdin.read()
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
        if request['command'] == 'git diff':
            git.extend(['diff', '--no-ext-diff', '--no-textconv'])
        else:
            git.append('status')
        os.execv('/usr/bin/git', git)
    # Keep shell input off the process command line. The command cannot
    # supply arguments to the sandbox launcher or its own environment.
    script = os.memfd_create('command')
    os.write(script, request['command'].encode())
    os.lseek(script, 0, os.SEEK_SET)
    os.dup2(script, 0)
    os.execv('/usr/bin/bash', ['bash', '--noprofile', '--norc', '-s'])

if sys.argv[1] == 'computer_use':
    request = json.loads(payload)
    request.setdefault('actions', [])
    payload = json.dumps(request)
helper = sys.argv[2]
sys.argv = ['project-tool', payload]
exec(compile(helper, '<project-tool>', 'exec'), {'__name__': '__main__'})
