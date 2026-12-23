use super::{Folder, Reply, INVALID};
use serde_json::{json, Value};
use std::{
    io,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    os::unix::fs::PermissionsExt,
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
};

const FAILURE: &str = "Could not run the Linux sandbox. Check bubblewrap, user namespaces and Python 3. No host fallback is allowed.";
const UNSAFE_TREE: &str = "Project contains a mount, hard link, socket, special file or unreadable directory. Use a separate working copy.";
const OLD_BWRAP: &str = "Project tools need bubblewrap 0.8 or later. Update the bubblewrap package. No host fallback is allowed.";
const NO_NAMESPACES: &str = "This system does not let bubblewrap create user namespaces, which the sandbox needs. Ask your administrator to allow them for /usr/bin/bwrap. No host fallback is allowed.";

// Git runs the programs named in .git/config and .git/hooks. A command that may
// write there can plant one for the member's next git command, which runs on
// the host with full rights and outside any review. Commands that do not ask
// for git get the repository's own folder read-only.
//
// The repository is a folder, or in a worktree or submodule a small file that
// points to the real one. Either is guarded. A project without one has nothing
// to guard here, and a command can still create one there.
fn git_folder(root: &impl AsRawFd) -> Result<Option<OwnedFd>, String> {
    // Not blocking, so that a pipe by that name is refused below and not waited for.
    let flags = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC;
    let fd = unsafe { libc::openat(root.as_raw_fd(), c".git".as_ptr(), flags) };
    if fd < 0 {
        return match io::Error::last_os_error().raw_os_error() {
            // No repository at this level.
            Some(libc::ENOENT) => Ok(None),
            // A link in that place, or an entry that cannot be read, is not a repository we can guard.
            _ => Err(UNSAFE_TREE.into()),
        };
    }
    let git = unsafe { OwnedFd::from_raw_fd(fd) };
    // A mount at .git would bring files from another place into the project.
    let mut project: libc::stat = unsafe { std::mem::zeroed() };
    let mut repository: libc::stat = unsafe { std::mem::zeroed() };
    if unsafe { libc::fstat(root.as_raw_fd(), &mut project) } != 0
        || unsafe { libc::fstat(git.as_raw_fd(), &mut repository) } != 0
        || project.st_dev != repository.st_dev
        || !matches!(
            repository.st_mode & libc::S_IFMT,
            libc::S_IFDIR | libc::S_IFREG
        )
    {
        return Err(UNSAFE_TREE.into());
    }
    Ok(Some(git))
}

// Drain both pipes concurrently, even when returning a truncated result. Closing
// early can break a build or prevent its last steps from running.
async fn capture(mut pipe: impl AsyncRead + Unpin, limit: usize) -> io::Result<Vec<u8>> {
    let mut buf = [0; 8192];
    let mut output = Vec::new();
    loop {
        let n = pipe.read(&mut buf).await?;
        if n == 0 {
            return Ok(output);
        }
        output.extend_from_slice(&buf[..n.min((limit + 1).saturating_sub(output.len()))]);
    }
}

fn text(bytes: &[u8], limit: usize) -> String {
    let mut result = String::from_utf8_lossy(&bytes[..bytes.len().min(limit)]).into_owned();
    if bytes.len() > limit {
        result.push_str("\n[Output truncated]");
    }
    result
}

