use crate::folder::{allowed, Folder};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::thread;
use std::time::{Duration, Instant};

const MIB: usize = 1024 * 1024;
const MAX_PATHS: usize = 5000;

#[derive(Debug, Clone, Copy)]
struct Error(&'static str);
type Checked<T> = Result<T, Error>;
const UNSAFE: Error = Error("Cannot safely review this repository or file. Choose a local Git folder and a regular text file.");
const LIMIT: Error = Error("Too much to compare at once. Choose a smaller project or file.");
const NO_REPO: Error = Error("Open the top-level folder of a Git repository to see changes.");
const NO_GIT: Error = Error("Install Git to review local changes.");

impl From<io::Error> for Error {
    fn from(_: io::Error) -> Self {
        UNSAFE
    }
}

fn check_time(until: Instant) -> Checked<()> {
    if Instant::now() >= until {
        Err(LIMIT)
    } else {
        Ok(())
    }
}

fn optional<T>(result: io::Result<T>) -> Checked<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(UNSAFE),
    }
}

// Folder owns the selection and all visible document reads. Git's hidden metadata
// needs separate, component-at-a-time, no-follow access on the same volume.
#[derive(PartialEq)]
struct Info {
    id: (u64, u64),
    directory: bool,
    len: u64,
    stamp: (i64, i64, i64, i64),
}

struct Node {
    file: File,
    path: PathBuf,
    info: Info,
    #[cfg(windows)]
    _parent: Option<Rc<Node>>,
}

impl Node {
    fn root(path: &Path) -> Checked<Rc<Self>> {
        let file = native::root(path)?;
        let info = native::info(&file)?;
        if !info.directory || fs::canonicalize(path)?.as_os_str() != path.as_os_str() {
            return Err(UNSAFE);
        }
        Ok(Rc::new(Self {
            file,
            path: path.to_owned(),
            info,
            #[cfg(windows)]
            _parent: None,
        }))
    }

    fn child(self: &Rc<Self>, name: &str) -> Checked<Option<Rc<Self>>> {
        if !self.info.directory
            || matches!(name, "" | "." | "..")
            || name.contains(['/', '\\', ':', '\0'])
        {
            return Err(UNSAFE);
        }
        let Some(stat) = optional(native::stat(self, name))? else {
            return Ok(None);
        };
        if stat.id.0 != self.info.id.0 {
            return Err(UNSAFE);
        }
        let file = native::open(self, name, stat.directory)?;
        let info = native::info(&file)?;
        if info != stat {
            return Err(UNSAFE);
        }
        let path = self.path.join(name);
        #[cfg(any(windows, target_os = "macos"))]
        if fs::canonicalize(&path)?.as_os_str() != path.as_os_str() {
            return Err(UNSAFE);
        }
        Ok(Some(Rc::new(Self {
            file,
            path,
            info,
            #[cfg(windows)]
            _parent: Some(self.clone()),
        })))
    }

    fn get(self: &Rc<Self>, path: &str) -> Checked<Option<Rc<Self>>> {
        let mut node = self.clone();
        for name in path.split('/') {
            let Some(child) = node.child(name)? else {
                return Ok(None);
            };
            node = child;
        }
        Ok(Some(node))
    }

    // Keep a requested document pinned across the historical blob read. Check
    // nested repository boundaries again even when a parent didn't exist before.
    fn document(self: &Rc<Self>, path: &str) -> Checked<Option<Rc<Self>>> {
        let mut node = self.clone();
        for name in path.split('/') {
            let Some(child) = node.child(name)? else {
                return Ok(None);
            };
            if child.info.directory && native::exists(&child, ".git")? {
                return Err(UNSAFE);
            }
            node = child;
        }
        if node.info.directory {
            return Err(UNSAFE);
        }
        Ok(Some(node))
    }

    fn copy(&self, out: &mut impl Write, limit: usize) -> Checked<usize> {
        if self.info.directory {
            return Err(UNSAFE);
        }
        if self.info.len > limit as u64 {
            return Err(LIMIT);
        }
        let n = io::copy(&mut (&self.file).take(self.info.len + 1), out)?;
        if n != self.info.len || native::info(&self.file)? != self.info {
            return Err(UNSAFE);
        }
        Ok(n as usize)
    }

    fn text(&self) -> Checked<String> {
        let mut bytes = Vec::new();
        self.copy(&mut bytes, 128 * 1024)?;
        String::from_utf8(bytes).map_err(|_| UNSAFE)
    }
}

fn selected(folder: &Folder) -> Checked<(Rc<Node>, Rc<Node>, Value)> {
    let root = Node::root(folder.root())?;
    let top = folder.list("").map_err(|_| UNSAFE)?; // Verifies Folder's pinned identity.
    if Node::root(folder.root())?.info.id != root.info.id {
        return Err(UNSAFE);
    }
    let git = root.child(".git")?.ok_or(NO_REPO)?;
    if !git.info.directory {
        return Err(UNSAFE);
    }
    Ok((root, git, top))
}

pub fn available(folder: &Folder) -> bool {
    selected(folder).is_ok() && git_program().is_ok()
}

#[cfg(unix)]
mod native {
    use super::*;
    use std::ffi::CString;
    use std::mem::MaybeUninit;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::fs::OpenOptionsExt;

    const FLAGS: i32 = libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC | libc::O_NOCTTY;

    pub(super) fn root(path: &Path) -> Checked<File> {
        let file = File::options()
            .read(true)
            .custom_flags(FLAGS | libc::O_DIRECTORY)
            .open(path)?;
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        let fs = unsafe {
            // SAFETY: fstatfs writes the structure on success and borrows the open fd.
            let mut fs = MaybeUninit::uninit();
            if libc::fstatfs(file.as_raw_fd(), fs.as_mut_ptr()) != 0 {
                return Err(UNSAFE);
            }
            fs.assume_init()
        };
        #[cfg(target_os = "linux")]
        // ext, XFS, Btrfs, tmpfs, overlay, F2FS, ZFS. No network, FUSE or pseudo filesystems.
        let local = matches!(
            fs.f_type as u32,
            0xef53 | 0x58465342 | 0x9123683e | 0x01021994 | 0x794c7630 | 0xf2f52010 | 0x2fc12fc1
        );
        #[cfg(target_os = "macos")]
        let local = fs.f_flags & libc::MNT_LOCAL as u32 != 0 && {
            let name = fs.f_fstypename.map(|b| b as u8);
            name.starts_with(b"apfs\0")
                || name.starts_with(b"hfs\0")
                || name.starts_with(b"tmpfs\0")
        };
        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
        let local = false;
        if !local {
            return Err(UNSAFE);
        }
        Ok(file)
    }

