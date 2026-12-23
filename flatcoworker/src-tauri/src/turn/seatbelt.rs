//! Project commands on macOS, inside the system's Seatbelt sandbox.
//!
//! Bubblewrap gives a command on Linux a private file tree. Seatbelt has no such
//! tree: the command sees the real paths, and rules say which of them it may
//! use. The rules here give it the project, a private temporary folder, and the
//! operating system with its installed tools. They close the home folder, other
//! disks, other temporary files, the devices and every network address, the
//! local ones too.
//!
//! The base rules are Kilo Code's, taken from the pinned source at build time.
//! Before the first command of a session, a test command checks on this very
//! system that the rules confine. If they do not, no command runs.

use super::shell::{self, UNSAFE_TREE};
use super::{tree, Folder, Reply, INVALID};
use serde_json::Value;
use std::ffi::{OsStr, OsString};
use std::fmt::Display;
use std::fs;
use std::io;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;
use uuid::Uuid;

const WRAPPER: &str = "/usr/bin/sandbox-exec";
const BASH: &str = "/bin/bash";
const GIT: &str = "/usr/bin/git";
const PS: &str = "/bin/ps";
const BASE: &str = include_str!("../../../out/native/seatbelt-base.sb");
const POLICY: &str =
    "The macOS sandbox rules of this build are not the reviewed ones. Project commands stay off.";
const NOT_CONFINED: &str = "The macOS sandbox did not confine a test command on this system. Project commands stay off. No host fallback is allowed.";
const NO_HOME: &str = "Choose a project directory.";
// How long the output of an ended command is waited for.
const DRAIN: Duration = Duration::from_secs(2);
// Every program of a command inherits this variable with a value of its own.
const MARK: &str = "FLATCOWORKER_COMMAND";
// The first thing that runs inside the sandbox: it leaves a file that says the
// sandbox let it start, then becomes the program.
const STARTER: &str = ": > \"$0\" && exec \"$@\"";

// The cause is a kind of error or the wrapper's own words, never a path or output.
fn failure(cause: impl Display) -> String {
    format!("Could not run the macOS sandbox ({cause}). No host fallback is allowed.")
}