fn spawn(folder: &Folder, name: &str, args: &Value) -> Result<Child, String> {
    let helper = match name {
        "bash" => "",
        "computer_use" => include_str!("computer.py"),
        "chrome" => include_str!("chrome.py"),
        "web_search" => include_str!("websearch.py"),
        _ => return Err(INVALID.into()),
    };
    let mut cmd = Command::new("/usr/bin/bwrap");
    cmd.env_clear()
        .current_dir("/")
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd.args([
        "--unshare-all",
        "--unshare-user",
        "--disable-userns",
        "--new-session",
        "--die-with-parent",
        "--cap-drop",
        "ALL",
        "--clearenv",
        "--setenv",
        "PATH",
        "/usr/local/bin:/usr/bin:/bin",
        "--setenv",
        "HOME",
        "/tmp/home",
        "--setenv",
        "LANG",
        "C.UTF-8",
        "--setenv",
        "GIT_TERMINAL_PROMPT",
        "0",
        "--setenv",
        "GIT_OPTIONAL_LOCKS",
        "0",
        "--ro-bind",
        "/usr",
        "/usr",
        "--symlink",
        "usr/bin",
        "/bin",
        "--symlink",
        "usr/lib",
        "/lib",
        "--symlink",
        "usr/lib64",
        "/lib64",
        "--ro-bind-try",
        "/etc/ld.so.cache",
        "/etc/ld.so.cache",
        "--ro-bind-try",
        "/etc/fonts",
        "/etc/fonts",
        // The commands that Debian and Ubuntu link through alternatives (awk, cc,
        // java, which) and the member's time zone.
        "--ro-bind-try",
        "/etc/alternatives",
        "/etc/alternatives",
        "--ro-bind-try",
        "/etc/localtime",
        "/etc/localtime",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--size",
        "536870912",
        "--tmpfs",
        "/tmp",
        "--dir",
        "/tmp/home",
    ]);
    if name == "chrome" {
        cmd.args(["--ro-bind-try", "/opt/google/chrome", "/opt/google/chrome"]);
    }
    let root = folder.execution_root()?;
    // A desktop process may have open sockets and file handles that are not
    // CLOEXEC. Mark them all before selectively passing the project handle.
    unsafe {
        cmd.pre_exec(|| {
            if libc::syscall(
                libc::SYS_close_range,
                3u32,
                u32::MAX,
                libc::CLOSE_RANGE_CLOEXEC,
            ) < 0
            {
                return Err(io::Error::last_os_error());
            }
            // Leave the desktop session's keyring (Kerberos tickets, disk and
            // share secrets) behind. Where keyrings are not available there is
            // nothing to leave, so a refusal changes nothing.
            libc::syscall(libc::SYS_keyctl, 1, 0);
            Ok(())
        });
    }
    let mut git = None;
    // The handles of the project and of its repository folder, for the launcher inside.
    let mut handles = [String::new(), String::new()];
    if super::runtime::online(name, args) {
        // Only built-in network helpers, never a project script or shell.
        // This branch deliberately has no project mount or project descriptor.
        cmd.args(["--share-net", "--chdir", "/tmp"]);
        for path in [
            "/etc/resolv.conf",
            "/etc/nsswitch.conf",
            "/etc/ssl/certs",
            "/etc/pki/tls/certs",
        ] {
            cmd.args(["--ro-bind-try", path, path]);
        }
    } else {
        let fd = root.as_raw_fd();
        let bind = if name == "chrome" || super::runtime::git_read(name, args) {
            "--ro-bind"
        } else {
            "--bind"
        };
        // The handle is named through /proc, which every bubblewrap since 0.8
        // accepts. Debian 12 and Ubuntu 24.04 ship versions without --bind-fd.
        // Bubblewrap mounts the folder that the handle resolves to, and the
        // launcher inside then confirms that this is the folder behind the
        // handle and closes it, as --bind-fd does in bubblewrap 0.10.
        let handle = |fd: i32| format!("/proc/self/fd/{fd}");
        cmd.args([bind, &handle(fd), "/project", "--chdir", "/project"]);
        handles[0] = fd.to_string();
        let asks_for_git =
            name == "bash" && args["command"].as_str().is_some_and(|c| c.contains("git"));
        if bind == "--bind" && !asks_for_git {
            git = git_folder(root)?;
        }
        if let Some(git) = &git {
            let git = git.as_raw_fd();
            cmd.args(["--ro-bind", &handle(git), "/project/.git"]);
            handles[1] = git.to_string();
            unsafe {
                cmd.pre_exec(move || {
                    if libc::fcntl(git, libc::F_SETFD, 0) == -1 {
                        return Err(io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
        }
        // Pass the pinned picker handle, not a path that can be replaced after
        // approval. Only change the child fd table, never the parent's flags.
        unsafe {
            cmd.pre_exec(move || {
                if libc::fcntl(fd, libc::F_SETFD, 0) == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    cmd.args([
        "--",
        "/usr/bin/python3",
        "-I",
        "-c",
        include_str!("sandbox.py"),
        name,
        helper,
        &handles[0],
        &handles[1],
    ]);
    // Keep both handles alive through spawn. The child confirms and closes them.
    cmd.spawn().map_err(|_| FAILURE.into())
}

// Owned only by the current native Turn. Dropping the turn (including Stop,
// revocation and navigation) kills the namespace before releasing scratch.
#[derive(Default)]
pub(super) struct Computer {
    desktop: Option<(Child, Folder)>,
    scratch: Option<(tempfile::TempDir, Folder)>,
}

impl Computer {
    fn scratch(&mut self) -> Result<Folder, String> {
        if self.scratch.is_none() {
            // Mount only a child of the private directory. Even a program that
            // changes /project's mode cannot expose it to other local accounts.
            let parent = tempfile::Builder::new()
                .permissions(std::fs::Permissions::from_mode(0o700))
                .tempdir_in("/tmp")
                .map_err(|_| FAILURE)?;
            let folder = Folder::open(parent.path())?.create_project("work")?;
            self.scratch = Some((parent, folder));
        }
        Ok(self.scratch.as_ref().ok_or(FAILURE)?.1.clone())
    }

    pub(super) async fn run(
        &mut self,
        folder: Option<&Folder>,
        name: &str,
        args: &Value,
        images: bool,
    ) -> Reply {
        let folder = match folder {
            Some(folder) => folder.clone(),
            None => self.scratch()?,
        };
        if name != "computer_use" {
            return run(&folder, name, args, images).await;
        }
        // Keep the child on the stack while awaiting a response. Timeout,
        // cancellation, a malformed frame or a failed action closes this display.
        let mut child = if args.get("command").is_some() {
            self.desktop = None;
            spawn(&folder, name, args)?
        } else {
            folder.execution_root()?;
            let Some((child, mounted)) = self.desktop.take() else {
                return Ok(
                    json!({"failed":true,"output":"No private display is open. Start a GUI app with command first."}),
                );
            };
            // Confirm the original mount, not just a new handle to the same path.
            mounted.execution_root()?;
            if mounted.root() != folder.root() {
                return Err(super::STALE.into());
            }
            child
        };
        let mut request = args.clone();
        request["capture"] = json!(images);
        let reply = tokio::time::timeout(
            Duration::from_secs(25),
            desktop_step(&mut child, request, images),
        )
        .await
        .map_err(|_| "Private desktop timed out. Check for partial changes before retrying.")??;
        if reply["failed"] != true {
            self.desktop = Some((child, folder));
        }
        Ok(reply)
    }
}

async fn desktop_step(child: &mut Child, request: Value, images: bool) -> Reply {
    let stdin = child.stdin.as_mut().ok_or(FAILURE)?;
    let stdout = child.stdout.as_mut().ok_or(FAILURE)?;
    let mut frame = Vec::new();
    let payload = format!("{request}\n");
    let sent = stdin.write_all(payload.as_bytes()).await;
    BufReader::new(stdout.take(1_500_001))
        .read_until(b'\n', &mut frame)
        .await
        .map_err(|_| FAILURE)?;
    if frame.is_empty() {
        let err = capture(child.stderr.take().ok_or(FAILURE)?, 8192)
            .await
            .map_err(|_| FAILURE)?;
        check_launcher(&err)?;
        return Err("The private desktop closed or expired. Start the GUI app again.".into());
    }
    sent.map_err(|_| FAILURE)?;
    if frame.len() > 1_500_000 || !frame.ends_with(b"\n") {
        return Err(INVALID.into());
    }
    screen_reply(&frame, false, images)
}

async fn run(folder: &Folder, name: &str, args: &Value, images: bool) -> Reply {
    let mut child = spawn(folder, name, args)?;
    let mut stdin = child.stdin.take().ok_or(FAILURE)?;
    let stdout = child.stdout.take().ok_or(FAILURE)?;
    let stderr = child.stderr.take().ok_or(FAILURE)?;
    let screen = name == "chrome" && images && args["screenshot"] == true;
    let limit = if screen { 1_500_000 } else { 32_000 };
    let timeout = args["timeout"].as_u64().unwrap_or(120_000);
    let mut request = args.clone();
    if name == "chrome" && !images {
        request["screenshot"] = json!(false);
    }
    let payload = request.to_string();
    let result = tokio::time::timeout(Duration::from_millis(timeout), async {
        tokio::try_join!(
            async move {
                stdin.write_all(payload.as_bytes()).await?;
                stdin.shutdown().await
            },
            capture(stdout, limit),
            capture(stderr, 8192),
            child.wait()
        )
    })
    .await;
    let Ok(result) = result else {
        return Err("Project action timed out. Check for partial changes before retrying.".into());
    };
    let (_, out, err, status) = result.map_err(|_| FAILURE)?;
    check_launcher(&err)?;
    if status.success() && screen {
        return screen_reply(&out, true, images);
    }
    let code = status.code().unwrap_or(-1);
    Ok(json!({"failed":!status.success(), "output":json!({
        "exitCode":code, "stdout":text(&out,32_000), "stderr":text(&err,8192)
    }).to_string()}))
}

fn check_launcher(err: &[u8]) -> Result<(), String> {
    if err.starts_with(b"bwrap:") {
        // Bubblewrap's own words say which of the three it is. They hold no project content.
        let said = String::from_utf8_lossy(err);
        return Err(if said.contains("Unknown option") {
            OLD_BWRAP
        } else if said.contains("uid map") || said.contains("ew namespace") {
            NO_NAMESPACES
        } else {
            FAILURE
        }
        .into());
    }
    if err.starts_with(b"Unsafe project tree") {
        return Err(UNSAFE_TREE.into());
    }
    Ok(())
}

fn screen_reply(out: &[u8], chrome: bool, images: bool) -> Reply {
    let data: Value = serde_json::from_slice(out).map_err(|_| INVALID)?;
    let summary = data["text"]
        .as_str()
        .filter(|s| s.len() <= 32_000)
        .ok_or(INVALID)?;
    let mut reply = if chrome {
        json!({"failed":false, "output":json!({"exitCode":0,"stdout":summary,"stderr":""}).to_string()})
    } else if summary.starts_with("Computer use failed: ") {
        return Ok(json!({"failed":true,"output":summary}));
    } else {
        json!({"failed":false,"output":summary})
    };
    if images {
        let png = data["image"]
            .as_str()
            .filter(|s| s.starts_with("iVBORw0KGgo") && s.len() <= 1_398_104)
            .ok_or(INVALID)?;
        reply["screenshot"] = json!(png);
    }
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn computer_scratch_is_private_turn_scoped_and_never_a_host_home() {
        let mut first = Computer::default();
        let folder = first.scratch().unwrap();
        let parent = folder.root().parent().unwrap();
        assert_eq!(
            fs::metadata(parent).unwrap().permissions().mode() & 0o077,
            0
        );
        assert!(parent.starts_with("/tmp"));
        assert_eq!(first.scratch().unwrap().root(), folder.root());
        assert_ne!(Computer::default().scratch().unwrap().root(), folder.root());
        drop(first);
        assert!(!parent.exists());
    }

    #[tokio::test]
    #[ignore = "requires Linux host user namespaces, Xvfb and xmessage"]
    async fn computer_scratch_shares_offline_files_and_resumes_only_its_display() {
        let mut computer = Computer::default();
        let action = json!({"actions":[]});
        let reply = computer
            .run(None, "computer_use", &action, true)
            .await
            .unwrap();
        assert_eq!(reply["failed"], true);
        let command = json!({"command":"test ! -e /home && test ! -e /run/user && test -z \"${DISPLAY:-}\" && printf Scratch > title"});
        let reply = computer.run(None, "bash", &command, false).await.unwrap();
        assert_eq!(reply["failed"], false, "{reply}");
        let launch = json!({"command":"xmessage -title \"$(<title)\" Hello"});
        let reply = computer
            .run(None, "computer_use", &launch, true)
            .await
            .unwrap();
        assert!(reply["screenshot"].as_str().unwrap().starts_with("iVBOR"));
        let reply = computer
            .run(None, "computer_use", &action, false)
            .await
            .unwrap();
        assert!(reply["output"].as_str().unwrap().contains("Scratch"));
        assert!(reply.get("screenshot").is_none());
        let mut other = Computer::default();
        let other_folder = other.scratch().unwrap();
        assert!(computer
            .run(Some(&other_folder), "computer_use", &action, false)
            .await
            .is_err());
        assert!(computer.desktop.is_none());
        let path = computer.scratch().unwrap().root().to_owned();
        drop(computer);
        assert!(!path.exists());
        let fresh = Computer::default()
            .run(None, "bash", &json!({"command":"test ! -e title"}), false)
            .await
            .unwrap();
        assert_eq!(fresh["failed"], false);
    }

    #[tokio::test]
    #[ignore = "requires Linux host user namespaces, Chrome and Xvfb"]
    async fn live_project_sandbox() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("local");
        fs::create_dir_all(root.join("src")).unwrap();
        let outside = temp.path().join("sibling");
        fs::write(&outside, "not shared").unwrap();
        symlink(&outside, root.join("link")).unwrap();
        let folder = Folder::open(&root).unwrap();
        let r = run(&folder,"bash", &json!({"command":"set -eu\ntest ! -e ../link\ntest ! -e /home\ntest ! -e /run/user\ntest -z \"${DISPLAY:-}${SENTINEL:-}\"\npython3 -c 'import socket;assert len(socket.if_nameindex()) == 1'\nnode -p '21*2' > result\npwd", "workdir":"src"}), false).await.unwrap();
        assert_eq!(r["failed"], false, "{r}");
        assert!(r["output"].as_str().unwrap().contains("/project/src"));
        assert_eq!(fs::read_to_string(root.join("src/result")).unwrap(), "42\n");
        let bin = root.join("node_modules/.bin");
        fs::create_dir_all(&bin).unwrap();
        symlink("/usr/bin/true", bin.join("project-test")).unwrap();
        symlink("/usr/bin/false", bin.join("node")).unwrap();
        let r = run(
            &folder,
            "bash",
            &json!({"command":"project-test && node --version", "workdir":"src"}),
            false,
        )
        .await
        .unwrap();
        assert_eq!(r["failed"], false, "{r}");
        let r = run(
            &folder,
            "bash",
            &json!({"command":"python3 -c 'print(100000*\"a\")'; exit 7"}),
            false,
        )
        .await
        .unwrap();
        assert!(r["output"].as_str().unwrap().contains("[Output truncated]"));
        assert_eq!(r["failed"], true);
        let r = run(&folder, "bash", &json!({"command":"git init -q"}), false)
            .await
            .unwrap();
        assert_eq!(r["failed"], false, "{r}");
        let r = run(&folder, "bash", &json!({"command":"git status"}), false)
            .await
            .unwrap();
        assert_eq!(r["failed"], false, "{r}");
        // A command that does not ask for git cannot change what git will run later.
        // Such a command reaches the folder without naming it, as a script it runs would.
        let args = json!({"command":"d=.g''it\necho planted 2>/dev/null >> $d/config || echo refused\nmkdir $d/hooks/x 2>/dev/null || echo no-hook\nmv $d .moved 2>/dev/null || echo kept\ncat $d/HEAD"});
        let r = run(&folder, "bash", &args, false).await.unwrap();
        let output = r["output"].as_str().unwrap();
        for expected in ["refused", "no-hook", "kept", "ref:"] {
            assert!(output.contains(expected), "{r}");
        }
        assert!(!fs::read_to_string(root.join(".git/config"))
            .unwrap()
            .contains("planted"));
        // In a worktree the repository is a file that points to the real one. A
        // command that does not ask for git can neither rewrite nor replace it.
        let tree = temp.path().join("worktree");
        fs::create_dir(&tree).unwrap();
        fs::write(tree.join(".git"), "gitdir: /nowhere\n").unwrap();
        let args = json!({"command":"p=.g''it\necho x 2>/dev/null >> $p || echo refused\nrm -f $p 2>/dev/null || echo kept\nmv $p moved 2>/dev/null || echo unmoved\ncat $p"});
        let r = run(&Folder::open(&tree).unwrap(), "bash", &args, false)
            .await
            .unwrap();
        let output = r["output"].as_str().unwrap();
        for expected in ["refused", "kept", "unmoved", "gitdir: /nowhere"] {
            assert!(output.contains(expected), "{r}");
        }
        assert_eq!(
            fs::read_to_string(tree.join(".git")).unwrap(),
            "gitdir: /nowhere\n"
        );
        // Build tools link files to each other inside a project. That is not a way out of it.
        fs::hard_link(root.join("src/result"), root.join("src/result-link")).unwrap();
        // The sandbox knows its user, localhost and the linked system commands, and a
        // program that reads its input does not consume the rest of the command.
        let args = json!({"command":"whoami\nawk 'BEGIN{print 6*7}'\npython3 -c 'import socket; print(socket.gethostbyname(\"localhost\"))'\nread line\necho after-read"});
        let r = run(&folder, "bash", &args, false).await.unwrap();
        let output = r["output"].as_str().unwrap();
        for expected in ["user", "42", "127.0.0.1", "after-read"] {
            assert!(output.contains(expected), "{r}");
        }
        fs::write(
            root.join("index.html"),
            r#"<button onclick="this.textContent='Tried'">Try</button>"#,
        )
        .unwrap();
        let r = run(
            &folder,
            "chrome",
            &json!({"url":"index.html", "actions":[{"type":"click","selector":"button"}]}),
            false,
        )
        .await
        .unwrap();
        assert!(r["output"].as_str().unwrap().contains("Tried"), "{r}");
        let args = json!({"url":"index.html","screenshot":true});
        for vision in [true, false] {
            let r = run(&folder, "chrome", &args, vision).await.unwrap();
            assert_eq!(r["failed"], false, "{}", r["output"]);
            assert!(r["output"].as_str().unwrap().contains("Try"));
            assert_eq!(r.get("screenshot").is_some(), vision);
        }
        let r = Computer::default().run(Some(&folder),"computer_use", &json!({"command":"xmessage -title Fixture Hello", "actions":[{"type":"wait","ms":450}]}),true).await.unwrap();
        assert!(
            r["output"].as_str().unwrap().contains("Fixture"),
            "{}",
            r["output"]
        );
        assert!(r["screenshot"].as_str().unwrap().starts_with("iVBOR"));
        let args = json!({"command":"sleep 0.8; touch late", "timeout":200});
        assert!(run(&folder, "bash", &args, false)
            .await
            .unwrap_err()
            .contains("timed out"));
        let args = json!({"command":"touch start; sleep 0.7; touch cancelled"});
        assert!(tokio::time::timeout(
            Duration::from_millis(350),
            run(&folder, "bash", &args, false)
        )
        .await
        .is_err());
        tokio::time::sleep(Duration::from_millis(850)).await;
        assert!(root.join("start").exists());
        assert!(!root.join("late").exists() && !root.join("cancelled").exists());
        fs::hard_link(&outside, root.join("hard")).unwrap();
        assert!(run(&folder, "bash", &json!({"command":"exit 0"}), false)
            .await
            .unwrap_err()
            .contains("hard link"));
    }
}