    #[allow(clippy::unnecessary_cast)] // libc field widths differ on macOS and Linux.
    fn inspect(s: libc::stat) -> io::Result<Info> {
        let directory = match s.st_mode & libc::S_IFMT {
            libc::S_IFDIR => true,
            libc::S_IFREG if s.st_nlink == 1 => false,
            _ => return Err(io::ErrorKind::InvalidData.into()),
        };
        Ok(Info {
            id: (s.st_dev as u64, s.st_ino as u64),
            directory,
            len: s.st_size as u64,
            stamp: (
                s.st_mtime as i64,
                s.st_mtime_nsec as i64,
                s.st_ctime as i64,
                s.st_ctime_nsec as i64,
            ),
        })
    }

    pub(super) fn info(file: &File) -> io::Result<Info> {
        let mut s = MaybeUninit::uninit();
        // SAFETY: read the output only after fstat succeeds on the borrowed fd.
        unsafe {
            if libc::fstat(file.as_raw_fd(), s.as_mut_ptr()) != 0 {
                return Err(io::Error::last_os_error());
            }
            inspect(s.assume_init())
        }
    }

    fn lookup(dir: &Node, name: &str) -> io::Result<libc::stat> {
        let name = CString::new(name)?;
        let mut s = MaybeUninit::uninit();
        // SAFETY: the directory and C string outlive fstatat; only use initialized output.
        unsafe {
            if libc::fstatat(
                dir.file.as_raw_fd(),
                name.as_ptr(),
                s.as_mut_ptr(),
                libc::AT_SYMLINK_NOFOLLOW,
            ) != 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(s.assume_init())
        }
    }

    pub(super) fn exists(dir: &Node, name: &str) -> Checked<bool> {
        Ok(optional(lookup(dir, name))?.is_some())
    }

    pub(super) fn stat(dir: &Node, name: &str) -> io::Result<Info> {
        inspect(lookup(dir, name)?)
    }

    pub(super) fn open(dir: &Node, name: &str, directory: bool) -> io::Result<File> {
        let name = CString::new(name)?;
        let flags = FLAGS | libc::O_RDONLY | if directory { libc::O_DIRECTORY } else { 0 };
        // SAFETY: openat borrows a live directory and component; take only the new fd.
        unsafe {
            let fd = libc::openat(dir.file.as_raw_fd(), name.as_ptr(), flags);
            if fd < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(File::from_raw_fd(fd))
        }
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::{AsRawHandle, RawHandle};
    use std::path::{Component, Prefix};

    #[repr(C)]
    #[derive(Default)]
    struct ByHandleFileInformation {
        attributes: u32,
        created: [u32; 2],
        accessed: [u32; 2],
        written: [u32; 2],
        volume: u32,
        size_high: u32,
        size_low: u32,
        links: u32,
        index_high: u32,
        index_low: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(file: RawHandle, info: *mut ByHandleFileInformation) -> i32;
        fn GetDriveTypeW(root: *const u16) -> u32;
        fn GetVolumeInformationByHandleW(
            file: RawHandle,
            name: *mut u16,
            size: u32,
            serial: *mut u32,
            max_component: *mut u32,
            flags: *mut u32,
            fs: *mut u16,
            fs_size: u32,
        ) -> i32;
    }

    pub(super) fn info(file: &File) -> io::Result<Info> {
        let mut s = ByHandleFileInformation::default();
        // SAFETY: the handle is borrowed and the output matches BY_HANDLE_FILE_INFORMATION.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut s) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let directory = s.attributes & 0x10 != 0;
        // Reparse points (including junctions), devices, system and offline files.
        if s.attributes & (0x400 | 0x40 | 0x04 | 0x1000) != 0 || (!directory && s.links != 1) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(Info {
            id: (
                s.volume as u64,
                (s.index_high as u64) << 32 | s.index_low as u64,
            ),
            directory,
            len: (s.size_high as u64) << 32 | s.size_low as u64,
            stamp: (
                s.written[0] as i64,
                s.written[1] as i64,
                s.created[0] as i64,
                s.attributes as i64,
            ),
        })
    }

    fn handle(path: &Path, read: bool) -> io::Result<File> {
        let mut opts = File::options();
        // OPEN_REPARSE_POINT | BACKUP_SEMANTICS; deny renames while ancestors are pinned.
        opts.custom_flags(0x0020_0000 | 0x0200_0000)
            .share_mode(1 | 2);
        if read {
            opts.read(true);
        } else {
            opts.access_mode(0x80);
        }
        opts.open(path)
    }

    pub(super) fn root(path: &Path) -> Checked<File> {
        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return Err(UNSAFE);
        };
        let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else {
            return Err(UNSAFE);
        };
        let drive = [letter as u16, b':' as u16, b'\\' as u16, 0];
        // SAFETY: drive is a terminated local drive root. Reject mapped remote drives too.
        if !matches!(unsafe { GetDriveTypeW(drive.as_ptr()) }, 3 | 6) {
            return Err(UNSAFE);
        }
        let file = handle(path, true)?;
        let mut fs = [0u16; 32];
        let null = std::ptr::null_mut();
        // SAFETY: the only requested output is the bounded file system name.
        if unsafe {
            GetVolumeInformationByHandleW(
                file.as_raw_handle(),
                std::ptr::null_mut(),
                0,
                null,
                null,
                null,
                fs.as_mut_ptr(),
                fs.len() as u32,
            )
        } == 0
        {
            return Err(UNSAFE);
        }
        let end = fs.iter().position(|&c| c == 0).ok_or(UNSAFE)?;
        if !matches!(
            String::from_utf16_lossy(&fs[..end]).as_str(),
            "NTFS" | "ReFS"
        ) {
            return Err(UNSAFE);
        }
        Ok(file)
    }

    pub(super) fn exists(dir: &Node, name: &str) -> Checked<bool> {
        Ok(optional(fs::symlink_metadata(dir.path.join(name)))?.is_some())
    }

    pub(super) fn stat(dir: &Node, name: &str) -> io::Result<Info> {
        info(&handle(&dir.path.join(name), false)?)
    }

    pub(super) fn open(dir: &Node, name: &str, _: bool) -> io::Result<File> {
        handle(&dir.path.join(name), true)
    }
}

fn oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn branch(head: &str) -> Checked<&str> {
    if oid(head) {
        return Ok("HEAD");
    }
    let name = head.strip_prefix("ref: refs/heads/").ok_or(UNSAFE)?;
    if !allowed(name)
        || name.encode_utf16().count() > 255
        || name.contains("..")
        || name.contains("@{")
        || name.contains([' ', '~', '^', '['])
        || name.split('/').any(|s| s.ends_with(".lock"))
    {
        return Err(UNSAFE);
    }
    Ok(name)
}

// Never forward repository config. Only use fixed, validated settings.
#[derive(Default)]
struct Settings {
    sha256: bool,
    ignore_case: bool,
    autocrlf: bool,
}

