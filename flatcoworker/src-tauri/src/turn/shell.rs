//! What the launchers outside Linux share, and what must stay the same as in the
//! Linux launcher (sandbox.rs and sandbox.py): the two Git reads that run
//! without asking, the limits on output, the words of each refusal and the
//! shape of the reply.

use serde_json::{json, Value};

pub(super) const UNSAFE_TREE: &str = "Project contains a mount, hard link, socket, special file or unreadable directory. Use a separate working copy.";
pub(super) const TIMED_OUT: &str =
    "Project action timed out. Check for partial changes before retrying.";
pub(super) const STDOUT_LIMIT: usize = 32_000;
pub(super) const STDERR_LIMIT: usize = 8192;
pub(super) const TIMEOUT_MS: u64 = 120_000;

pub(super) fn text(bytes: &[u8], limit: usize) -> String {
    let mut result = String::from_utf8_lossy(&bytes[..bytes.len().min(limit)]).into_owned();
    if bytes.len() > limit {
        result.push_str("\n[Output truncated]");
    }
    result
}

/// What the model gets for a command that ran, whatever its exit code.
pub(super) fn reply(code: i32, out: &[u8], err: &[u8]) -> Value {
    json!({"failed": code != 0, "output": json!({
        "exitCode": code, "stdout": text(out, STDOUT_LIMIT), "stderr": text(err, STDERR_LIMIT)
    }).to_string()})
}

/// The reply for a working directory that is missing or leads out of the project.
pub(super) fn bad_workdir() -> Value {
    reply(1, b"", b"Invalid project workdir\n")
}

// What the file tools refuse to read. The automatic diff must not print it either.
const PRIVATE: [&str; 10] = [
    "**/.env",
    "**/.env.*",
    "**/.npmrc",
    "**/.netrc",
    "**/*.pem",
    "**/*.key",
    "**/*.p12",
    "**/*.pfx",
    "**/id_rsa*",
    "**/id_ed25519*",
];
const NAMED: [&str; 2] = ["**/*credential*", "**/*secret*"];

/// The arguments of `git status` and `git diff` when they run without asking.
/// An automatic read must not run hooks, a file system monitor, an external
/// diff command or a text conversion driver that the repository names.
pub(super) fn git_read(command: &str, nowhere: &str) -> Option<Vec<String>> {
    let mut git: Vec<String> = [
        "--no-pager",
        "-c",
        "core.fsmonitor=false",
        "-c",
        &format!("core.hooksPath={nowhere}"),
        "-c",
        "submodule.recurse=false",
    ]
    .map(String::from)
    .to_vec();
    match command {
        "git status" => git.extend(["status", "--ignore-submodules=all"].map(String::from)),
        "git diff" => {
            git.extend(
                [
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--ignore-submodules=all",
                    "--",
                    ":(top)",
                ]
                .map(String::from),
            );
            git.extend(PRIVATE.map(|pattern| format!(":(top,exclude,glob){pattern}")));
            git.extend(NAMED.map(|pattern| format!(":(top,exclude,icase,glob){pattern}")));
        }
        _ => return None,
    }
    Some(git)
}

/// Nor may an automatic read fetch missing objects through a command that the
/// repository names. With the two that every command gets.
pub(super) const GIT_READ_ENVIRONMENT: [(&str, &str); 2] =
    [("GIT_NO_LAZY_FETCH", "1"), ("GIT_ALLOW_PROTOCOL", "")];
pub(super) const GIT_ENVIRONMENT: [(&str, &str); 2] =
    [("GIT_TERMINAL_PROMPT", "0"), ("GIT_OPTIONAL_LOCKS", "0")];

#[cfg(test)]
mod tests {
    use super::*;

    // The Linux launcher builds the same reads in sandbox.py. A change on one
    // side only would give two systems two different automatic commands.
    #[test]
    fn git_reads_match_the_linux_launcher() {
        let linux = include_str!("sandbox.py");
        for command in ["git status", "git diff"] {
            for argument in git_read(command, "/dev/null").unwrap() {
                let argument = argument
                    .strip_prefix(":(top,exclude,glob)")
                    .or_else(|| argument.strip_prefix(":(top,exclude,icase,glob)"))
                    .unwrap_or(&argument);
                assert!(linux.contains(&format!("'{argument}'")), "{argument}");
            }
        }
        for form in [
            ":(top,exclude,glob){pattern}",
            ":(top,exclude,icase,glob){pattern}",
        ] {
            assert!(linux.contains(form), "{form}");
        }
        // Nothing more on the Linux side either: the same number of patterns and settings.
        assert_eq!(linux.matches("'**/").count(), PRIVATE.len() + NAMED.len());
        assert_eq!(linux.matches("'-c'").count(), 3);
        for (name, value) in GIT_READ_ENVIRONMENT {
            assert!(
                linux.contains(&format!("os.environ['{name}'] = '{value}'")),
                "{name}"
            );
        }
        let launcher = include_str!("sandbox.rs");
        for (name, value) in GIT_ENVIRONMENT {
            assert!(
                launcher.contains(&format!("\"{name}\",\n        \"{value}\"")),
                "{name}"
            );
        }
        assert!(launcher.contains(UNSAFE_TREE) && launcher.contains(TIMED_OUT));
        assert!(linux.contains("sys.exit('Invalid project workdir')"));
        assert_eq!(git_read("git status; pwd", "/dev/null"), None);
    }

    #[test]
    fn replies_have_the_shape_of_the_linux_launcher() {
        let value = reply(7, &vec![b'a'; STDOUT_LIMIT + 5], b"oops");
        assert_eq!(value["failed"], true);
        let output: Value = serde_json::from_str(value["output"].as_str().unwrap()).unwrap();
        assert_eq!(output["exitCode"], 7);
        assert_eq!(output["stderr"], "oops");
        assert!(output["stdout"]
            .as_str()
            .unwrap()
            .ends_with("a\n[Output truncated]"));
        assert_eq!(reply(0, b"", b"")["failed"], false);
    }
}
