use super::{Folder, Reply, INVALID};
use serde_json::{json, Value};
use std::{io, os::fd::AsRawFd, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::Command,
};

const FAILURE: &str = "Could not run the Linux sandbox. Check bubblewrap, user namespaces and Python 3. No host fallback is allowed.";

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

pub(super) async fn run(folder: &Folder, name: &str, args: &Value, images: bool) -> Reply {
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
            Ok(())
        });
    }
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
            "--ro-bind-fd"
        } else {
            "--bind-fd"
        };
        cmd.args([bind, &fd.to_string(), "/project", "--chdir", "/project"]);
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
    ]);
    let mut child = cmd.spawn().map_err(|_| FAILURE)?;
    let mut stdin = child.stdin.take().ok_or(FAILURE)?;
    let stdout = child.stdout.take().ok_or(FAILURE)?;
    let stderr = child.stderr.take().ok_or(FAILURE)?;
    let limit = if name == "computer_use" {
        1_500_000
    } else {
        32_000
    };
    let timeout = args["timeout"].as_u64().unwrap_or(120_000);
    let payload = args.to_string();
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
    if err.starts_with(b"bwrap:") {
        return Err(FAILURE.into());
    }
    if err.starts_with(b"Unsafe project tree") {
        return Err("Project contains a mount, hard link, socket, special file or unreadable directory. Use a separate working copy.".into());
    }
    if status.success() && name == "computer_use" {
        let data: Value = serde_json::from_slice(&out).map_err(|_| INVALID)?;
        let mut reply =
            json!({"output":data["text"].as_str().filter(|s| s.len() <= 16_384).ok_or(INVALID)?});
        if images {
            let png = data["image"]
                .as_str()
                .filter(|s| s.starts_with("iVBORw0KGgo") && s.len() <= 1_398_104)
                .ok_or(INVALID)?;
            reply["screenshot"] = json!(png);
        }
        return Ok(reply);
    }
    let code = status.code().unwrap_or(-1);
    Ok(json!({"failed":!status.success(), "output":json!({
        "exitCode":code, "stdout":text(&out,32_000), "stderr":text(&err,8192)
    }).to_string()}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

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
        let r = run(&folder,"computer_use", &json!({"command":"xmessage -title Fixture Hello", "actions":[{"type":"wait","ms":450}]}),true).await.unwrap();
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