fn settings(text: &str) -> Checked<Settings> {
    let text = text.to_ascii_lowercase();
    if text
        .split('[')
        .skip(1)
        .any(|s| s.trim_start().starts_with("include"))
        || [
            "partialclone",
            "promisor",
            "refstorage",
            "worktreeconfig",
            "\\\n",
            "\\\r\n",
            "\0",
        ]
        .iter()
        .any(|s| text.contains(*s))
    {
        return Err(UNSAFE);
    }
    let mut settings = Settings::default();
    let mut section = "";
    for line in text.trim_start_matches('\u{feff}').lines() {
        let line = line.trim();
        if let Some(header) = line.strip_prefix('[') {
            section = header.split_once(']').ok_or(UNSAFE)?.0.trim();
            continue;
        }
        let (key, value) = line.split_once('=').unwrap_or((line, "true"));
        let value = value
            .split(['#', ';'])
            .next()
            .unwrap_or_default()
            .trim()
            .trim_matches('"');
        match (section, key.trim()) {
            ("extensions", "objectformat") => {
                settings.sha256 = match value {
                    "sha256" => true,
                    "sha1" => false,
                    _ => return Err(UNSAFE),
                }
            }
            ("core", "ignorecase") => {
                settings.ignore_case = match value {
                    "true" | "yes" | "on" | "1" => true,
                    "false" | "no" | "off" | "0" | "" => false,
                    _ => return Err(UNSAFE),
                }
            }
            ("core", "autocrlf") => {
                settings.autocrlf = matches!(value, "true" | "yes" | "on" | "1" | "input");
            }
            _ => {}
        }
    }
    Ok(settings)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn each_name(dir: &Node, mut visit: impl FnMut(&str) -> Checked<()>) -> Checked<()> {
    use std::ffi::CStr;
    use std::os::fd::AsRawFd;

    let file = dir.file.try_clone()?;
    // SAFETY: fdopendir takes ownership of the duplicate only on success.
    let stream = unsafe { libc::fdopendir(file.as_raw_fd()) };
    if stream.is_null() {
        return Err(UNSAFE);
    }
    std::mem::forget(file);
    let result = (|| loop {
        // SAFETY: this thread owns the stream. readdir's NUL-terminated name
        // remains valid until the next call on this stream. Distinguish EOF from error.
        let name = unsafe {
            #[cfg(target_os = "linux")]
            let errno = libc::__errno_location();
            #[cfg(target_os = "macos")]
            let errno = libc::__error();
            *errno = 0;
            let entry = libc::readdir(stream);
            if entry.is_null() {
                return if *errno == 0 { Ok(()) } else { Err(UNSAFE) };
            }
            CStr::from_ptr((*entry).d_name.as_ptr())
                .to_str()
                .map_err(|_| UNSAFE)?
        };
        if !matches!(name, "." | "..") {
            visit(name)?;
        }
    })();
    // SAFETY: the stream and its duplicate fd are closed exactly once.
    if unsafe { libc::closedir(stream) } != 0 {
        return Err(UNSAFE);
    }
    result
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn each_name(dir: &Node, mut visit: impl FnMut(&str) -> Checked<()>) -> Checked<()> {
    // Windows keeps the directory and all its parents open without FILE_SHARE_DELETE.
    for entry in fs::read_dir(&dir.path)? {
        visit(entry?.file_name().to_str().ok_or(UNSAFE)?)?;
    }
    Ok(())
}

fn audit(
    dir: &Rc<Node>,
    parent: &str,
    count: &mut usize,
    packs: &mut Vec<String>,
    until: Instant,
) -> Checked<()> {
    each_name(dir, |name| {
        check_time(until)?;
        *count += 1;
        if *count > 20000 {
            return Err(LIMIT);
        }
        if name.contains([':', '\\', '/']) {
            return Err(UNSAFE);
        }
        let path = if parent.is_empty() {
            name.to_owned()
        } else {
            format!("{parent}/{name}")
        };
        let lower = path.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "commondir"
                | "config.worktree"
                | "objects/info/alternates"
                | "objects/info/http-alternates"
        ) || lower.starts_with("sharedindex.")
            || lower.ends_with(".promisor")
        {
            return Err(UNSAFE);
        }
        let stat = native::stat(dir, name)?;
        if stat.id.0 != dir.info.id.0 {
            return Err(UNSAFE);
        }
        if parent.is_empty()
            && !matches!(
                lower.as_str(),
                "head"
                    | "config"
                    | "objects"
                    | "refs"
                    | "info"
                    | "index"
                    | "packed-refs"
                    | "shallow"
            )
        {
            return Ok(());
        }
        if stat.directory {
            if path.split('/').count() > 32 {
                return Err(LIMIT);
            }
            audit(&dir.child(name)?.ok_or(UNSAFE)?, &path, count, packs, until)?;
        } else if parent == "objects/pack" {
            if let Some((id, "pack" | "idx")) =
                name.strip_prefix("pack-").and_then(|s| s.split_once('.'))
            {
                if oid(id) {
                    packs.push(path);
                }
            }
        }
        Ok(())
    })
}

#[cfg(unix)]
fn git_program() -> io::Result<PathBuf> {
    let path = PathBuf::from("/usr/bin/git");
    if !path.metadata()?.is_file() {
        return Err(io::ErrorKind::NotFound.into());
    }
    Ok(path)
}
#[cfg(windows)]
use crate::windows_paths::git as git_program;

enum Query {
    Head,
    Objects,
    Ignore,
}

// Git reopens files by name. A preflight scan alone cannot stop a swapped config,
// alternate or .gitignore redirecting those reads. Use a private, disposable view
// containing only checked inputs, never the real worktree, hooks or attributes.
struct Git {
    source: Rc<Node>,
    view: tempfile::TempDir,
    packs: Vec<String>,
    remaining: usize,
    until: Instant,
    hex_len: usize,
    autocrlf: bool,
}

impl Git {
    fn new(root: &Node, source: Rc<Node>, until: Instant) -> Checked<(Self, String)> {
        let mut packs = Vec::new();
        audit(&source, "", &mut 0, &mut packs, until)?;
        for name in ["objects", "refs"] {
            if !source.child(name)?.ok_or(UNSAFE)?.info.directory {
                return Err(UNSAFE);
            }
        }
        let head = source.child("HEAD")?.ok_or(UNSAFE)?.text()?;
        let head = head.trim_end();
        let name = branch(head)?.to_owned();
        let config = source
            .child("config")?
            .map(|node| node.text())
            .transpose()?
            .unwrap_or_default();
        let Settings {
            sha256,
            ignore_case,
            autocrlf,
        } = settings(&config)?;
        let hex_len = if sha256 { 64 } else { 40 };
        if oid(head) && head.len() != hex_len {
            return Err(UNSAFE);
        }

        let temp = fs::canonicalize(std::env::temp_dir())?;
        if temp.starts_with(&root.path) {
            return Err(UNSAFE);
        }
        let _local = Node::root(&temp)?;
        let view = {
            #[cfg(unix)]
            use std::os::unix::fs::PermissionsExt;
            let mut builder = tempfile::Builder::new();
            #[cfg(unix)]
            builder.permissions(fs::Permissions::from_mode(0o700));
            builder.prefix("flatcoworker-review-").tempdir_in(&temp)?
        };
        let meta = view.path().join(".git");
        for dir in ["objects/pack", "refs/heads", "info"] {
            fs::create_dir_all(meta.join(dir))?;
        }
        let mut safe = format!("[core]\nignoreCase = {ignore_case}\n");
        if sha256 {
            safe.push_str("repositoryFormatVersion = 1\n[extensions]\nobjectFormat = sha256\n");
        }
        fs::write(meta.join("config"), safe)?;
        fs::write(meta.join("HEAD"), format!("{head}\n"))?;
        let mut git = Self {
            source,
            view,
            packs,
            remaining: 128 * MIB,
            until,
            hex_len,
            autocrlf,
        };
        if let Some(reference) = head.strip_prefix("ref: ") {
            if let Some(node) = git.source.get(reference)? {
                let id = node.text()?;
                let id = id.trim_end();
                if !oid(id) || id.len() != hex_len {
                    return Err(UNSAFE);
                }
                let dest = meta.join(reference);
                fs::create_dir_all(dest.parent().ok_or(UNSAFE)?)?;
                fs::write(dest, format!("{id}\n"))?;
            } else {
                git.copy_input("packed-refs", 8 * MIB)?;
            }
        }
        git.copy_input("index", 32 * MIB)?;
        git.copy_input("info/exclude", MIB)?;
        Ok((git, name))
    }

    fn copy_input(&mut self, path: &str, limit: usize) -> Checked<bool> {
        check_time(self.until)?;
        let Some(node) = self.source.get(path)? else {
            return Ok(false);
        };
        let target = self.view.path().join(".git").join(path);
        fs::create_dir_all(target.parent().ok_or(UNSAFE)?)?;
        let mut file = File::options().write(true).create_new(true).open(target)?;
        self.remaining -= node.copy(&mut file, limit.min(self.remaining))?;
        Ok(true)
    }

    fn run(&self, query: Query, input: &[u8]) -> Checked<Vec<u8>> {
        check_time(self.until)?;
        if input.len() > MIB {
            return Err(LIMIT);
        }
        // Pre-fill bounded stdin so a child that stops reading cannot deadlock a writer.
        let mut stdin = tempfile::tempfile_in(self.view.path())?;
        stdin.write_all(input)?;
        stdin.rewind()?;
        let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
        let mut cmd = Command::new(git_program().map_err(|_| NO_GIT)?);
        cmd.current_dir(self.view.path())
            .env_clear()
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", null)
            .env("GIT_ATTR_NOSYSTEM", "1")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_ALLOW_PROTOCOL", "")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_NO_REPLACE_OBJECTS", "1")
            .env("GIT_LITERAL_PATHSPECS", "1")
            .env("GIT_ALLOC_LIMIT", "67108864")
            .args(["--no-pager", "--git-dir=.git", "--work-tree=."])
            .args([
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.untrackedCache=false",
                "-c",
                "core.sparseCheckout=false",
                "-c",
                "core.commitGraph=false",
                "-c",
                "core.multiPackIndex=false",
                "-c",
                "submodule.recurse=false",
            ]);
        for key in ["core.hooksPath", "core.excludesFile", "core.attributesFile"] {
            cmd.arg("-c").arg(format!("{key}={null}"));
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000)
                .env("SystemRoot", crate::windows_paths::system_root()?);
        }
        match query {
            Query::Head => cmd.args(["rev-parse", "--verify", "--quiet", "HEAD"]),
            Query::Objects => cmd.args(["cat-file", "--batch"]),
            // check-ignore rejects pathspec magic, including an explicit literal flag.
            // These are validated relative names on NUL-delimited stdin, not argv.
            Query::Ignore => {
                cmd.env_remove("GIT_LITERAL_PATHSPECS")
                    .args(["check-ignore", "-z", "--stdin"])
            }
        };
        let until = self.until.min(Instant::now() + Duration::from_secs(5));
        let mut child = cmd
            .stdin(stdin)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| {
                if e.kind() == io::ErrorKind::NotFound {
                    NO_GIT
                } else {
                    UNSAFE
                }
            })?;
        let result = (|| {
            let stdout = child.stdout.take().ok_or(UNSAFE)?;
            // Allow just the batch framing in addition to a full-size blob.
            let max = if matches!(query, Query::Objects) {
                MIB + 96
            } else {
                MIB
            };
            let reader = thread::Builder::new().spawn(move || -> Checked<Vec<u8>> {
                let mut bytes = Vec::new();
                stdout.take(max as u64 + 1).read_to_end(&mut bytes)?;
                if bytes.len() > max {
                    return Err(LIMIT);
                }
                Ok(bytes)
            })?;
            while !reader.is_finished() {
                check_time(until)?;
                thread::sleep(Duration::from_millis(2));
            }
            let bytes = reader.join().map_err(|_| UNSAFE)??;
            loop {
                check_time(until)?;
                if let Some(status) = child.try_wait()? {
                    if status.success() {
                        return Ok(bytes);
                    }
                    if status.code() == Some(1)
                        && !matches!(query, Query::Objects)
                        && bytes.is_empty()
                    {
                        return Ok(Vec::new());
                    }
                    return Err(UNSAFE);
                }
                thread::sleep(Duration::from_millis(2));
            }
        })();
        if result.is_err() {
            // Even a timed out or over-limit process must be reaped.
            let killed = child.kill();
            child.wait()?;
            if let Err(e) = killed {
                if e.kind() != io::ErrorKind::InvalidInput {
                    return Err(UNSAFE);
                }
            }
        }
        result
    }

    // Ask for full object IDs only. Batch trees one level at a time so we don't
    // copy loose document blobs (including private files) just to list paths.
    fn objects(&mut self, kind: &str, ids: &[String]) -> Checked<Vec<Vec<u8>>> {
        let mut input = Vec::new();
        for id in ids {
            if !oid(id) || id.len() != self.hex_len {
                return Err(UNSAFE);
            }
            let path = format!("objects/{}/{}", &id[..2], &id[2..]);
            if !self.view.path().join(".git").join(&path).try_exists()?
                && !self.copy_input(&path, 2 * MIB)?
            {
                // A packed object can have delta bases in the pack. Bound the
                // entire private view, including packs, index and ignore files.
                for pack in std::mem::take(&mut self.packs) {
                    if !self.copy_input(&pack, 128 * MIB)? {
                        return Err(UNSAFE);
                    }
                }
            }
            input.extend_from_slice(id.as_bytes());
            input.push(b'\n');
            if input.len() > MIB {
                return Err(LIMIT);
            }
        }
        let output = self.run(Query::Objects, &input)?;
        let mut rest = output.as_slice();
        let mut objects = Vec::with_capacity(ids.len());
        for id in ids {
            let end = rest.iter().position(|&b| b == b'\n').ok_or(UNSAFE)?;
            let header = std::str::from_utf8(&rest[..end]).map_err(|_| UNSAFE)?;
            let mut parts = header.split(' ');
            if parts.next() != Some(id.as_str()) || parts.next() != Some(kind) {
                return Err(UNSAFE);
            }
            let size = parts
                .next()
                .ok_or(UNSAFE)?
                .parse::<usize>()
                .map_err(|_| UNSAFE)?;
            if size > MIB {
                return Err(LIMIT);
            }
            rest = &rest[end + 1..];
            if parts.next().is_some() || rest.get(size) != Some(&b'\n') {
                return Err(UNSAFE);
            }
            let bytes = &rest[..size];
            if object_id(kind, bytes, self.hex_len) != *id {
                return Err(UNSAFE);
            }
            objects.push(bytes.to_vec());
            rest = &rest[size + 1..];
        }
        if !rest.is_empty() {
            return Err(UNSAFE);
        }
        Ok(objects)
    }
}

fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        s.push(DIGITS[(b >> 4) as usize] as char);
        s.push(DIGITS[(b & 15) as usize] as char);
    }
    s
}

// Only for Git's legacy object names, not for authentication.
fn sha1(data: Vec<u8>) -> [u8; 20] {
    sha1::Sha1::digest(data).into()
}

fn object_id(kind: &str, bytes: &[u8], hex_len: usize) -> String {
    let mut data = format!("{kind} {}\0", bytes.len()).into_bytes();
    data.extend_from_slice(bytes);
    if hex_len == 40 {
        hex(&sha1(data))
    } else {
        hex(&Sha256::digest(data))
    }
}

enum Entry {
    Tree,
    Blocked,
    File {
        id: Option<String>,
        size: Option<u64>,
    },
}

fn relevant(path: &str, file: Option<&str>) -> bool {
    allowed(path)
        && match file {
            None => true,
            Some(file) => {
                file == path
                    || file
                        .strip_prefix(path)
                        .is_some_and(|suffix| suffix.starts_with('/'))
            }
        }
}

fn tree(git: &mut Git, file: Option<&str>) -> Checked<BTreeMap<String, Entry>> {
    let mut entries = BTreeMap::new();
    let head = String::from_utf8(git.run(Query::Head, &[])?).map_err(|_| UNSAFE)?;
    if head.is_empty() {
        return Ok(entries);
    } // Unborn branch.
    let commit = git
        .objects("commit", &[head.trim_end().to_owned()])?
        .pop()
        .ok_or(UNSAFE)?;
    let first = commit.split(|&b| b == b'\n').next().ok_or(UNSAFE)?;
    let root = std::str::from_utf8(first)
        .map_err(|_| UNSAFE)?
        .strip_prefix("tree ")
        .ok_or(UNSAFE)?;
    let mut level = vec![(String::new(), root.to_owned())];
    let mut remaining = MIB;
    while !level.is_empty() {
        let ids: Vec<_> = level.iter().map(|(_, id)| id.clone()).collect();
        let objects = git.objects("tree", &ids)?;
        for ((parent, _), data) in std::mem::take(&mut level).into_iter().zip(objects) {
            let mut rest = data.as_slice();
            while !rest.is_empty() {
                // Raw tree records: octal mode, space, one name, NUL, binary object ID.
                let end = rest.iter().position(|&b| b == 0).ok_or(UNSAFE)?;
                let row = std::str::from_utf8(&rest[..end]).map_err(|_| UNSAFE)?;
                let (mode, name) = row.split_once(' ').ok_or(UNSAFE)?;
                if name.contains('/') || matches!(name, "" | "." | "..") {
                    return Err(UNSAFE);
                }
                rest = &rest[end + 1..];
                let id = hex(rest.get(..git.hex_len / 2).ok_or(UNSAFE)?);
                rest = &rest[git.hex_len / 2..];
                let path = if parent.is_empty() {
                    name.to_owned()
                } else {
                    format!("{parent}/{name}")
                };
                // Apply the same byte budget as a recursive NUL-delimited ls-tree listing.
                remaining = remaining
                    .checked_sub(14 + id.len() + path.len())
                    .ok_or(LIMIT)?;
                if !relevant(&path, file) {
                    continue;
                }
                let entry = match mode {
                    "40000" => {
                        level.push((path.clone(), id));
                        Entry::Tree
                    }
                    "100644" | "100755" => Entry::File {
                        id: Some(id),
                        size: None,
                    },
                    _ => Entry::Blocked, // Never follow symlinks or descend into gitlinks.
                };
                if entries.insert(path, entry).is_some() {
                    return Err(UNSAFE);
                }
            }
        }
    }
    Ok(entries)
}