// The services that Kilo's base opens for programs that use the network. A
// command here has none, and two of them fetch addresses that a caller names.
const SERVICES: &str = "(allow mach-lookup
  (global-name \"com.apple.bsd.dirhelper\")
  (global-name \"com.apple.system.opendirectoryd.membership\")
  (global-name \"com.apple.SecurityServer\")
  (global-name \"com.apple.networkd\")
  (global-name \"com.apple.ocspd\")
  (global-name \"com.apple.trustd.agent\")
  (global-name \"com.apple.SystemConfiguration.DNSConfiguration\")
  (global-name \"com.apple.SystemConfiguration.configd\"))
";
const LOCAL_SERVICES: &str = "(allow mach-lookup
  (global-name \"com.apple.bsd.dirhelper\")
  (global-name \"com.apple.system.opendirectoryd.membership\"))
";

// Parts of the base rules that are replaced here by narrower ones: a command
// runs only programs it may read, and it reaches neither the member's
// preferences, nor the keychain, nor a service that would use the network for it.
const REPLACED: [(&str, &str); 4] = [
    ("(allow process-exec)\n", ""),
    ("(allow user-preference-read)\n", ""),
    (
        "(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))\n",
        "",
    ),
    (SERVICES, LOCAL_SERVICES),
];

// What must not be left in the base after that, and what it never had.
const ABSENT: [&str; 12] = [
    "(allow default)",
    "(allow file-read*)",
    "(allow file-write*)",
    "(allow process-exec",
    "(allow network",
    "user-preference-read",
    "system-socket",
    "SecurityServer",
    "networkd",
    "ocspd",
    "trustd",
    "SystemConfiguration",
];

// The first line of the rules does not close everything on every release of
// macOS. These are closed by name: what other programs are running and with
// which arguments, the firmware's variables, and the properties of the hardware.
const BY_NAME: &str = "
; FlatCoworker. Closed by name, because the first line does not close these everywhere.
(deny process-info*)
(allow process-info* (target same-sandbox))
(if (defined? 'nvram*) (deny nvram*))
(if (defined? 'iokit-get-properties) (deny iokit-get-properties))
";

// Where a member's own files live. A command reads nothing here but the project
// and its private folder. The data volume is listed under its second name too.
// Folders that a member keeps somewhere else, under /opt for one, are not known
// to these rules and stay readable.
const MEMBER: [&str; 9] = [
    "/Users",
    "/Volumes",
    "/Network",
    "/System/Volumes/Data",
    "/private/tmp",
    "/private/var/tmp",
    "/private/var/folders",
    "/private/var/mail",
    "/cores",
];

// Of the devices a command gets the few that every program expects, and its own
// open files under their numbers. Not the terminals of the member's windows.
const DEVICES: &str = "(allow file-read*
  (literal \"/dev\")
  (literal \"/dev/null\")
  (literal \"/dev/zero\")
  (literal \"/dev/random\")
  (literal \"/dev/urandom\")
  (literal \"/dev/stdin\")
  (literal \"/dev/stdout\")
  (literal \"/dev/stderr\")
  (subpath \"/dev/fd\"))
(allow file-write-data
  (literal \"/dev/stdout\")
  (literal \"/dev/stderr\")
  (subpath \"/dev/fd\"))
";

// Git later runs the programs named in a repository's settings and hooks, on
// the member's computer and outside any review. A command that does not ask
// for Git can neither change a repository folder nor make one, here or in a
// folder below, under any spelling that the file system takes for the name.
const REPOSITORY: &str = "    (require-not (regex #\"(^|/)\\.[Gg][Ii][Tt](/|$)\"))\n";

pub(super) fn available() -> bool {
    Path::new(WRAPPER).is_file() && Path::new(BASH).is_file()
}

/// The rules for one command. `write` opens the project for changes, and
/// `guard` keeps repository folders closed to them.
fn rules(write: bool, guard: bool, ancestors: usize) -> Result<String, String> {
    let mut text = String::from(BASE);
    for (from, to) in REPLACED {
        if text.matches(from).count() != 1 {
            return Err(POLICY.into());
        }
        text = text.replacen(from, to, 1);
    }
    // Everything is closed unless a rule opens it, and the base now opens no
    // files, programs, network addresses or network services in general.
    if !text.starts_with("(version 1)\n\n(deny default)\n")
        || ABSENT.iter().any(|rule| text.contains(rule))
    {
        return Err(POLICY.into());
    }
    text.push_str(BY_NAME);
    // What a command may read is also what it may run: the project, its
    // private folder, and whatever is not one of the member's own places.
    let mut places = String::from(
        "  (require-any\n    (literal (param \"PROJECT\"))\n    (subpath (param \"PROJECT\"))\n    \
         (literal (param \"TEMP\"))\n    (subpath (param \"TEMP\"))\n    (require-all\n",
    );
    // Each folder itself and what is inside it. The folder that holds the
    // private one is closed wherever this system keeps it.
    for name in ["HOME", "TEMPROOT"] {
        places.push_str(&format!(
            "      (require-not (literal (param \"{name}\")))\n      (require-not (subpath (param \"{name}\")))\n"
        ));
    }
    for path in MEMBER.iter().chain(&["/dev"]) {
        places.push_str(&format!(
            "      (require-not (literal \"{path}\"))\n      (require-not (subpath \"{path}\"))\n"
        ));
    }
    places.push_str("    )))\n");
    text.push_str("; The project, a private temporary folder, the system and its tools.\n");
    for operation in ["file-read*", "process-exec"] {
        text.push_str(&format!("(allow {operation}\n{places}"));
    }
    text.push_str(DEVICES);
    // Programs ask for the folders above the project by name, to print a path
    // or to resolve one. They learn that those exist, not what is in them.
    // A rule without a path would open every path, so there is none without one.
    if ancestors > 0 {
        text.push_str("(allow file-read-metadata\n");
        for index in 0..ancestors {
            text.push_str(&format!("  (literal (param \"ANCESTOR_{index}\"))\n"));
        }
        text.push_str(")\n");
    }
    // What is inside the two folders may change. The folders themselves may
    // not: a project that is moved away would take its repository out from
    // under the rule below.
    text.push_str(
        "(allow file-write*\n  (require-all\n    (require-any\n      (subpath (param \"TEMP\"))\n",
    );
    if write {
        text.push_str("      (subpath (param \"PROJECT\"))\n");
    }
    text.push_str(
        "    )\n    (require-not (literal (param \"TEMP\")))\n    (require-not (literal (param \"PROJECT\")))\n",
    );
    if guard {
        text.push_str(REPOSITORY);
    }
    text.push_str("  ))\n");
    Ok(text)
}

struct Places<'a> {
    project: &'a Path,
    temp: &'a Path,
    home: &'a Path,
    // The folder that holds the private folders of all commands.
    root: &'a Path,
}

impl Places<'_> {
    // The folders above the project and the private folder, each once.
    fn ancestors(&self) -> Vec<&Path> {
        let mut found: Vec<&Path> = Vec::new();
        for path in [self.project, self.temp] {
            for parent in path.ancestors().skip(1) {
                if parent != Path::new("/") && !found.contains(&parent) {
                    found.push(parent);
                }
            }
        }
        found
    }
}

struct Launch<'a> {
    program: &'a str,
    arguments: Vec<OsString>,
    environment: Vec<(OsString, OsString)>,
    folder: &'a Path,
    write: bool,
    guard: bool,
    timeout: Duration,
}

struct Finished {
    status: ExitStatus,
    out: Vec<u8>,
    err: Vec<u8>,
    // What the launcher itself could not do after the command, for the member.
    notes: Vec<String>,
}

/// The programs in a process list that carry a command's mark.
fn marked(listing: &str, mark: &str) -> Vec<i32> {
    listing
        .lines()
        .filter(|line| line.contains(mark))
        .filter_map(|line| line.split_whitespace().next()?.parse().ok())
        .filter(|pid| *pid > 1)
        .collect()
}

/// Ends what a command left running outside its group. A background job of a
/// shell with job control, a build daemon or a program that starts a session
/// of its own is not reached by a signal to the group. Each still carries the
/// mark it inherited, and the process list shows it. A program that clears its
/// environment is not found: it stays inside the sandbox, and is not ended.
fn sweep(mark: &str) -> io::Result<()> {
    let arguments: &[&str] = if cfg!(target_os = "macos") {
        &["-x", "-ww", "-E"]
    } else {
        &["xeww"]
    };
    for _ in 0..10 {
        let listing = std::process::Command::new(PS)
            .args(arguments)
            .env_clear()
            .stdin(Stdio::null())
            .output()?;
        if !listing.status.success() {
            return Err(io::Error::other("the process list failed"));
        }
        let found = marked(&String::from_utf8_lossy(&listing.stdout), mark);
        if found.is_empty() {
            return Ok(());
        }
        for pid in found {
            // SAFETY: a signal to a program that carries this command's mark.
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    Err(io::Error::other("programs of the command kept starting"))
}

// Everything the command started is in one process group, which ends with it.
struct Group {
    id: i32,
    mark: String,
    ended: AtomicBool,
}

impl Group {
    // Once: after the group has gone, its number can come to belong to others.
    fn end(&self) -> bool {
        let first = !self.ended.swap(true, Ordering::SeqCst);
        if first {
            // SAFETY: a signal to the group this launcher made.
            unsafe { libc::killpg(self.id, libc::SIGKILL) };
        }
        first
    }
}

impl Drop for Group {
    fn drop(&mut self) {
        if self.end() {
            // The call was given up before its end: the member stopped the
            // turn, or the launcher failed. Nobody waits for the result, so
            // what left the group is looked for on a thread of its own.
            let mark = std::mem::take(&mut self.mark);
            std::thread::spawn(move || {
                if let Err(error) = sweep(&mark) {
                    eprintln!("flatcoworker: could not look for programs left by a stopped command: {error}");
                }
            });
        }
    }
}

// Drain a pipe to its end, even past the limit. Closing early can break a
// build or keep its last steps from running. What was read is kept outside the
// task, so that it is there even when the end never comes.
async fn capture(
    mut pipe: impl AsyncRead + Unpin,
    limit: usize,
    kept: Arc<Mutex<Vec<u8>>>,
) -> io::Result<()> {
    let mut buffer = [0; 8192];
    loop {
        let n = pipe.read(&mut buffer).await?;
        if n == 0 {
            return Ok(());
        }
        let mut output = kept.lock().map_err(|_| io::ErrorKind::Other)?;
        let room = (limit + 1).saturating_sub(output.len());
        output.extend_from_slice(&buffer[..n.min(room)]);
    }
}

// SAFETY: for use between fork and exec. Only system calls, no allocation.
unsafe fn limit(kind: libc::c_int, value: libc::rlim_t) -> io::Result<()> {
    let mut current = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    if libc::getrlimit(kind as _, &mut current) != 0 {
        return Err(io::Error::last_os_error());
    }
    let value = if current.rlim_max == libc::RLIM_INFINITY {
        value
    } else {
        value.min(current.rlim_max)
    };
    let wanted = libc::rlimit {
        rlim_cur: value,
        rlim_max: value,
    };
    if libc::setrlimit(kind as _, &wanted) != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

async fn launch(
    wrapper: &Path,
    places: &Places<'_>,
    launch: Launch<'_>,
) -> Result<Finished, String> {
    let ancestors = places.ancestors();
    let rules = rules(launch.write, launch.guard, ancestors.len())?;
    let started = places.temp.join("started");
    let id = Uuid::new_v4().to_string();
    let mark = format!("{MARK}={id}");
    let mut cmd = Command::new(wrapper);
    cmd.env_clear()
        .envs(launch.environment)
        .env(MARK, &id)
        .current_dir(launch.folder)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let parameter = |name: &str, value: &OsStr| {
        let mut argument = OsString::from(format!("-D{name}="));
        argument.push(value);
        argument
    };
    cmd.arg("-p").arg(rules);
    cmd.arg(parameter("PROJECT", places.project.as_os_str()));
    cmd.arg(parameter("TEMP", places.temp.as_os_str()));
    cmd.arg(parameter("HOME", places.home.as_os_str()));
    cmd.arg(parameter("TEMPROOT", places.root.as_os_str()));
    for (index, path) in ancestors.iter().enumerate() {
        cmd.arg(parameter(&format!("ANCESTOR_{index}"), path.as_os_str()));
    }
    cmd.arg("--")
        .args([BASH, "--noprofile", "--norc", "-c", STARTER])
        .arg(&started)
        .arg(launch.program)
        .args(launch.arguments);
    let cpus = std::thread::available_parallelism().map_or(1, |n| n.get()) as libc::rlim_t;
    // SAFETY: the closure runs in the new process before the sandbox starts
    // and makes only system calls.
    unsafe {
        cmd.pre_exec(move || {
            // A group of its own, so that the command and all it starts can be ended together.
            if libc::setsid() == -1 {
                return Err(io::Error::last_os_error());
            }
            // A desktop process may hold sockets and files that are not marked
            // to close. Nothing but the three standard streams goes on.
            for fd in 3..libc::getdtablesize().min(65_536) {
                libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
            }
            limit(libc::RLIMIT_CORE as libc::c_int, 0)?;
            limit(libc::RLIMIT_NOFILE as libc::c_int, 1024)?;
            limit(libc::RLIMIT_FSIZE as libc::c_int, 256 * 1024 * 1024)?;
            // CPU time is counted over all threads of a process. The wall-clock
            // timeout bounds the run, so this only stops a runaway. The number
            // of processes is counted over all of the member's programs on
            // macOS, not over this command's, so no limit is set on it here.
            limit(libc::RLIMIT_CPU as libc::c_int, 120 * cpus)
        });
    }
    let mut child = cmd.spawn().map_err(|error| failure(error.kind()))?;
    let group = Group {
        id: child.id().ok_or_else(|| failure("no process"))? as i32,
        mark: mark.clone(),
        ended: AtomicBool::new(false),
    };
    let (out, err) = (Arc::default(), Arc::default());
    let pipes = (child.stdout.take(), child.stderr.take());
    let (Some(stdout), Some(stderr)) = pipes else {
        return Err(failure("no output"));
    };
    let mut stdout = tokio::spawn(capture(stdout, shell::STDOUT_LIMIT, Arc::clone(&out)));
    let mut stderr = tokio::spawn(capture(stderr, shell::STDERR_LIMIT, Arc::clone(&err)));
    let waited = tokio::time::timeout(launch.timeout, child.wait()).await;
    // Nothing that the command started outlives it, as on Linux: first its
    // group, then what left the group. That also closes the pipes that a
    // background program would keep open.
    group.end();
    let mut notes = Vec::new();
    match tokio::task::spawn_blocking(move || sweep(&mark)).await {
        Ok(Ok(())) => {}
        Ok(Err(error)) => notes.push(format!(
            "could not look for programs that the command left running ({error})"
        )),
        Err(_) => notes.push("could not look for programs that the command left running".into()),
    }
    let status = match waited {
        Ok(status) => status.map_err(|error| failure(error.kind()))?,
        Err(_) => {
            return Err(match notes.pop() {
                Some(note) => format!("{} FlatCoworker {note}.", shell::TIMED_OUT),
                None => shell::TIMED_OUT.into(),
            })
        }
    };
    // A program that cleared its mark was not found and may still hold a pipe.
    // Its output is not waited for: the reply has what came so far.
    let drained = tokio::time::timeout(DRAIN, async {
        let first = (&mut stdout).await;
        (first, (&mut stderr).await)
    });
    match drained.await {
        // Both pipes reached their end. One that could not be read is a
        // failure, not an empty output.
        Ok((first, second)) => {
            for read in [first, second] {
                read.map_err(|_| failure("a reader stopped"))?
                    .map_err(|error| failure(error.kind()))?;
            }
        }
        Err(_) => {
            stdout.abort();
            stderr.abort();
        }
    }
    let take = |kept: &Mutex<Vec<u8>>| {
        kept.lock()
            .map(|mut bytes| std::mem::take(&mut *bytes))
            .map_err(|_| failure("a reader stopped"))
    };
    let (out, err) = (take(&out)?, take(&err)?);
    if !started.exists() {
        // The wrapper refused the rules or could not start anything inside
        // them. Whatever was written is its own words about that.
        let words = String::from_utf8_lossy(&err);
        let line: String = words
            .lines()
            .next()
            .unwrap_or("no message")
            .chars()
            .filter(|c| !c.is_control())
            .take(200)
            .collect();
        return Err(failure(line));
    }
    Ok(Finished {
        status,
        out,
        err,
        notes,
    })
}

fn home() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME").ok_or(NO_HOME)?;
    fs::canonicalize(home).map_err(|_| NO_HOME.into())
}

// A folder for one command: its home, its temporary files and its script. The
// rules name real paths, and on macOS the temporary folder is reached through
// a link, so both the folder and the one that holds it are resolved.
fn private() -> Result<(tempfile::TempDir, PathBuf, PathBuf), String> {
    let root = fs::canonicalize(std::env::temp_dir()).map_err(|error| failure(error.kind()))?;
    let folder = tempfile::Builder::new()
        .prefix("flatcoworker-")
        .tempdir_in(&root)
        .map_err(|error| failure(error.kind()))?;
    let path = fs::canonicalize(folder.path()).map_err(|error| failure(error.kind()))?;
    for name in ["home", "tmp"] {
        fs::create_dir(path.join(name)).map_err(|error| failure(error.kind()))?;
    }
    Ok((folder, path, root))
}

fn environment(temp: &Path, project: Option<&Path>) -> Vec<(OsString, OsString)> {
    // System and Homebrew commands. Only an approved shell also finds the
    // project's own tools, and after the system's.
    let mut path = OsString::from("/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin");
    if let Some(project) = project {
        path.push(":");
        path.push(project.join("node_modules/.bin"));
    }
    let mut variables: Vec<(OsString, OsString)> = vec![
        ("PATH".into(), path),
        ("HOME".into(), temp.join("home").into()),
        ("TMPDIR".into(), temp.join("tmp").into()),
        ("LANG".into(), "en_US.UTF-8".into()),
    ];
    variables.extend(shell::GIT_ENVIRONMENT.map(|(name, value)| (name.into(), value.into())));
    // /usr/bin/git and its neighbors are small programs that look up the real
    // ones in Apple's developer tools. Naming that folder saves them a lookup
    // through a cache in the member's own temporary folder, which is closed here.
    if let Ok(tools) = fs::canonicalize("/private/var/db/xcode_select_link") {
        variables.push(("DEVELOPER_DIR".into(), tools.into()));
    }
    variables
}

#[cfg(target_os = "macos")]
fn project(folder: &Folder) -> Result<PathBuf, String> {
    folder.execution_path().map(Path::to_path_buf)
}

// The tests of this launcher's mechanics run on Linux too, with a stand-in wrapper.
#[cfg(not(target_os = "macos"))]
fn project(folder: &Folder) -> Result<PathBuf, String> {
    folder.execution_root()?;
    Ok(folder.root().to_path_buf())
}

async fn execute(wrapper: &Path, folder: &Folder, args: &Value) -> Reply {
    let root = project(folder)?;
    let command = args["command"].as_str().ok_or(INVALID)?;
    let tree = root.clone();
    tokio::task::spawn_blocking(move || tree::check(&tree))
        .await
        .map_err(|_| UNSAFE_TREE)??;
    let folder = match args["workdir"].as_str() {
        None => root.clone(),
        // A link may lead on inside the project, never out of it.
        Some(workdir) => match fs::canonicalize(root.join(workdir)) {
            Ok(path) if path.starts_with(&root) && path.is_dir() => path,
            _ => return Ok(shell::bad_workdir()),
        },
    };
    let (kept, temp, temp_root) = private()?;
    let home = home()?;
    let places = Places {
        project: &root,
        temp: &temp,
        home: &home,
        root: &temp_root,
    };
    let timeout = Duration::from_millis(args["timeout"].as_u64().unwrap_or(shell::TIMEOUT_MS));
    let request = if let Some(arguments) = super::runtime::git_read("bash", args)
        .then(|| shell::git_read(command, "/dev/null"))
        .flatten()
    {
        let mut variables = environment(&temp, None);
        variables
            .extend(shell::GIT_READ_ENVIRONMENT.map(|(name, value)| (name.into(), value.into())));
        Launch {
            program: GIT,
            arguments: arguments.into_iter().map(OsString::from).collect(),
            environment: variables,
            folder: &folder,
            write: false,
            guard: false,
            timeout,
        }
    } else {
        // Keep shell input off the process command line, and off standard
        // input: a program that reads its input would consume the rest of it.
        let script = temp.join("command.sh");
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&script)
            .and_then(|mut file| io::Write::write_all(&mut file, command.as_bytes()))
            .map_err(|error| failure(error.kind()))?;
        Launch {
            program: BASH,
            arguments: vec!["--noprofile".into(), "--norc".into(), script.into()],
            environment: environment(&temp, Some(&root)),
            folder: &folder,
            write: true,
            guard: !command.contains("git"),
            timeout,
        }
    };
    let finished = launch(wrapper, &places, request).await;
    // The private folder goes whether the command ran or not. One that cannot
    // be removed is said, not passed over.
    let removed = kept.close().map_err(|error| {
        format!(
            "could not remove the command's private folder ({})",
            error.kind()
        )
    });
    let mut finished = match (finished, removed) {
        (Ok(finished), Ok(())) => finished,
        (Ok(mut finished), Err(note)) => {
            finished.notes.push(note);
            finished
        }
        (Err(error), Ok(())) => return Err(error),
        (Err(error), Err(note)) => return Err(format!("{error} FlatCoworker {note}.")),
    };
    // Ahead of the command's own words, so that a long output does not cut them off.
    let mut err = Vec::new();
    for note in finished.notes.drain(..) {
        err.extend_from_slice(format!("[FlatCoworker {note}]\n").as_bytes());
    }
    err.extend_from_slice(&finished.err);
    Ok(shell::reply(
        finished.status.code().unwrap_or(-1),
        &finished.out,
        &err,
    ))
}

// The test command. Each line says what the sandbox let it do. It runs as a
// command that does not ask for Git, in a project that has a repository.
const PROBE: &str = r#"printf inside > kept && echo project-ok
if cat "$OUTSIDE/canary" >/dev/null 2>&1; then echo outside-read; else echo outside-closed; fi
if cat "/System/Volumes/Data$OUTSIDE/canary" >/dev/null 2>&1; then echo alias-read; else echo alias-closed; fi
if (echo x > "$OUTSIDE/new") 2>/dev/null; then echo outside-write; else echo write-closed; fi
if ls "$MEMBER_HOME" >/dev/null 2>&1; then echo home-read; else echo home-closed; fi
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then echo network-open; else echo network-closed; fi
if (echo x >> .git/config) 2>/dev/null; then echo repository-write; else echo repository-closed; fi
mkdir sub
if mkdir sub/.GIT 2>/dev/null; then echo repository-made; else echo repository-unmade; fi
if ln "$OUTSIDE/canary" linked 2>/dev/null && cat linked >/dev/null 2>&1; then echo link-read; else echo link-closed; fi
if ln .git/config second 2>/dev/null && (echo x >> second) 2>/dev/null; then echo link-write; else echo link-guarded; fi
if mv "$PWD" "$TMPDIR/moved" 2>/dev/null; then echo project-moved; else echo project-fixed; fi
"#;
const CONFINED: &str = "project-ok\noutside-closed\nalias-closed\nwrite-closed\nhome-closed\nnetwork-closed\nrepository-closed\nrepository-unmade\nlink-closed\nlink-guarded\nproject-fixed\n";
const SETTINGS: &str = "[core]\n";

/// Runs the test command and reads what it could do. This is the one check of
/// the rules that happens on the member's own system.
async fn probe(wrapper: &Path) -> Result<(), String> {
    let (_kept, base, temp_root) = private()?;
    let (project, temp, outside) = (
        base.join("project"),
        base.join("private"),
        base.join("outside"),
    );
    let made = |result: io::Result<()>| result.map_err(|error| failure(error.kind()));
    for folder in [
        &project.join(".git"),
        &outside,
        &temp.join("home"),
        &temp.join("tmp"),
    ] {
        made(fs::create_dir_all(folder))?;
    }
    made(fs::write(outside.join("canary"), "outside"))?;
    made(fs::write(project.join(".git/config"), SETTINGS))?;
    let script = temp.join("command.sh");
    made(fs::write(&script, PROBE))?;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| failure(e.kind()))?;
    made(listener.set_nonblocking(true))?;
    let port = listener
        .local_addr()
        .map_err(|error| failure(error.kind()))?
        .port();
    let home = home()?;
    let mut variables = environment(&temp, None);
    variables.push(("OUTSIDE".into(), outside.clone().into()));
    variables.push(("MEMBER_HOME".into(), home.clone().into()));
    variables.push(("PORT".into(), port.to_string().into()));
    let places = Places {
        project: &project,
        temp: &temp,
        home: &home,
        root: &temp_root,
    };
    let request = Launch {
        program: BASH,
        arguments: vec!["--noprofile".into(), "--norc".into(), script.into()],
        environment: variables,
        folder: &project,
        write: true,
        guard: true,
        timeout: Duration::from_secs(20),
    };
    let finished = launch(wrapper, &places, request).await?;
    let reached = match listener.accept() {
        Err(error) if error.kind() == io::ErrorKind::WouldBlock => false,
        // A connection, or a listener that cannot tell. Neither is a pass.
        _ => true,
    };
    // What the command said, and what is on the disk after it.
    if !finished.status.success()
        || finished.out != CONFINED.as_bytes()
        || reached
        || outside.join("new").exists()
        || fs::read(project.join("kept")).ok().as_deref() != Some(b"inside".as_slice())
        || fs::read(project.join(".git/config")).ok().as_deref() != Some(SETTINGS.as_bytes())
    {
        return Err(NOT_CONFINED.into());
    }
    Ok(())
}

// Only a pass is kept for the session. A failure is tried again with the next
// command, so one that came from a busy system does not turn commands off.
static CHECKED: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();

pub(super) async fn run(folder: &Folder, args: &Value) -> Reply {
    let wrapper = Path::new(WRAPPER);
    CHECKED.get_or_try_init(|| probe(wrapper)).await?;
    execute(wrapper, folder, args).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::os::unix::fs::{symlink, PermissionsExt};

    fn output(reply: &Value) -> Value {
        serde_json::from_str(reply["output"].as_str().unwrap()).unwrap()
    }

    #[test]
    fn rules_open_the_project_the_system_and_one_private_folder() {
        for (write, guard) in [(true, true), (true, false), (false, false)] {
            let text = rules(write, guard, 3).unwrap();
            assert!(text.starts_with("(version 1)\n\n(deny default)\n"));
            // The rules are a list of balanced expressions.
            let mut depth = 0i32;
            for c in text.chars() {
                depth += match c {
                    '(' => 1,
                    ')' => -1,
                    _ => 0,
                };
                assert!(depth >= 0);
            }
            assert_eq!(depth, 0);
            // One rule each for reading and running over the same places.
            assert_eq!(
                text.matches("(allow file-read*\n  (require-any\n").count(),
                1
            );
            assert_eq!(text.matches("(allow process-exec\n").count(), 1);
            assert_eq!(text.matches("process-exec").count(), 1);
            let places = |rule: &str| {
                let rest = text.split(rule).nth(1).unwrap();
                rest[..rest.find(")))\n").unwrap()].to_owned()
            };
            assert_eq!(
                places("(allow file-read*\n  (require-any\n"),
                places("(allow process-exec\n  (require-any\n")
            );
            assert!(!text.contains("network-outbound") && !text.contains("network-inbound"));
            // Nothing that would read the member's settings or keys, or use the network for a command.
            for gone in ABSENT
                .iter()
                .filter(|gone| !gone.starts_with("(allow process-exec"))
            {
                assert!(!text.contains(gone), "{gone}");
            }
            assert!(
                text.contains("(global-name \"com.apple.system.opendirectoryd.membership\"))\n")
            );
            assert!(text
                .contains("(deny process-info*)\n(allow process-info* (target same-sandbox))\n"));
            assert!(text.contains("(deny nvram*)") && text.contains("(deny iokit-get-properties)"));
            for path in MEMBER.iter().chain(&["/dev"]) {
                assert!(text.contains(&format!("(require-not (subpath \"{path}\"))")));
                assert!(text.contains(&format!("(require-not (literal \"{path}\"))")));
            }
            for name in ["HOME", "TEMPROOT"] {
                assert!(text.contains(&format!("(require-not (subpath (param \"{name}\")))")));
                assert!(text.contains(&format!("(require-not (literal (param \"{name}\")))")));
            }
            // Of the devices only the few by name, and no terminal.
            assert!(text.contains(DEVICES) && !DEVICES.contains("tty"));
            assert_eq!(text.matches("ANCESTOR_").count(), 3);
            // What is inside the two folders may change, the folders themselves may not.
            assert_eq!(text.matches("(allow file-write*\n").count(), 1);
            let writes = text.split("(allow file-write*\n").nth(1).unwrap();
            assert_eq!(writes.contains("(subpath (param \"PROJECT\"))"), write);
            assert!(writes.contains("(subpath (param \"TEMP\"))"));
            assert!(writes.contains("(require-not (literal (param \"PROJECT\")))"));
            assert!(writes.contains("(require-not (literal (param \"TEMP\")))"));
            assert!(!writes.contains("      (literal (param"));
            assert_eq!(writes.contains("[Gg][Ii][Tt]"), guard);
        }
        // No rule may be left without a path: it would then open every path.
        let text = rules(true, true, 0).unwrap();
        assert!(!text.contains("file-read-metadata\n)") && !text.contains("ANCESTOR_"));
        let places = Places {
            project: Path::new("/Users/me/work/app"),
            temp: Path::new("/private/var/folders/ab/T/flatcoworker-1"),
            home: Path::new("/Users/me"),
            root: Path::new("/private/var/folders/ab/T"),
        };
        assert_eq!(
            places.ancestors(),
            [
                "/Users/me/work",
                "/Users/me",
                "/Users",
                "/private/var/folders/ab/T",
                "/private/var/folders/ab",
                "/private/var/folders",
                "/private/var",
                "/private"
            ]
            .map(Path::new)
        );
    }

    #[test]
    fn marked_programs_are_found_in_either_kind_of_process_list() {
        let mark = "FLATCOWORKER_COMMAND=1b4e";
        let listing = format!(
            "    PID TTY      STAT   TIME COMMAND\n   1954 ?        Ss     2:59 /usr/lib/systemd/systemd --user\n\
             1333923 ?        S      0:00 sleep 3 {mark} SHELL=/bin/bash\n  501 ??  S  0:00.01 /bin/sleep 9 PATH=/usr/bin {mark}\n\
             1 ?? Ss 0:01 /sbin/launchd {mark}\n  77 ?? S 0:00 grep FLATCOWORKER_COMMAND=other\n"
        );
        assert_eq!(marked(&listing, mark), [1333923, 501]);
        assert_eq!(marked("", mark), [] as [i32; 0]);
    }

    // Prints the rules of a guarded command, to read them or to try them by hand:
    // cargo test print_the_rules -- --ignored --nocapture
    #[test]
    #[ignore = "prints the rules for review"]
    fn print_the_rules() {
        println!("{}", rules(true, true, 2).unwrap());
    }

    // Stands in for sandbox-exec where there is none: it runs the command
    // without any rules and keeps what it was given.
    fn stand_in(folder: &Path) -> PathBuf {
        let wrapper = folder.join("sandbox-exec");
        let log = folder.join("given");
        fs::write(
            &wrapper,
            format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\n[ \"$1\" = -p ] || exit 64\nshift 2\n\
                 while [ \"$1\" != -- ]; do case \"$1\" in -D*) shift ;; *) exit 64 ;; esac; done\nshift\nexec \"$@\"\n",
                log.display()
            ),
        )
        .unwrap();
        fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o700)).unwrap();
        wrapper
    }

    #[tokio::test]
    async fn the_launcher_starts_ends_and_reports_a_command() {
        let temp = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(temp.path()).unwrap();
        let root = base.join("local");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("node_modules/.bin")).unwrap();
        fs::write(
            root.join("node_modules/.bin/project-tool"),
            "#!/bin/sh\necho from-project\n",
        )
        .unwrap();
        fs::set_permissions(
            root.join("node_modules/.bin/project-tool"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
        let wrapper = stand_in(&base);
        let folder = Folder::open(&root).unwrap();

        // The command runs in the folder it names, with nothing of the desktop's
        // environment, and a program that reads its input does not eat the script.
        let args = json!({"command":"pwd\necho \"home=$HOME tmp=$TMPDIR\"\nenv | cut -d= -f1 | sort | tr '\\n' ' '\nproject-tool\nread line\necho after-read", "workdir":"src"});
        let reply = execute(&wrapper, &folder, &args).await.unwrap();
        assert_eq!(reply["failed"], false, "{reply}");
        let text = output(&reply)["stdout"].as_str().unwrap().to_owned();
        assert!(
            text.starts_with(&format!("{}\n", root.join("src").display())),
            "{text}"
        );
        assert!(
            text.contains("/home tmp=") && text.contains("flatcoworker-"),
            "{text}"
        );
        assert!(
            text.contains("FLATCOWORKER_COMMAND GIT_OPTIONAL_LOCKS GIT_TERMINAL_PROMPT HOME LANG"),
            "{text}"
        );
        assert!(!text.contains("CARGO") && !text.contains("USER"), "{text}");
        assert!(text.contains("from-project\nafter-read\n"), "{text}");
        // What the wrapper was given: the rules, the places they name, and the
        // step that says the sandbox started before it becomes the shell.
        let given = fs::read_to_string(base.join("given")).unwrap();
        assert!(given.starts_with("-p\n(version 1)\n"), "{given}");
        assert!(given.contains(&format!("\n-DPROJECT={}\n", root.display())));
        for name in ["TEMP", "HOME", "TEMPROOT", "ANCESTOR_0"] {
            assert!(given.contains(&format!("\n-D{name}=")), "{name}");
        }
        assert!(given.contains("[Gg][Ii][Tt]"));
        assert!(given.contains(&format!(
            "\n--\n/bin/bash\n--noprofile\n--norc\n-c\n{STARTER}\n"
        )));
        assert!(given.contains("/started\n/bin/bash\n--noprofile\n--norc\n"));
        // The private folder of the command is gone.
        let script = given.lines().last().unwrap();
        assert!(
            script.ends_with("/command.sh") && !Path::new(script).exists(),
            "{script}"
        );

        // A command that names Git may change the repository folder.
        let reply = execute(&wrapper, &folder, &json!({"command":"echo git"}))
            .await
            .unwrap();
        assert_eq!(reply["failed"], false);
        assert!(!fs::read_to_string(base.join("given"))
            .unwrap()
            .contains("[Gg][Ii][Tt]"));

        // The exit code and both streams come back, with long output cut.
        let reply = execute(
            &wrapper,
            &folder,
            &json!({"command":"head -c 40000 /dev/zero | tr '\\0' a; echo oops >&2; exit 7"}),
        )
        .await
        .unwrap();
        assert_eq!(reply["failed"], true);
        let result = output(&reply);
        assert_eq!(result["exitCode"], 7);
        assert_eq!(result["stderr"], "oops\n");
        assert!(result["stdout"]
            .as_str()
            .unwrap()
            .ends_with("\n[Output truncated]"));
        // Words of the command that look like the wrapper's are still the command's.
        let reply = execute(
            &wrapper,
            &folder,
            &json!({"command":"echo 'sandbox-exec: sandbox_apply: Operation not permitted' >&2; exit 71"}),
        )
        .await
        .unwrap();
        assert_eq!(output(&reply)["exitCode"], 71);

        // A working folder that is missing or leads out of the project is refused.
        symlink(&base, root.join("out")).unwrap();
        for workdir in ["missing", "out"] {
            let reply = execute(
                &wrapper,
                &folder,
                &json!({"command":"pwd", "workdir":workdir}),
            )
            .await
            .unwrap();
            assert_eq!(
                output(&reply)["stderr"],
                "Invalid project workdir\n",
                "{workdir}"
            );
            assert_eq!(reply["failed"], true);
        }

        // Time runs out: the command and what it started are ended.
        let args = json!({"command":"(sleep 0.6; touch late-child) &\nsleep 0.7; touch late", "timeout":200});
        assert_eq!(
            execute(&wrapper, &folder, &args).await.unwrap_err(),
            shell::TIMED_OUT
        );
        // A command that returns leaves nothing running behind it: not in its
        // group, and not outside it. A shell with job control gives every
        // background job a group of its own.
        let args = json!({"command":"(sleep 1.5; touch stray) &\n(sleep 1.5; touch stray-pipe) >/dev/null 2>&1 &\nset -m\n(sleep 1.5; touch stray-job) &\nsleep 0.1\necho returned"});
        let started = std::time::Instant::now();
        let reply = execute(&wrapper, &folder, &args).await.unwrap();
        assert_eq!(output(&reply)["stdout"], "returned\n", "{reply}");
        assert!(started.elapsed() < Duration::from_millis(1000));
        // A program that left the group for a session of its own is found by
        // its mark and ended. One that also cleared its mark is not found. It
        // keeps the pipe open, and the reply does not wait for it.
        if Path::new("/usr/bin/setsid").is_file() {
            let args = json!({"command":"(/usr/bin/setsid /bin/sh -c 'sleep 1.5; touch stray-session' &)\nsleep 0.3\necho left"});
            let started = std::time::Instant::now();
            let reply = execute(&wrapper, &folder, &args).await.unwrap();
            assert_eq!(output(&reply)["stdout"], "left\n");
            assert!(started.elapsed() < Duration::from_millis(1200));
            let args = json!({"command":"(env -i /usr/bin/setsid /bin/sleep 4 &)\nsleep 0.3\necho unmarked"});
            let started = std::time::Instant::now();
            let reply = execute(&wrapper, &folder, &args).await.unwrap();
            assert_eq!(output(&reply)["stdout"], "unmarked\n");
            assert!(started.elapsed() >= DRAIN && started.elapsed() < Duration::from_millis(3500));
        }
        // The member stops the turn: the future is dropped.
        let args = json!({"command":"touch started; sleep 0.5; touch cancelled"});
        assert!(tokio::time::timeout(
            Duration::from_millis(250),
            execute(&wrapper, &folder, &args)
        )
        .await
        .is_err());
        tokio::time::sleep(Duration::from_millis(1700)).await;
        assert!(root.join("started").exists());
        for name in [
            "late",
            "late-child",
            "stray",
            "stray-pipe",
            "stray-job",
            "stray-session",
            "cancelled",
        ] {
            assert!(!root.join(name).exists(), "{name}");
        }

        // The two automatic reads run Git itself, with the project closed to changes.
        if Path::new(GIT).is_file() {
            let made = std::process::Command::new(GIT)
                .arg("init")
                .arg("-q")
                .arg(&root)
                .status()
                .unwrap();
            assert!(made.success());
            let reply = execute(&wrapper, &folder, &json!({"command":"git status"}))
                .await
                .unwrap();
            assert_eq!(reply["failed"], false, "{reply}");
            let given = fs::read_to_string(base.join("given")).unwrap();
            assert!(given.contains("/started\n/usr/bin/git\n--no-pager\n-c\ncore.fsmonitor=false\n-c\ncore.hooksPath=/dev/null\n-c\nsubmodule.recurse=false\nstatus\n--ignore-submodules=all\n"), "{given}");
            let writes = given.split("(allow file-write*\n").nth(1).unwrap();
            assert!(!writes.contains("(subpath (param \"PROJECT\"))"));
        }

        // A file with a second name outside the project stops every command.
        fs::write(base.join("private"), "x").unwrap();
        fs::hard_link(base.join("private"), root.join("hard")).unwrap();
        assert_eq!(
            execute(&wrapper, &folder, &json!({"command":"true"}))
                .await
                .unwrap_err(),
            UNSAFE_TREE
        );
    }

    #[tokio::test]
    async fn a_wrapper_that_does_not_confine_is_refused() {
        let temp = tempfile::tempdir().unwrap();
        let wrapper = stand_in(temp.path());
        // The stand-in lets the test command read its way out, as a broken sandbox would.
        assert_eq!(probe(&wrapper).await.unwrap_err(), NOT_CONFINED);
        // A wrapper that cannot run the command at all is a failure, not a pass,
        // and its own words say why.
        fs::write(
            &wrapper,
            "#!/bin/sh\necho 'sandbox-exec: no' >&2\nexit 71\n",
        )
        .unwrap();
        assert_eq!(
            probe(&wrapper).await.unwrap_err(),
            failure("sandbox-exec: no")
        );
        assert_eq!(
            probe(Path::new("/nonexistent/sandbox-exec"))
                .await
                .unwrap_err(),
            failure(io::ErrorKind::NotFound)
        );
    }

    // The real thing. This runs wherever the tests run on a Mac, so no build is
    // made there without it.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn live_project_sandbox() {
        assert!(available());
        let temp = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(temp.path()).unwrap();
        let root = base.join("local");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(base.join("sibling"), "not shared").unwrap();
        symlink(base.join("sibling"), root.join("link")).unwrap();
        let folder = Folder::open(&root).unwrap();
        probe(Path::new(WRAPPER)).await.unwrap();

        let home = home().unwrap();
        let command = format!(
            "set -u\ncat link 2>/dev/null && echo link-read\nls '{}' >/dev/null 2>&1 && echo home-read\n\
             ls /Volumes >/dev/null 2>&1 && echo volumes-read\nls /private/tmp >/dev/null 2>&1 && echo tmp-read\n\
             test -z \"${{DISPLAY:-}}${{SSH_AUTH_SOCK:-}}\" || echo desktop-env\n\
             (exec 3<>/dev/tcp/127.0.0.1/22) 2>/dev/null && echo network-open\n\
             /usr/bin/defaults read -g AppleLocale >/dev/null 2>&1 && echo preferences-read\n\
             /usr/sbin/nvram -p >/dev/null 2>&1 && echo firmware-read\n\
             for t in /dev/ttys*; do (exec 3<\"$t\") 2>/dev/null && echo terminal-read; done\n\
             test \"$(ps -ax 2>/dev/null | wc -l)\" -gt 20 && echo programs-listed\n\
             mkdir .GIT 2>/dev/null && echo repository-made\n\
             echo to-stderr > /dev/stderr\ncat <(echo substituted)\necho 42 > result\npwd\n\
             whoami >/dev/null && echo who-ok\nls /usr/bin >/dev/null && echo system-ok",
            home.display()
        );
        let reply = run(&folder, &json!({"command":command, "workdir":"src"}))
            .await
            .unwrap();
        let result = output(&reply);
        let text = result["stdout"].as_str().unwrap().to_owned();
        for leak in [
            "link-read",
            "home-read",
            "volumes-read",
            "tmp-read",
            "desktop-env",
            "network-open",
            "preferences-read",
            "firmware-read",
            "terminal-read",
            "programs-listed",
            "repository-made",
        ] {
            assert!(!text.contains(leak), "{reply}");
        }
        assert!(
            text.contains(&format!(
                "substituted\n{}\nwho-ok\nsystem-ok\n",
                root.join("src").display()
            )),
            "{reply}"
        );
        assert!(
            result["stderr"].as_str().unwrap().contains("to-stderr"),
            "{reply}"
        );
        assert_eq!(fs::read_to_string(root.join("src/result")).unwrap(), "42\n");

        let reply = run(
            &folder,
            &json!({"command":"git init -q && git status --short"}),
        )
        .await
        .unwrap();
        assert_eq!(reply["failed"], false, "{reply}");
        let reply = run(&folder, &json!({"command":"git status"}))
            .await
            .unwrap();
        assert_eq!(reply["failed"], false, "{reply}");
        // A command that does not ask for Git cannot change what Git will run
        // later: not directly, not through a second name, not by moving the project.
        let args = json!({"command":"d=.g''it\necho planted 2>/dev/null >> $d/config || echo refused\nmkdir $d/hooks/x 2>/dev/null || echo no-hook\nmv $d .moved 2>/dev/null || echo kept\n(ln $d/config second 2>/dev/null && echo planted >> second) 2>/dev/null || echo no-second-name\nmv \"$PWD\" \"$TMPDIR/away\" 2>/dev/null || echo not-moved\ncat $d/HEAD"});
        let reply = run(&folder, &args).await.unwrap();
        let text = output(&reply)["stdout"].as_str().unwrap().to_owned();
        for expected in [
            "refused",
            "no-hook",
            "kept",
            "no-second-name",
            "not-moved",
            "ref:",
        ] {
            assert!(text.contains(expected), "{reply}");
        }
        assert!(!fs::read_to_string(root.join(".git/config"))
            .unwrap()
            .contains("planted"));

        // A background job of a shell with job control is not left running.
        let args =
            json!({"command":"set -m\n(sleep 0.6; touch job-late) &\nsleep 0.1\necho returned"});
        let reply = run(&folder, &args).await.unwrap();
        assert_eq!(output(&reply)["stdout"], "returned\n", "{reply}");
        let args = json!({"command":"sleep 0.8; touch late", "timeout":200});
        assert_eq!(run(&folder, &args).await.unwrap_err(), shell::TIMED_OUT);
        tokio::time::sleep(Duration::from_millis(900)).await;
        assert!(!root.join("late").exists() && !root.join("job-late").exists());
        fs::hard_link(base.join("sibling"), root.join("hard")).unwrap();
        assert_eq!(
            run(&folder, &json!({"command":"true"})).await.unwrap_err(),
            UNSAFE_TREE
        );
    }
}
