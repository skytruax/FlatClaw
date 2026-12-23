//! The check of a project tree before a command runs in it on macOS. The same
//! refusals as check_project in sandbox.py, which runs inside the Linux sandbox.
//!
//! Rules on paths confine a command there. A file in the project that has a
//! second name outside it would be written under its name inside, and a mount
//! inside the project brings in files from another place.

use super::shell::UNSAFE_TREE;
use std::collections::HashMap;
use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::path::Path;

pub(super) fn check(root: &Path) -> Result<(), String> {
    let device = fs::symlink_metadata(root).map_err(|_| UNSAFE_TREE)?.dev();
    // Installers and build tools link files to each other inside a project
    // (esbuild in node_modules, Cargo in target). Only a link whose other name
    // lies outside connects the project to anything, so count the names found
    // here against each file's link count.
    let mut outside: HashMap<(u64, u64), u64> = HashMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(folder) = stack.pop() {
        let entries = match fs::read_dir(&folder) {
            Ok(entries) => entries,
            // Removed by another process during the walk.
            Err(error) if error.kind() == ErrorKind::NotFound => continue,
            Err(_) => return Err(UNSAFE_TREE.into()),
        };
        for entry in entries {
            let entry = entry.map_err(|_| UNSAFE_TREE)?;
            // Of the entry itself, never of what a link names.
            let data = match fs::symlink_metadata(entry.path()) {
                Ok(data) => data,
                Err(error) if error.kind() == ErrorKind::NotFound => continue,
                Err(_) => return Err(UNSAFE_TREE.into()),
            };
            let kind = data.file_type();
            if kind.is_dir() {
                if data.dev() != device {
                    return Err(UNSAFE_TREE.into());
                }
                stack.push(entry.path());
            } else if kind.is_file() {
                if data.nlink() > 1 {
                    let left = outside
                        .entry((data.dev(), data.ino()))
                        .or_insert(data.nlink());
                    *left = left.saturating_sub(1);
                }
            } else if kind.is_socket()
                || kind.is_fifo()
                || kind.is_block_device()
                || kind.is_char_device()
            {
                return Err(UNSAFE_TREE.into());
            }
        }
    }
    if outside.values().any(|left| *left != 0) {
        return Err(UNSAFE_TREE.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn only_links_and_files_that_reach_outside_are_refused() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("project");
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::write(root.join("a.txt"), "a").unwrap();
        fs::write(temp.path().join("outside"), "private").unwrap();
        // A link to another place is not followed, and a dangling one is no problem.
        symlink(temp.path().join("outside"), root.join("link")).unwrap();
        symlink("missing", root.join("dangling")).unwrap();
        symlink(temp.path(), root.join("up")).unwrap();
        assert_eq!(check(&root), Ok(()));
        // Two names for one file, both inside.
        fs::hard_link(root.join("a.txt"), root.join("node_modules/pkg/a.txt")).unwrap();
        assert_eq!(check(&root), Ok(()));
        // The other name is outside.
        fs::hard_link(temp.path().join("outside"), root.join("b.txt")).unwrap();
        assert_eq!(check(&root), Err(UNSAFE_TREE.into()));
        fs::remove_file(root.join("b.txt")).unwrap();
        assert_eq!(check(&root), Ok(()));
        // A pipe in the project leads to whoever reads it.
        let pipe = std::ffi::CString::new(root.join("pipe").to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(pipe.as_ptr(), 0o600) }, 0);
        assert_eq!(check(&root), Err(UNSAFE_TREE.into()));
        fs::remove_file(root.join("pipe")).unwrap();
        // A folder that cannot be listed could hide any of these.
        use std::os::unix::fs::PermissionsExt;
        let closed = root.join("closed");
        fs::create_dir(&closed).unwrap();
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o000)).unwrap();
        let refused = check(&root);
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o700)).unwrap();
        // The owner of the files cannot be locked out when the tests run as root.
        if unsafe { libc::geteuid() } != 0 {
            assert_eq!(refused, Err(UNSAFE_TREE.into()));
        }
    }
}