// An omission from Folder::list is not proof of deletion. Require a real ENOENT
// under a scanned parent. A link, nested repository or inaccessible item blocks
// the historical content too, including when it replaces a whole directory.
fn missing(root: &Rc<Node>, scanned: &HashSet<String>, path: &str) -> Checked<bool> {
    let mut dir = root.clone();
    let mut prefix = String::new();
    for name in path.split('/') {
        if !scanned.contains(&prefix) {
            return Ok(false);
        }
        if !prefix.is_empty() {
            if native::exists(&dir, ".git")? {
                return Ok(false);
            }
            prefix.push('/');
        }
        if !native::exists(&dir, name)? {
            return Ok(true);
        }
        prefix.push_str(name);
        if !scanned.contains(&prefix) {
            return Ok(false);
        }
        dir = dir.child(name)?.ok_or(UNSAFE)?;
    }
    Ok(false)
}

fn candidates(
    folder: &Folder,
    root: &Rc<Node>,
    top: Value,
    git: &mut Git,
    file: Option<&str>,
) -> Checked<BTreeMap<String, Entry>> {
    let mut entries = tree(git, file)?;
    let mut dirs = vec![String::new()];
    let mut scanned = HashSet::new();
    let mut top = Some(top);
    let mut seen = 0;
    while !dirs.is_empty() {
        let mut items = Vec::new();
        let mut input = Vec::new();
        for parent in std::mem::take(&mut dirs) {
            check_time(git.until)?;
            let dir = if parent.is_empty() {
                root.clone()
            } else {
                root.get(&parent)?.ok_or(UNSAFE)?
            };
            if !parent.is_empty() && native::exists(&dir, ".git")? {
                continue;
            }
            let target = git.view.path().join(&parent);
            if let Some(ignore) = dir.child(".gitignore")? {
                let mut dest = File::options()
                    .write(true)
                    .create_new(true)
                    .open(target.join(".gitignore"))?;
                git.remaining -= ignore.copy(&mut dest, git.remaining.min(MIB))?;
            }
            let listing = match top.take() {
                Some(top) => top,
                None => folder.list(&parent).map_err(|_| UNSAFE)?,
            };
            scanned.insert(parent);
            for item in listing.as_array().ok_or(UNSAFE)? {
                seen += 1;
                if seen > MAX_PATHS {
                    return Err(LIMIT);
                }
                let path = item["path"].as_str().ok_or(UNSAFE)?;
                if !relevant(path, file) {
                    continue;
                }
                let directory = item["directory"].as_bool().ok_or(UNSAFE)?;
                let len = item["size"].as_u64().ok_or(UNSAFE)?;
                let entry = entries.get_mut(path);
                match entry {
                    Some(Entry::Blocked) => continue,
                    Some(Entry::File { size, .. }) => {
                        if !directory {
                            *size = Some(len);
                        }
                        continue;
                    }
                    _ => {}
                }
                if directory {
                    // Directory-only ignore patterns need the correct type, not file contents.
                    fs::create_dir(git.view.path().join(path))?;
                    if matches!(entry, Some(Entry::Tree)) {
                        dirs.push(path.to_owned());
                        continue;
                    }
                }
                input.extend_from_slice(path.as_bytes());
                input.push(0);
                if input.len() > MIB {
                    return Err(LIMIT);
                }
                items.push((path.to_owned(), directory, len));
            }
        }
        if items.is_empty() {
            continue;
        }
        let output = String::from_utf8(git.run(Query::Ignore, &input)?).map_err(|_| UNSAFE)?;
        if !output.is_empty() && !output.ends_with('\0') {
            return Err(UNSAFE);
        }
        let ignored: HashSet<_> = output.split_terminator('\0').collect();
        for (path, directory, len) in items {
            if ignored.contains(path.as_str()) {
                continue;
            }
            if directory {
                dirs.push(path);
            } else {
                entries.insert(
                    path,
                    Entry::File {
                        id: None,
                        size: Some(len),
                    },
                );
            }
        }
    }
    let mut paths = BTreeMap::new();
    for (path, entry) in entries {
        check_time(git.until)?;
        if let Entry::File { size, .. } = &entry {
            if size.is_some() || missing(root, &scanned, &path)? {
                paths.insert(path, entry);
                if paths.len() > MAX_PATHS {
                    return Err(LIMIT);
                }
            }
        }
    }
    Ok(paths)
}

// Ignore only a uniform checkout conversion. Never normalize editor or disk bytes,
// mixed endings, or a blob that already contained carriage returns.
fn checkout_text(text: &str, autocrlf: bool) -> Option<String> {
    if !autocrlf || !text.contains("\r\n") {
        return None;
    }
    let lf = text.replace("\r\n", "\n");
    if lf.contains('\r') || text.matches('\n').count() != text.matches("\r\n").count() {
        return None;
    }
    Some(lf)
}

fn unified(path: &str, before: Option<&str>, after: Option<&str>) -> Checked<String> {
    if before == after {
        return Ok(String::new());
    }
    let a: Vec<_> = before
        .unwrap_or_default()
        .split_inclusive('\n')
        .take(20001)
        .collect();
    let b: Vec<_> = after
        .unwrap_or_default()
        .split_inclusive('\n')
        .take(20001)
        .collect();
    if a.len() + b.len() > 20000 {
        return Err(LIMIT);
    }
    let start = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let (mut end_a, mut end_b) = (a.len(), b.len());
    while end_a > start && end_b > start && a[end_a - 1] == b[end_b - 1] {
        end_a -= 1;
        end_b -= 1;
    }
    // Bound the LCS table. Large replacements use the changed span instead.
    let width = end_b - start + 1;
    let cells = (end_a - start + 1) * width;
    let at = |i: usize, j: usize| (i - start) * width + (j - start);
    let mut scores = Vec::new();
    if cells <= 1_000_000 {
        scores.resize(cells, 0u16);
        for i in (start..end_a).rev() {
            for j in (start..end_b).rev() {
                scores[at(i, j)] = if a[i] == b[j] {
                    scores[at(i + 1, j + 1)] + 1
                } else {
                    scores[at(i + 1, j)].max(scores[at(i, j + 1)])
                };
            }
        }
    }
    let mut rows: Vec<_> = a[..start].iter().map(|&line| (' ', line)).collect();
    let mut hunks: Vec<std::ops::Range<usize>> = Vec::new();
    let (mut i, mut j) = (start, start);
    while i < end_a || j < end_b {
        if i < end_a && j < end_b && a[i] == b[j] {
            rows.push((' ', a[i]));
            i += 1;
            j += 1;
            continue;
        }
        let from = rows.len().saturating_sub(3);
        let to = rows.len() + 4;
        match hunks.last_mut() {
            Some(last) if last.end >= from => last.end = to,
            _ => hunks.push(from..to),
        }
        if i < end_a
            && (scores.is_empty() || j == end_b || scores[at(i + 1, j)] >= scores[at(i, j + 1)])
        {
            rows.push(('-', a[i]));
            i += 1;
        } else {
            rows.push(('+', b[j]));
            j += 1;
        }
    }
    rows.extend(a[end_a..].iter().take(3).map(|&line| (' ', line)));
    let old = if before.is_some() {
        format!("a/{path}")
    } else {
        "/dev/null".to_owned()
    };
    let new = if after.is_some() {
        format!("b/{path}")
    } else {
        "/dev/null".to_owned()
    };
    let mut diff = format!("--- {old}\n+++ {new}\n");
    let range =
        |offset: usize, count: usize| format!("{},{count}", offset + usize::from(count != 0));
    let (mut additions, mut deletions) = (0, 0);
    for hunk in hunks {
        let lines = &rows[hunk.start..hunk.end.min(rows.len())];
        let added = lines.iter().filter(|row| row.0 == '+').count();
        let removed = lines.iter().filter(|row| row.0 == '-').count();
        let left = range(hunk.start - additions, lines.len() - added);
        let right = range(hunk.start - deletions, lines.len() - removed);
        diff.push_str(&format!("@@ -{left} +{right} @@\n"));
        for &(prefix, line) in lines {
            diff.push(prefix);
            diff.push_str(line);
            if !line.ends_with('\n') {
                diff.push_str("\n\\ No newline at end of file\n");
            }
            if diff.len() > MIB {
                return Err(LIMIT);
            }
        }
        additions += added;
        deletions += removed;
    }
    Ok(diff)
}

fn compare(folder: &Folder, file: Option<&str>) -> Checked<Value> {
    if file.is_some_and(|s| !allowed(s)) {
        return Err(UNSAFE);
    }
    let until = Instant::now() + Duration::from_secs(15);
    let (root, source, top) = selected(folder)?;
    let (mut git, branch) = Git::new(&root, source, until)?;
    let paths = candidates(folder, &root, top, &mut git, file)?;
    let mut remaining = 32 * MIB;
    let mut files = Vec::new();
    let mut diff = None;
    for (path, entry) in paths {
        check_time(until)?;
        if file.is_some_and(|s| s != path) {
            continue;
        }
        let Entry::File { id, size } = entry else {
            return Err(UNSAFE);
        };
        let pinned = if file.is_some() {
            let node = root.document(&path)?;
            if node.as_ref().map(|n| n.info.len) != size {
                return Err(UNSAFE);
            }
            node
        } else {
            None
        };
        let text = if let Some(size) = size {
            if size > MIB as u64 {
                if file.is_some() {
                    return Err(LIMIT);
                }
                continue;
            }
            remaining = remaining.checked_sub(size as usize).ok_or(LIMIT)?;
            let mut snapshot = match folder.read(&path) {
                Ok(value) => value,
                Err(_) if file.is_none() => continue, // Non-text or no longer safely readable.
                Err(_) => return Err(UNSAFE),
            };
            let Value::String(text) = snapshot["text"].take() else {
                return Err(UNSAFE);
            };
            if text.len() as u64 != size {
                return Err(UNSAFE);
            }
            Some(text)
        } else {
            None
        };
        if file.is_some() {
            let before = if let Some(id) = id {
                let bytes = git.objects("blob", &[id])?.pop().ok_or(UNSAFE)?;
                if bytes.iter().any(|&b| matches!(b, 0..=8 | 14..=31)) {
                    return Err(UNSAFE);
                }
                Some(String::from_utf8(bytes).map_err(|_| UNSAFE)?)
            } else {
                None
            };
            let lf = match (&before, &text) {
                (Some(old), Some(new)) if !old.contains('\r') => checkout_text(new, git.autocrlf),
                _ => None,
            };
            diff = Some(unified(
                &path,
                before.as_deref(),
                lf.as_deref().or(text.as_deref()),
            )?);
            let current = root.document(&path)?;
            if pinned.as_ref().map(|n| &n.info) != current.as_ref().map(|n| &n.info) {
                return Err(UNSAFE);
            }
            break;
        }
        let status = match (id, text) {
            (None, Some(_)) => "A",
            (Some(_), None) => "D",
            (Some(id), Some(text)) => {
                if object_id("blob", text.as_bytes(), git.hex_len) == id
                    || checkout_text(&text, git.autocrlf)
                        .is_some_and(|lf| object_id("blob", lf.as_bytes(), git.hex_len) == id)
                {
                    continue;
                }
                "M"
            }
            (None, None) => return Err(UNSAFE),
        };
        files.push((path, status));
        if files.len() > 500 {
            return Err(LIMIT);
        }
    }
    check_time(until)?;
    let (current, meta, _) = selected(folder)?;
    if current.info.id != root.info.id || meta.info.id != git.source.info.id {
        return Err(UNSAFE);
    }
    git.view.close()?;
    if file.is_some() {
        return Ok(Value::String(diff.ok_or(UNSAFE)?));
    }
    files.sort_by_cached_key(|(path, _)| path.to_lowercase());
    let files: Vec<_> = files
        .into_iter()
        .map(|(path, status)| json!({"path": path, "status": status}))
        .collect();
    Ok(json!({"branch": branch, "files": files}))
}

pub fn review(folder: &Folder, file: Option<&str>) -> Result<Value, String> {
    compare(folder, file).map_err(|e| e.0.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(folder: &Folder, name: &str, bytes: impl AsRef<[u8]>) {
        let path = folder.root().join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    fn fixture() -> (tempfile::TempDir, Folder) {
        let temp = tempfile::tempdir().unwrap();
        let folder = Folder::open(temp.path()).unwrap();
        fs::create_dir_all(folder.root().join(".git/refs/heads")).unwrap();
        fs::create_dir(folder.root().join(".git/objects")).unwrap();
        put(&folder, ".git/HEAD", "ref: refs/heads/topic/review\n");
        (temp, folder)
    }

    // Tiny loose objects with one uncompressed DEFLATE block. No mutating Git
    // commands, host configuration or process environment changes.
    fn object(folder: &Folder, kind: &str, data: &[u8]) -> [u8; 20] {
        let mut bytes = format!("{kind} {}\0", data.len()).into_bytes();
        bytes.extend_from_slice(data);
        let len = u16::try_from(bytes.len()).unwrap();
        let mut stream = vec![0x78, 1, 1];
        stream.extend(len.to_le_bytes());
        stream.extend((!len).to_le_bytes());
        stream.extend_from_slice(&bytes);
        let (mut a, mut b) = (1u32, 0u32);
        for &byte in &bytes {
            a = (a + byte as u32) % 65521;
            b = (b + a) % 65521;
        }
        stream.extend((b << 16 | a).to_be_bytes());
        let id = sha1(bytes);
        let name = hex(&id);
        put(
            folder,
            &format!(".git/objects/{}/{}", &name[..2], &name[2..]),
            stream,
        );
        id
    }

    fn head(folder: &Folder, rows: &[(&str, [u8; 20])]) -> String {
        let mut tree = Vec::new();
        for (entry, id) in rows {
            tree.extend_from_slice(entry.as_bytes());
            tree.push(0);
            tree.extend_from_slice(id);
        }
        let tree = hex(&object(folder, "tree", &tree));
        let actor = "Fixture <fixture@example.invalid> 1 +0000";
        let commit = format!("tree {tree}\nauthor {actor}\ncommitter {actor}\n\nFixture\n");
        let id = hex(&object(folder, "commit", commit.as_bytes()));
        put(folder, ".git/refs/heads/topic/review", format!("{id}\n"));
        id
    }

    #[test]
    fn object_names_and_unified_ranges() {
        assert_eq!(
            object_id("blob", b"", 40),
            "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"
        );
        assert_eq!(
            object_id("blob", b"hello", 40),
            "b6fc4c620b67d95f953a5c1c1230aaab5db5a1b0"
        );
        assert_eq!(
            object_id("blob", b"hello", 64),
            hex(&Sha256::digest(b"blob 5\0hello"))
        );
        let middle = "1\n2\n3\n4\n5\n6\n7\n8\n";
        assert_eq!(unified("p", Some(&format!("{middle}old\n")), Some(&format!("first\n{middle}new\n"))).unwrap(),
            "--- a/p\n+++ b/p\n@@ -1,3 +1,4 @@\n+first\n 1\n 2\n 3\n@@ -6,4 +7,4 @@\n 6\n 7\n 8\n-old\n+new\n");
        assert_eq!(
            unified("p", None, Some("")).unwrap(),
            "--- /dev/null\n+++ b/p\n"
        );
        assert_eq!(
            unified("p", Some("a\r\n"), Some("a")).unwrap(),
            "--- a/p\n+++ b/p\n@@ -1,1 +1,1 @@\n-a\r\n+a\n\\ No newline at end of file\n"
        );
        assert!(unified("p", None, Some(&"x\n".repeat(20001))).is_err());
        assert!(unified("p", None, Some(&"x".repeat(MIB))).is_err());
    }

    #[test]
    fn checkout_crlf_is_only_ignored_for_an_explicit_conversion() {
        assert_eq!(checkout_text("a\r\nb", true).as_deref(), Some("a\nb"));
        assert!(checkout_text("a\r\nb\n", true).is_none());
        assert!(checkout_text("a\r\nb\r", true).is_none());
        assert!(checkout_text("a\r\nb\r\n", false).is_none());
        if git_program().is_err() {
            return;
        }
        let (_temp, folder) = fixture();
        let old = object(&folder, "blob", b"one\ntwo\n");
        head(&folder, &[("100644 note.txt", old)]);
        put(&folder, "note.txt", "one\r\ntwo\r\n");
        assert_eq!(review(&folder, None).unwrap()["files"][0]["status"], "M");
        put(&folder, ".git/config", "[core]\nautoCRLF = true\n");
        assert_eq!(review(&folder, None).unwrap()["files"], json!([]));
        assert_eq!(review(&folder, Some("note.txt")).unwrap(), "");
        put(&folder, "note.txt", "one\r\nthree\r\n");
        let diff = review(&folder, Some("note.txt")).unwrap();
        assert!(diff.as_str().unwrap().contains(" one\n-two\n+three\n"));
        assert_eq!(folder.read("note.txt").unwrap()["text"], "one\r\nthree\r\n");
    }

    #[test]
    fn compares_head_to_current_text_and_obeys_ignore_rules() {
        let (_temp, folder) = fixture();
        assert_eq!(available(&folder), git_program().is_ok());
        let old = object(&folder, "blob", b"before\n");
        let id = head(
            &folder,
            &[
                ("100644 edit.txt", old),
                ("100644 gone.txt", old),
                ("100755 same.txt", old),
            ],
        );
        put(&folder, "edit.txt", "after\n");
        put(&folder, "same.txt", "before\n");
        put(&folder, "--new $(note).txt", "hello");
        put(&folder, ".gitignore", "skip/\n");
        put(&folder, "skip/note.txt", "ignored");
        put(&folder, "docs/.gitignore", "*.tmp\n");
        put(&folder, "docs/ignored.tmp", "ignored");
        put(&folder, ".git/info/exclude", "*.bak\n");
        put(&folder, "ignore.bak", "ignored");
        put(
            &folder,
            ".gitattributes",
            "*.txt diff=custom filter=custom\n",
        );
        put(
            &folder,
            ".git/config",
            "[filter \"custom\"]\nrequired = true\n[core]\nfsmonitor = unavailable\n",
        );
        if git_program().is_err() {
            assert_eq!(review(&folder, None).unwrap_err(), NO_GIT.0);
            return;
        }
        assert_eq!(
            review(&folder, None).unwrap(),
            json!({"branch":"topic/review", "files":[
                {"path":"--new $(note).txt","status":"A"}, {"path":"edit.txt","status":"M"}, {"path":"gone.txt","status":"D"}
            ]})
        );
        assert_eq!(review(&folder, Some("same.txt")).unwrap(), "");
        assert_eq!(
            review(&folder, Some("gone.txt")).unwrap(),
            "--- a/gone.txt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-before\n"
        );
        assert_eq!(review(&folder, Some("--new $(note).txt")).unwrap(),
            "--- /dev/null\n+++ b/--new $(note).txt\n@@ -0,0 +1,1 @@\n+hello\n\\ No newline at end of file\n");
        assert!(review(&folder, Some("docs/ignored.tmp")).is_err());
        assert!(!folder.root().join(".git/index").exists());
        put(&folder, ".git/HEAD", id);
        assert_eq!(review(&folder, None).unwrap()["branch"], "HEAD");
    }

    #[test]
    fn unborn_branch_keeps_staged_additions_even_if_ignored() {
        if git_program().is_err() {
            return;
        }
        let (_temp, folder) = fixture();
        put(&folder, ".gitignore", "*.log\n");
        put(&folder, "first.log", "current\n");
        put(&folder, "ignored.log", "ignored\n");
        let mut index = b"DIRC\0\0\0\x02\0\0\0\x01".to_vec();
        let mut record = [0; 72];
        record[24..28].copy_from_slice(&0o100644u32.to_be_bytes());
        record[36..40].copy_from_slice(&7u32.to_be_bytes());
        record[40..60].copy_from_slice(&object(&folder, "blob", b"staged\n"));
        record[60..62].copy_from_slice(&9u16.to_be_bytes());
        record[62..71].copy_from_slice(b"first.log");
        index.extend(record);
        index.extend(sha1(index.clone()));
        put(&folder, ".git/index", &index);
        assert_eq!(
            review(&folder, None).unwrap(),
            json!({"branch":"topic/review", "files":[{"path":"first.log","status":"A"}]})
        );
        assert_eq!(
            review(&folder, Some("first.log")).unwrap(),
            "--- /dev/null\n+++ b/first.log\n@@ -0,0 +1,1 @@\n+current\n"
        );
        assert_eq!(fs::read(folder.root().join(".git/index")).unwrap(), index);
    }

    #[test]
    fn omitted_entries_are_not_deletions() {
        if git_program().is_err() {
            return;
        }
        let (_temp, folder) = fixture();
        let old = object(&folder, "blob", b"not for display");
        let mut nested = b"100644 note.txt\0".to_vec();
        nested.extend(old);
        let dir = object(&folder, "tree", &nested);
        head(
            &folder,
            &[
                ("100644 .env", old),
                ("100644 alias", old),
                ("100644 binary", old),
                ("100644 credentials.json", old),
                ("120000 link", old),
                ("40000 nested", dir),
                ("160000 sub", old),
            ],
        );
        put(&folder, "secrets.txt", "private");
        fs::hard_link(
            folder.root().join("secrets.txt"),
            folder.root().join("alias"),
        )
        .unwrap();
        put(&folder, "binary", b"binary\0data");
        put(&folder, "link", "now a file");
        put(&folder, "nested/.git", "gitdir: ../.git\n");
        put(&folder, "sub/note.txt", "nested");
        assert_eq!(review(&folder, None).unwrap()["files"], json!([]));
        for path in [
            "",
            "../x",
            "a//b",
            "a\\b",
            ".git/HEAD",
            ".env",
            "credentials.json",
            "alias",
            "binary",
            "link",
            "nested/note.txt",
            "sub/note.txt",
        ] {
            assert_eq!(review(&folder, Some(path)).unwrap_err(), UNSAFE.0);
        }
    }

    #[test]
    fn rejects_redirected_metadata_and_parent_discovery() {
        let (_temp, folder) = fixture();
        put(&folder, "inner/note.txt", "text");
        let inner = Folder::open(&folder.root().join("inner")).unwrap();
        assert!(!available(&inner));
        assert_eq!(review(&inner, None).unwrap_err(), NO_REPO.0);
        put(&inner, ".git", "gitdir: ../.git\n");
        assert!(!available(&inner));
        for text in [
            "[ IncludeIf \"gitdir:*\"]\npath = other",
            "[core]\nfoo = a\\\nb",
            "[remote]\npromisor = true",
        ] {
            put(&folder, ".git/config", text);
            assert_eq!(review(&folder, None).unwrap_err(), UNSAFE.0);
        }
        put(&folder, ".git/config", "");
        put(&folder, ".git/objects/info/alternates", "../other\n");
        assert_eq!(review(&folder, None).unwrap_err(), UNSAFE.0);
        #[cfg(unix)]
        {
            let (_temp, other) = fixture();
            std::os::unix::fs::symlink("../refs", other.root().join(".git/objects/00")).unwrap();
            assert_eq!(review(&other, None).unwrap_err(), UNSAFE.0);
        }
    }
}
