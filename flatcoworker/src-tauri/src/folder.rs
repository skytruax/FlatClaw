use crate::document::{is_pdf, pdf_text, PDF_LIMIT};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;
use uuid::Uuid;

const MIB: u64 = 1024 * 1024;
const MAX_RESULTS: usize = 80;

#[derive(Debug)]
enum Error {
    Invalid,
    Conflict,
    TooLarge,
    NotText,
    TooMany,
    Io(io::Error),
}

type Checked<T> = Result<T, Error>;

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

// Don't expose absolute paths or OS diagnostics to the webview.
impl From<Error> for String {
    fn from(error: Error) -> Self {
        match error {
            Error::Invalid => "Choose a regular file or folder inside this workspace. Hidden, private and linked items are unavailable.",
            Error::Conflict => "This file changed or was removed. Reopen it before saving, or choose a new name.",
            Error::TooLarge => "Choose a text file up to 1 MiB.",
            Error::NotText => "Only plain UTF-8 text can be opened or saved.",
            Error::TooMany => "Too many items in this folder. Choose a smaller folder.",
            Error::Io(e) => match e.kind() {
                io::ErrorKind::AlreadyExists => "That name already exists. Choose a different name.",
                io::ErrorKind::NotFound => "The file or folder was not found. Refresh the folder and try again.",
                _ => "Could not access this item. Check the folder and its permissions.",
            },
        }
        .to_owned()
    }
}

// Private, inaccessible, busy or disappearing entries are expected during a scan.
fn skippable(error: &Error) -> bool {
    let Error::Io(e) = error else { return true };
    if matches!(
        e.kind(),
        io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
    ) {
        return true;
    }
    #[cfg(unix)]
    let skip = matches!(
        e.raw_os_error(),
        Some(libc::EBUSY | libc::ELOOP | libc::ENOTDIR | libc::EISDIR)
    );
    #[cfg(windows)]
    let skip = matches!(e.raw_os_error(), Some(32 | 33 | 267 | 1921));
    skip
}

// Paths, queries and excerpts use the editor's UTF-16 units, not UTF-8 byte counts.
fn fits(s: &str, limit: usize) -> bool {
    s.len() <= limit * 3 && s.encode_utf16().count() <= limit
}

fn allowed_name(name: &str) -> bool {
    if name.is_empty() || !fits(name, 255) {
        return false;
    }
    // Check width and space aliases without changing the actual on-disk spelling.
    // Reject ambiguous compatibility punctuation, device digits and invisible marks.
    let mut lower = String::with_capacity(name.len());
    for c in name.chars() {
        let c = match c {
            '\u{ff01}'..='\u{ff5e}' => (c as u32 - 0xfee0) as u8 as char,
            '\u{a0}' | '\u{2000}'..='\u{200a}' | '\u{202f}' | '\u{205f}' | '\u{3000}' => ' ',
            '\u{b9}' => '1',
            '\u{b2}' => '2',
            '\u{b3}' => '3',
            '\u{17f}' => 's',
            '\u{aa}'
            | '\u{ba}'
            | '\u{2b0}'..='\u{2b8}'
            | '\u{1d2c}'..='\u{1d6a}'
            | '\u{1d9b}'..='\u{1dbf}'
            | '\u{200b}'..='\u{200f}'
            | '\u{2024}'..='\u{2026}'
            | '\u{202a}'..='\u{202e}'
            | '\u{2060}'..='\u{209f}'
            | '\u{2100}'..='\u{217f}'
            | '\u{2460}'..='\u{24ff}'
            | '\u{fb00}'..='\u{fb06}'
            | '\u{fe30}'..='\u{fe6f}'
            | '\u{feff}'
            | '\u{fffd}'
            | '\u{1d400}'..='\u{1d7ff}' => return false,
            _ => c,
        };
        if c.is_control()
            || "<>:\"/\\|?*".contains(c)
            || (c.is_ascii_digit() && lower.ends_with('~'))
        {
            return false;
        }
        lower.push(c.to_ascii_lowercase());
    }
    if lower.starts_with('.') || lower.ends_with(['.', ' ']) {
        return false;
    }
    let mut dotted = lower.split('.');
    let stem = dotted.next().unwrap_or_default().trim_end_matches(' ');
    if matches!(
        stem,
        "con" | "prn" | "aux" | "nul" | "conin$" | "conout$" | "clock$"
    ) || ((stem.starts_with("com") || stem.starts_with("lpt"))
        && stem.len() == 4
        && stem.as_bytes()[3].is_ascii_digit())
        || matches!(
            lower.as_str(),
            "auth.json" | "auth2.json" | "oauth.json" | "oauth2.json"
        )
        || dotted.any(|ext| {
            matches!(
                ext,
                "pem"
                    | "key"
                    | "p8"
                    | "p12"
                    | "pfx"
                    | "ppk"
                    | "jks"
                    | "keystore"
                    | "kdb"
                    | "kdbx"
                    | "gpg"
                    | "ovpn"
                    | "tfstate"
                    | "asar"
            )
        })
    {
        return false;
    }
    let mut previous = "";
    for word in lower.split(['.', ' ', '_', '-']) {
        if matches!(
            word,
            "env"
                | "envrc"
                | "secret"
                | "secrets"
                | "clientsecret"
                | "clientsecrets"
                | "credential"
                | "credentials"
                | "password"
                | "passwords"
                | "passwd"
                | "token"
                | "tokens"
                | "accesstoken"
                | "accesstokens"
                | "refreshtoken"
                | "refreshtokens"
                | "authtoken"
                | "authtokens"
                | "apikey"
                | "apikeys"
                | "privatekey"
                | "privatekeys"
                | "secretkey"
                | "secretkeys"
                | "serviceaccount"
                | "serviceaccounts"
                | "netrc"
                | "kubeconfig"
        ) || matches!(
            (previous, word),
            ("api" | "private", "key" | "keys")
                | ("service", "account" | "accounts")
                | ("id", "rsa" | "dsa" | "ecdsa" | "ed25519")
                | ("authorized", "keys")
                | ("known", "hosts")
        ) {
            return false;
        }
        previous = word;
    }
    true
}

/// Lexical policy only. All disk access must also check the selected directory and file IDs.
pub fn allowed(path: &str) -> bool {
    fits(path, 1024)
        && path
            .split('/')
            .enumerate()
            .all(|(i, name)| i < 32 && allowed_name(name))
}

fn generated(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "node_modules"
            | "bower_components"
            | "vendor"
            | "dist"
            | "build"
            | "out"
            | "target"
            | "coverage"
            | "venv"
            | "__pycache__"
            | "pods"
            | "bin"
            | "obj"
            | "cache"
            | "appdata"
            | "library"
    )
}

fn document(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "readme" | "license" | "makefile" | "dockerfile"
    ) {
        return true;
    }
    let Some((_, ext)) = lower.rsplit_once('.') else {
        return false;
    };
    matches!(
        ext,
        "txt"
            | "text"
            | "md"
            | "mdx"
            | "markdown"
            | "rst"
            | "adoc"
            | "tex"
            | "log"
            | "csv"
            | "tsv"
            | "json"
            | "jsonc"
            | "jsonl"
            | "json5"
            | "ndjson"
            | "yaml"
            | "yml"
            | "toml"
            | "ini"
            | "conf"
            | "cfg"
            | "xml"
            | "htm"
            | "html"
            | "css"
            | "scss"
            | "less"
            | "js"
            | "jsx"
            | "ts"
            | "tsx"
            | "cjs"
            | "cjsx"
            | "cts"
            | "ctsx"
            | "mjs"
            | "mjsx"
            | "mts"
            | "mtsx"
            | "vue"
            | "svelte"
            | "py"
            | "rb"
            | "go"
            | "rs"
            | "java"
            | "kt"
            | "swift"
            | "cs"
            | "c"
            | "h"
            | "cpp"
            | "hpp"
            | "php"
            | "lua"
            | "r"
            | "sql"
            | "sh"
            | "bash"
            | "ps1"
    )
}

fn validate(text: &str) -> Checked<()> {
    if text.len() as u64 > MIB {
        return Err(Error::TooLarge);
    }
    if text.bytes().any(|b| matches!(b, 0..=8 | 14..=31)) {
        return Err(Error::NotText);
    }
    Ok(())
}

fn version_of(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

fn snapshot(path: &str, text: &str) -> Value {
    json!({"path": path, "text": text, "version": version_of(text)})
}

type Id = (u64, u64); // volume/device and file index/inode

#[derive(Clone, Copy, PartialEq, Eq)]
struct Info {
    id: Id,
    directory: bool,
    size: u64,
    stamp: native::Stamp,
    #[cfg(unix)]
    mode: u32,
}

enum Open {
    Directory,
    Read,
    Edit,
    Create,
}

struct Directory {
    path: PathBuf,
    file: File,
    id: Id,
    #[cfg(windows)]
    parents: Vec<File>,
}

struct Entry {
    name: String,
    path: String,
    directory: bool,
}

impl Directory {
    fn inspect(&self, name: &str) -> Checked<Info> {
        let info = self.stat(name)?;
        if info.id.0 != self.id.0 {
            return Err(Error::Invalid);
        }
        #[cfg(any(windows, target_os = "macos"))]
        {
            let path = self.path.join(name);
            if fs::canonicalize(&path)?.as_os_str() != path.as_os_str() {
                return Err(Error::Invalid);
            }
        }
        Ok(info)
    }

    fn entries(&self, parent: &str) -> Checked<Vec<Entry>> {
        let mut entries = Vec::new();
        let full_depth = parent.split('/').count() >= 32;
        for (i, item) in fs::read_dir(&self.path)?.enumerate() {
            if i >= 500 {
                return Err(Error::TooMany);
            }
            let item = item?;
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            if full_depth || !allowed_name(&name) {
                continue;
            }
            let path = if parent.is_empty() {
                name.clone()
            } else {
                format!("{parent}/{name}")
            };
            let kind = match item.file_type().map_err(Error::from) {
                Ok(kind) => kind,
                Err(e) if skippable(&e) => continue,
                Err(e) => return Err(e),
            };
            if (kind.is_file() || kind.is_dir()) && fits(&path, 1024) {
                entries.push(Entry {
                    name,
                    path,
                    directory: kind.is_dir(),
                });
            }
        }
        entries.sort_by_cached_key(|e| (!e.directory, e.name.to_lowercase()));
        Ok(entries)
    }

    fn read_bytes(&self, name: &str, expected: Info, how: Open, limit: u64) -> Checked<Vec<u8>> {
        if expected.directory {
            return Err(Error::Invalid);
        }
        if expected.size > limit {
            return Err(Error::TooLarge);
        }
        let file = self.open(name, how)?;
        if native::info(&file)? != expected {
            return Err(Error::Conflict);
        }
        // The extra byte detects growth without ever reading an unbounded stream.
        let mut bytes = Vec::with_capacity(expected.size as usize + 1);
        (&file).take(expected.size + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != expected.size || native::info(&file)? != expected {
            return Err(Error::Conflict);
        }
        Ok(bytes)
    }

    fn read_text(&self, name: &str, expected: Info, editing: bool) -> Checked<String> {
        let how = if editing { Open::Edit } else { Open::Read };
        let bytes = self.read_bytes(name, expected, how, MIB)?;
        if is_pdf(name) || bytes.starts_with(b"%PDF-") {
            return Err(Error::NotText);
        }
        let text = String::from_utf8(bytes).map_err(|_| Error::NotText)?;
        validate(&text)?;
        Ok(text)
    }
}

#[derive(Clone, Debug)]
pub struct Folder {
    root: PathBuf,
    // Keep the selection alive so its ID cannot be recycled under the same name.
    anchor: Arc<File>,
}

// Only native picker selections have a directory identity. A path from an old
// conversation can label that project, but cannot identify a replacement.
#[derive(Clone, Deserialize, PartialEq, Serialize)]
pub struct Selection {
    pub root: PathBuf,
    id: Option<Id>,
    created: Option<SystemTime>,
}

impl Selection {
    pub fn legacy(root: &Path) -> Self {
        Self {
            root: root.to_owned(),
            id: None,
            created: None,
        }
    }

    pub fn reopen(&self) -> Result<Folder, String> {
        let changed = "Project folder unavailable or changed. Choose the folder again.";
        let id = self.id.ok_or(changed)?;
        let folder = Folder::from_picker(&self.root).map_err(|_| changed)?;
        if folder.root().as_os_str() != self.root.as_os_str()
            || native::info(&folder.anchor)?.id != id
            || folder.created()? != self.created
        {
            return Err(changed.into());
        }
        Ok(folder)
    }
}

impl Folder {
    // Birth time helps distinguish recycled file IDs. Unlike mtime and ctime,
    // editing the files inside a project does not change it.
    fn created(&self) -> Result<Option<SystemTime>, String> {
        match self.anchor.metadata().map_err(Error::from)?.created() {
            Ok(time) => Ok(Some(time)),
            Err(e) if e.kind() == io::ErrorKind::Unsupported => Ok(None),
            Err(e) => Err(Error::from(e).into()),
        }
    }

    pub fn selection(&self) -> Result<Selection, String> {
        self.validate()?;
        Ok(Selection {
            root: self.root.clone(),
            id: Some(native::info(&self.anchor)?.id),
            created: self.created()?,
        })
    }

    pub(super) fn from_picker(path: &Path) -> Result<Self, String> {
        if !path
            .file_name()
            .and_then(|s| s.to_str())
            .is_some_and(allowed_name)
        {
            return Err(Error::Invalid.into());
        }
        let folder = Self::open(path)?;
        // Don't let an intermediate link redirect a picker selection. macOS
        // exposes its system temporary directories through /tmp and /var.
        #[cfg(unix)]
        if folder.root() != path
            && !(cfg!(target_os = "macos")
                && (path.starts_with("/tmp") || path.starts_with("/var"))
                && folder.root().strip_prefix("/private").ok() == path.strip_prefix("/").ok())
        {
            return Err(Error::Invalid.into());
        }
        Ok(folder)
    }

    pub fn open(root: &Path) -> Result<Self, String> {
        if !root.is_absolute()
            || root.file_name().is_none()
            || root
                .components()
                .any(|c| c == std::path::Component::ParentDir)
        {
            return Err(Error::Invalid.into());
        }
        #[cfg(windows)]
        native::check_selection(root)?;
        // Remove trailing separators before opening the last component no-follow.
        let selected: PathBuf = root.components().collect();
        let anchor = native::root(&selected, false)?;
        if !native::info(&anchor)?.directory {
            return Err(Error::Invalid.into());
        }
        let root = fs::canonicalize(selected).map_err(Error::from)?;
        if root.file_name().and_then(|s| s.to_str()).is_none()
            || root.iter().any(|s| {
                matches!(
                    s.to_string_lossy().to_ascii_lowercase().as_str(),
                    ".git"
                        | ".ssh"
                        | ".aws"
                        | ".gnupg"
                        | ".kube"
                        | ".azure"
                        | ".docker"
                        | ".config"
                )
            })
        {
            return Err(Error::Invalid.into());
        }
        let folder = Self {
            root,
            anchor: Arc::new(anchor),
        };
        folder.directory("")?;
        Ok(folder)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    #[cfg(target_os = "linux")]
    pub fn execution_root(&self) -> Result<&File, String> {
        self.validate()?;
        let home = std::env::var_os("HOME").ok_or("Choose a project directory.")?;
        if Path::new(&home).starts_with(&self.root)
            || [
                "/usr", "/etc", "/var", "/dev", "/proc", "/run", "/sys", "/opt",
            ]
            .iter()
            .any(|dir| self.root.starts_with(dir))
            || self.root.parent() == Some(Path::new("/"))
        {
            return Err("Choose a project directory, not your home or a system folder.".into());
        }
        Ok(&self.anchor)
    }

    /// The same check for the launcher of macOS, which names the folder by
    /// its path. `validate` has just compared that path with the pinned folder.
    #[cfg(target_os = "macos")]
    pub fn execution_path(&self) -> Result<&Path, String> {
        self.validate()?;
        let home = std::env::var_os("HOME").ok_or("Choose a project directory.")?;
        let home = fs::canonicalize(home).map_err(|_| "Choose a project directory.")?;
        let above = self.root.parent();
        if home.starts_with(&self.root)
            || self.root.starts_with(home.join("Library"))
            || [
                "/System",
                "/Library",
                "/Applications",
                "/usr",
                "/bin",
                "/sbin",
                "/dev",
                "/opt",
                "/cores",
                "/private/etc",
                "/private/var/db",
                "/private/var/log",
                "/private/var/root",
                "/private/var/run",
            ]
            .iter()
            .any(|dir| self.root.starts_with(dir))
            || ["/", "/private", "/private/var"]
                .iter()
                .any(|dir| above == Some(Path::new(dir)))
        {
            return Err("Choose a project directory, not your home or a system folder.".into());
        }
        Ok(&self.root)
    }

    pub fn validate(&self) -> Result<(), String> {
        self.directory("")?;
        Ok(())
    }

    pub(super) fn create_project(&self, name: &str) -> Result<Self, String> {
        // Only the native picker supplies the parent. Unlike allowed(), allowed_name
        // accepts one normal component, never a relative path or a drive prefix.
        if name.trim() != name || !allowed_name(name) {
            return Err("Enter a single project name, not a path.".into());
        }
        let parent = self.directory("")?;
        let created = parent.create_directory(name).map_err(|e| match e {
            Error::Io(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                "That name already exists. Choose another name or open the existing project."
            }
            _ => "Cannot create the project here. Choose a writable folder.",
        })?;
        // Keep both handles live while checking the public name against the new
        // directory. Never remove a possibly substituted path on a failed check.
        let id = native::info(&created)?.id;
        let path = parent.path.join(name);
        let project = Self::open(&path)?;
        self.validate()?;
        if project.root().as_os_str() != path.as_os_str()
            || native::info(&project.anchor)?.id != id
            || parent.inspect(name)?.id != id
        {
            return Err("Project folder changed.".into());
        }
        Ok(project)
    }

    pub fn info(&self) -> Value {
        json!({"name": self.root.file_name().and_then(|s| s.to_str()), "git": false})
    }

    fn directory(&self, path: &str) -> Checked<Directory> {
        if !path.is_empty() && !allowed(path) {
            return Err(Error::Invalid);
        }
        let file = native::root(&self.root, true)?;
        let root = native::info(&file)?;
        if !root.directory || root.id != native::info(&self.anchor)?.id {
            return Err(Error::Invalid);
        }
        let mut dir = Directory {
            path: self.root.clone(),
            file,
            id: root.id,
            #[cfg(windows)]
            parents: Vec::new(),
        };
        for name in path.split('/').filter(|s| !s.is_empty()) {
            let child = dir.open(name, Open::Directory)?;
            let info = native::info(&child)?;
            if !info.directory || info.id.0 != root.id.0 {
                return Err(Error::Invalid);
            }
            #[cfg(windows)]
            dir.parents.push(dir.file);
            dir.file = child;
            dir.id = info.id;
            dir.path.push(name);
        }
        if fs::canonicalize(&dir.path)?.as_os_str() != dir.path.as_os_str() {
            return Err(Error::Invalid);
        }
        Ok(dir)
    }

    pub fn list(&self, dir: &str) -> Result<Value, String> {
        let parent = self.directory(dir)?;
        let mut result = Vec::new();
        for item in parent.entries(dir)? {
            let info = match parent.inspect(&item.name) {
                Ok(info) => info,
                Err(e) if skippable(&e) => continue,
                Err(e) => return Err(e.into()),
            };
            if info.directory == item.directory {
                result.push(
                    json!({"name": item.name, "path": item.path, "directory": info.directory,
                    "size": if info.directory { 0 } else { info.size }}),
                );
            }
        }
        Ok(Value::Array(result))
    }

    pub fn read(&self, path: &str) -> Result<Value, String> {
        if !allowed(path) {
            return Err(Error::Invalid.into());
        }
        if is_pdf(path) {
            return Err("PDF files cannot be opened in the text editor.".into());
        }
        let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
        let dir = self.directory(parent)?;
        let text = dir.read_text(name, dir.inspect(name)?, false)?;
        Ok(snapshot(path, &text))
    }

    pub fn read_pdf(&self, path: &str) -> Result<String, String> {
        if !allowed(path) || !is_pdf(path) {
            return Err(Error::Invalid.into());
        }
        let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
        let dir = self.directory(parent)?;
        let expected = dir.inspect(name)?;
        let bytes = match dir.read_bytes(name, expected, Open::Read, PDF_LIMIT as u64) {
            Err(Error::TooLarge) => return Err(crate::document::TOO_LARGE.into()),
            result => result?,
        };
        let text = pdf_text(&bytes)?;
        // Extraction can take seconds. Recheck the selection and name before
        // returning text; Poppler itself never gets a path it could reopen.
        let current = self.directory(parent)?;
        if current.id != dir.id || current.inspect(name)? != expected {
            return Err(Error::Conflict.into());
        }
        Ok(text)
    }

    pub fn write(&self, path: &str, text: &str, version: Option<&str>) -> Result<Value, String> {
        validate(text)?;
        if let Some(v) = version {
            if v.len() != 64 || !v.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
                return Err(Error::Conflict.into());
            }
        }
        if !allowed(path) {
            return Err(Error::Invalid.into());
        }
        if is_pdf(path) || text.starts_with("%PDF-") {
            return Err("PDF files are read-only.".into());
        }
        match self.save(path, text, version) {
            Ok(()) => Ok(snapshot(path, text)),
            Err(Error::Io(e)) if version.is_some() && e.kind() == io::ErrorKind::NotFound => {
                Err(Error::Conflict.into())
            }
            Err(e) => Err(e.into()),
        }
    }

    fn save(&self, path: &str, text: &str, version: Option<&str>) -> Checked<()> {
        let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
        let dir = self.directory(parent)?;
        let previous = version
            .map(|v| dir.inspect(name).map(|info| (info, v)))
            .transpose()?;
        let temp = format!(".flatcoworker-{}.tmp", Uuid::new_v4());
        let mut file = dir.open(&temp, Open::Create)?;
        let staged = native::info(&file)?;
        let result = (|| {
            if dir.inspect(&temp)?.id != staged.id {
                return Err(Error::Conflict);
            }
            file.write_all(text.as_bytes())?;
            file.sync_all()?;
            if let Some((info, version)) = previous {
                if version_of(&dir.read_text(name, info, true)?) != version {
                    return Err(Error::Conflict);
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    file.set_permissions(fs::Permissions::from_mode(info.mode & 0o777))?;
                }
            }
            #[cfg(unix)]
            let written = native::info(&file)?;
            #[cfg(windows)]
            drop(file);

            // Serialize only the final check and publish across all Folder instances.
            static PUBLISH: Mutex<()> = Mutex::new(());
            let _guard = PUBLISH.lock().map_err(|_| Error::Conflict)?;
            let current = self.directory(parent)?;
            let ready = dir.inspect(&temp)?;
            if current.id != dir.id || ready.id != staged.id || ready.size != text.len() as u64 {
                return Err(Error::Conflict);
            }
            #[cfg(unix)]
            if ready != written {
                return Err(Error::Conflict);
            }
            if let Some((info, _)) = previous {
                if dir.inspect(name)? != info {
                    return Err(Error::Conflict);
                }
            }
            dir.publish(&temp, name, previous.is_some())
        })();
        if result.is_err() && dir.stat(&temp)?.id == staged.id {
            dir.remove(&temp)?;
        }
        result
    }

    pub fn search(&self, query: &str) -> Result<Value, String> {
        if !fits(query, 200)
            || query
                .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                .is_empty()
            || query.contains(['\r', '\n', '\0'])
        {
            return Err("Enter a single line of search text up to 200 characters.".into());
        }
        let needle: String = query.chars().map(fold).collect();
        let mut hits = Vec::new();
        let mut directories = vec![String::new()];
        let mut next = 0;
        let mut files = 0;
        let mut remaining = 8 * MIB;
        while next < directories.len() {
            let parent = &directories[next];
            next += 1;
            let scan = self.directory(parent).and_then(|dir| {
                let entries = dir.entries(parent)?;
                Ok((dir, entries))
            });
            let (dir, entries) = match scan {
                Ok(scan) => scan,
                Err(e) if !parent.is_empty() && skippable(&e) => continue,
                Err(e) => return Err(e.into()),
            };
            for item in entries {
                if item.directory {
                    if directories.len() < 64
                        && item.path.split('/').count() <= 8
                        && !generated(&item.name)
                    {
                        directories.push(item.path);
                    }
                    continue;
                }
                if !document(&item.name) {
                    continue;
                }
                files += 1;
                if files > 256 || remaining == 0 {
                    return Ok(Value::Array(hits));
                }
                let read = dir.inspect(&item.name).and_then(|info| {
                    if info.size > remaining.min(MIB) {
                        return Err(Error::TooLarge);
                    }
                    remaining -= info.size;
                    dir.read_text(&item.name, info, false)
                });
                match read {
                    Ok(text) => search_lines(&item.path, &text, &needle, &mut hits),
                    Err(e) if skippable(&e) => continue,
                    Err(e) => return Err(e.into()),
                }
                if hits.len() == MAX_RESULTS {
                    return Ok(Value::Array(hits));
                }
            }
        }
        Ok(Value::Array(hits))
    }
}

// Use one scalar per original character. Full lowercasing can expand a character
// (e.g. dotted capital I), shifting every later match in the original line.
fn fold(c: char) -> char {
    if c.is_ascii() {
        return c.to_ascii_lowercase();
    }
    if matches!(c, '\u{130}' | '\u{131}') {
        return c;
    }
    let mut upper = c.to_uppercase();
    let first = upper.next().unwrap_or(c);
    let single = if upper.next().is_none() { first } else { c };
    single.to_lowercase().next().unwrap_or(c)
}

fn search_lines(path: &str, text: &str, needle: &str, hits: &mut Vec<Value>) {
    let mut folded = String::new();
    for (i, line) in text.lines().flat_map(|s| s.split('\r')).enumerate() {
        folded.clear();
        if line.is_ascii() {
            folded.push_str(line);
            folded.make_ascii_lowercase();
        } else {
            folded.extend(line.chars().map(fold));
        }
        let Some(index) = folded.find(needle) else {
            continue;
        };
        let chars = folded[..index].chars().count();
        let offset: usize = line.chars().take(chars).map(char::len_utf16).sum();
        let start = offset
            .saturating_sub(80)
            .min(line.encode_utf16().count().saturating_sub(320));
        let excerpt: Vec<_> = line.encode_utf16().skip(start).take(320).collect();
        hits.push(json!({"path": path, "line": i + 1, "text": String::from_utf16_lossy(&excerpt)}));
        if hits.len() == MAX_RESULTS {
            break;
        }
    }
}

// Resolve one validated component at a time against an open directory. In
// particular, a swapped parent symlink must never redirect a save or cleanup.
#[cfg(unix)]
mod native {
    use super::*;
    use std::ffi::CString;
    use std::mem::MaybeUninit;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::fs::OpenOptionsExt;

    pub(super) type Stamp = (i64, i64, i64, i64);
    const FLAGS: i32 = libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC;

    fn check(rc: i32) -> Checked<i32> {
        if rc < 0 {
            Err(io::Error::last_os_error().into())
        } else {
            Ok(rc)
        }
    }

    fn component(name: &str) -> Checked<CString> {
        CString::new(name).map_err(|_| Error::Invalid)
    }

    pub(super) fn root(path: &Path, _pin: bool) -> Checked<File> {
        Ok(fs::OpenOptions::new()
            .read(true)
            .custom_flags(FLAGS | libc::O_DIRECTORY)
            .open(path)?)
    }

    #[allow(clippy::unnecessary_cast)] // libc field widths differ on macOS and Linux.
    fn from_stat(s: libc::stat) -> Checked<Info> {
        let directory = match s.st_mode & libc::S_IFMT {
            libc::S_IFDIR => true,
            libc::S_IFREG if s.st_nlink == 1 => false,
            _ => return Err(Error::Invalid),
        };
        #[cfg(target_os = "macos")]
        if s.st_flags & libc::UF_HIDDEN != 0 {
            return Err(Error::Invalid);
        }
        Ok(Info {
            id: (s.st_dev as u64, s.st_ino as u64),
            directory,
            size: s.st_size as u64,
            mode: s.st_mode as u32,
            stamp: (
                s.st_mtime as i64,
                s.st_mtime_nsec as i64,
                s.st_ctime as i64,
                s.st_ctime_nsec as i64,
            ),
        })
    }

    pub(super) fn info(file: &File) -> Checked<Info> {
        let mut s = MaybeUninit::uninit();
        // SAFETY: fstat initializes the output on success, with the fd borrowed throughout.
        unsafe {
            check(libc::fstat(file.as_raw_fd(), s.as_mut_ptr()))?;
            from_stat(s.assume_init())
        }
    }

    impl Directory {
        pub(super) fn create_directory(&self, name: &str) -> Checked<File> {
            let child = component(name)?;
            // SAFETY: mkdirat borrows the pinned parent and NUL-terminated component.
            // It fails on every existing entry, including a dangling symlink.
            check(unsafe { libc::mkdirat(self.file.as_raw_fd(), child.as_ptr(), 0o700) })?;
            let file = self.open(name, Open::Directory)?;
            if info(&file)?.mode & 0o077 != 0 {
                return Err(Error::Invalid);
            }
            Ok(file)
        }

        pub(super) fn stat(&self, name: &str) -> Checked<Info> {
            let name = component(name)?;
            let mut s = MaybeUninit::uninit();
            // SAFETY: the fd and CString outlive the call; only read a successful stat.
            unsafe {
                check(libc::fstatat(
                    self.file.as_raw_fd(),
                    name.as_ptr(),
                    s.as_mut_ptr(),
                    libc::AT_SYMLINK_NOFOLLOW,
                ))?;
                from_stat(s.assume_init())
            }
        }

        pub(super) fn open(&self, name: &str, how: Open) -> Checked<File> {
            let name = component(name)?;
            let flags = FLAGS
                | match how {
                    Open::Directory => libc::O_RDONLY | libc::O_DIRECTORY,
                    Open::Read => libc::O_RDONLY,
                    Open::Edit => libc::O_RDWR,
                    Open::Create => libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
                };
            // SAFETY: openat borrows the fd and NUL-terminated name; take ownership
            // of the fresh fd only on success. The variadic mode is promoted to int.
            unsafe {
                let fd = check(libc::openat(
                    self.file.as_raw_fd(),
                    name.as_ptr(),
                    flags,
                    0o600 as libc::c_int,
                ))?;
                Ok(File::from_raw_fd(fd))
            }
        }

        pub(super) fn publish(&self, temp: &str, name: &str, replace: bool) -> Checked<()> {
            let fd = self.file.as_raw_fd();
            let from = component(temp)?;
            let to = component(name)?;
            // SAFETY: both names and the directory descriptor live through the calls.
            unsafe {
                if replace {
                    check(libc::renameat(fd, from.as_ptr(), fd, to.as_ptr()))?;
                    return Ok(());
                }
                // A regular rename could overwrite a racing create.
                #[cfg(target_os = "macos")]
                check(libc::renameatx_np(
                    fd,
                    from.as_ptr(),
                    fd,
                    to.as_ptr(),
                    libc::RENAME_EXCL,
                ))?;
                #[cfg(all(target_os = "linux", target_env = "gnu"))]
                check(libc::renameat2(
                    fd,
                    from.as_ptr(),
                    fd,
                    to.as_ptr(),
                    libc::RENAME_NOREPLACE,
                ))?;
                #[cfg(not(any(
                    target_os = "macos",
                    all(target_os = "linux", target_env = "gnu")
                )))]
                {
                    check(libc::linkat(fd, from.as_ptr(), fd, to.as_ptr(), 0))?;
                    self.remove(temp)?;
                }
            }
            Ok(())
        }

        pub(super) fn remove(&self, temp: &str) -> Checked<()> {
            let name = component(temp)?;
            // SAFETY: neither the borrowed descriptor nor name is retained by unlinkat.
            check(unsafe { libc::unlinkat(self.file.as_raw_fd(), name.as_ptr(), 0) })?;
            Ok(())
        }
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::os::windows::io::{AsRawHandle, FromRawHandle, RawHandle};
    use std::path::{Component, Prefix};
    use std::ptr::{null, null_mut};

    const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const REPARSE_POINT: u32 = 0x400;
    const DIRECTORY: u32 = 0x10;
    pub(super) type Stamp = ([u32; 2], [u32; 2], u32);

    // Stable std metadata does not expose the volume, file index and link count.
    // FILETIME is a pair of DWORDs, not an aligned u64.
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

    #[repr(C)]
    struct UnicodeString {
        length: u16,
        capacity: u16,
        buffer: *const u16,
    }

    #[repr(C)]
    struct ObjectAttributes {
        length: u32,
        root: RawHandle,
        name: *const UnicodeString,
        attributes: u32,
        security: *mut std::ffi::c_void,
        qos: *mut std::ffi::c_void,
    }

    #[link(name = "ntdll")]
    extern "system" {
        fn NtCreateFile(
            file: *mut RawHandle,
            access: u32,
            attributes: *const ObjectAttributes,
            io_status: *mut [usize; 2],
            allocation_size: *const i64,
            file_attributes: u32,
            share: u32,
            disposition: u32,
            options: u32,
            ea: *const std::ffi::c_void,
            ea_length: u32,
        ) -> i32;
        fn RtlNtStatusToDosError(status: i32) -> u32;
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl: *const u16,
            revision: u32,
            descriptor: *mut *mut std::ffi::c_void,
            size: *mut u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(file: RawHandle, info: *mut ByHandleFileInformation) -> i32;
        fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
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
        fn LocalFree(memory: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
    }

    pub(super) fn check_selection(path: &Path) -> Checked<()> {
        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return Err(Error::Invalid);
        };
        let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else {
            return Err(Error::Invalid);
        };
        let drive = [letter as u16, b':' as u16, b'\\' as u16, 0];
        // SAFETY: the terminated drive root is live for this call. No remote mappings.
        if !matches!(unsafe { GetDriveTypeW(drive.as_ptr()) }, 2 | 3 | 6) {
            return Err(Error::Invalid);
        }
        // OPEN_REPARSE_POINT below protects only the last component.
        let mut ancestor = PathBuf::new();
        for component in path.components() {
            ancestor.push(component);
            if matches!(component, Component::Normal(_))
                && fs::symlink_metadata(&ancestor)?.file_attributes() & REPARSE_POINT != 0
            {
                return Err(Error::Invalid);
            }
        }
        Ok(())
    }

    pub(super) fn info(file: &File) -> Checked<Info> {
        let mut s = ByHandleFileInformation::default();
        // SAFETY: the handle is borrowed and the output matches BY_HANDLE_FILE_INFORMATION.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut s) } == 0 {
            return Err(io::Error::last_os_error().into());
        }
        let directory = s.attributes & DIRECTORY != 0;
        // Reject junctions and other reparse points, hidden/system items and devices.
        if s.attributes & (REPARSE_POINT | 0x02 | 0x04 | 0x40) != 0 || (!directory && s.links != 1)
        {
            return Err(Error::Invalid);
        }
        let index = (u64::from(s.index_high) << 32) | u64::from(s.index_low);
        Ok(Info {
            id: (u64::from(s.volume), index),
            directory,
            size: (u64::from(s.size_high) << 32) | u64::from(s.size_low),
            stamp: (s.created, s.written, s.attributes),
        })
    }

    pub(super) fn root(path: &Path, pin: bool) -> Checked<File> {
        let mut opts = fs::OpenOptions::new();
        opts.custom_flags(OPEN_REPARSE_POINT | BACKUP_SEMANTICS);
        if pin {
            // Permit reads and writes but not renaming any ancestor while in use.
            opts.read(true).share_mode(1 | 2);
        } else {
            opts.access_mode(0x80); // FILE_READ_ATTRIBUTES
        }
        Ok(opts.open(path)?)
    }

    impl Directory {
        pub(super) fn create_directory(&self, name: &str) -> Checked<File> {
            let parent = self.file.as_raw_handle();
            let mut flags = 0;
            // SAFETY: the only requested output is the volume flags DWORD.
            if unsafe {
                GetVolumeInformationByHandleW(
                    parent,
                    null_mut(),
                    0,
                    null_mut(),
                    null_mut(),
                    &mut flags,
                    null_mut(),
                    0,
                )
            } == 0
            {
                return Err(io::Error::last_os_error().into());
            }
            if flags & 0x08 == 0 {
                // FILE_PERSISTENT_ACLS
                return Err(Error::Invalid);
            }

            let wide: Vec<_> = name.encode_utf16().collect();
            let length = u16::try_from(wide.len() * 2).map_err(|_| Error::Invalid)?;
            let component = UnicodeString {
                length,
                capacity: length,
                buffer: wide.as_ptr(),
            };
            // Protected, inheritable owner-only access at creation, not a later ACL edit.
            let sddl: Vec<_> = "D:P(A;OICI;FA;;;OW)\0".encode_utf16().collect();
            let mut security = null_mut();
            // SAFETY: the input is terminated; the allocated descriptor is freed below.
            if unsafe {
                ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    sddl.as_ptr(),
                    1,
                    &mut security,
                    null_mut(),
                )
            } == 0
            {
                return Err(io::Error::last_os_error().into());
            }
            let attributes = ObjectAttributes {
                length: std::mem::size_of::<ObjectAttributes>() as u32,
                root: parent,
                name: &component,
                attributes: 0x40 | 0x1000, // OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE
                security,
                qos: null_mut(),
            };
            let mut handle = null_mut();
            let mut status_block = [0usize; 2];
            // CreateDirectoryW followed by opening the path can adopt a racing replacement.
            // SAFETY: all buffers and the parent outlive this synchronous call. IO_STATUS_BLOCK
            // is a pointer-sized union followed by ULONG_PTR. Only success transfers a handle.
            unsafe {
                let status = NtCreateFile(
                    &mut handle,
                    0x0010_0081, // SYNCHRONIZE | FILE_READ_ATTRIBUTES | FILE_LIST_DIRECTORY
                    &attributes,
                    &mut status_block,
                    null(),
                    0,
                    1 | 2, // no FILE_SHARE_DELETE until validation finishes
                    2,     // FILE_CREATE, never open an existing entry
                    OPEN_REPARSE_POINT | 1 | 0x20, // DIRECTORY_FILE | SYNCHRONOUS_IO_NONALERT
                    null(),
                    0,
                );
                let freed = LocalFree(security).is_null();
                if status < 0 {
                    return Err(
                        io::Error::from_raw_os_error(RtlNtStatusToDosError(status) as i32).into(),
                    );
                }
                if handle.is_null() || handle as isize == -1 {
                    return Err(Error::Invalid);
                }
                let file = File::from_raw_handle(handle);
                if !freed || status_block[1] != 2 {
                    // FILE_CREATED is the only acceptable disposition.
                    return Err(Error::Invalid);
                }
                Ok(file)
            }
        }

        pub(super) fn stat(&self, name: &str) -> Checked<Info> {
            info(&root(&self.path.join(name), false)?)
        }

        pub(super) fn open(&self, name: &str, how: Open) -> Checked<File> {
            let path = self.path.join(name);
            let mut opts = fs::OpenOptions::new();
            opts.read(true).custom_flags(OPEN_REPARSE_POINT);
            match how {
                Open::Directory => return root(&path, true),
                Open::Create => {
                    opts.write(true).create_new(true).share_mode(1);
                }
                Open::Edit => {
                    opts.write(true);
                }
                Open::Read => {}
            }
            Ok(opts.open(path)?)
        }

        pub(super) fn publish(&self, temp: &str, name: &str, replace: bool) -> Checked<()> {
            let wide = |s: &str| {
                self.path
                    .join(s)
                    .as_os_str()
                    .encode_wide()
                    .chain([0])
                    .collect::<Vec<_>>()
            };
            let from = wide(temp);
            let to = wide(name);
            // SAFETY: both buffers are NUL terminated and remain valid for the call.
            // No copy fallback. MOVEFILE_REPLACE_EXISTING (1) is only for a verified edit.
            if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), replace as u32) } == 0 {
                return Err(io::Error::last_os_error().into());
            }
            Ok(())
        }

        pub(super) fn remove(&self, temp: &str) -> Checked<()> {
            Ok(fs::remove_file(self.path.join(temp))?)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, Folder) {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("Workspace");
        fs::create_dir(&path).unwrap();
        (temp, Folder::open(&path).unwrap())
    }

    #[test]
    fn relative_entries_and_exact_text_snapshots() {
        let (temp, folder) = fixture();
        assert_eq!(
            folder.root(),
            temp.path().join("Workspace").canonicalize().unwrap()
        );
        assert_eq!(folder.info(), json!({"name": "Workspace", "git": false}));
        fs::create_dir(folder.root().join("Quotes")).unwrap();
        fs::write(folder.root().join("notes.md"), "Hello").unwrap();
        let path = "Quotes/Price & cost #2.csv";
        let text = "\u{feff}Tea,\u{a3}3\r\nCoffee,\u{a3}4\r\n";
        let saved = folder.write(path, text, None).unwrap();
        assert_eq!(
            saved,
            json!({"path": path, "text": text, "version": version_of(text)})
        );
        assert_eq!(folder.read(path).unwrap(), saved);
        assert_eq!(
            folder.list("").unwrap(),
            json!([
                {"name": "Quotes", "path": "Quotes", "directory": true, "size": 0},
                {"name": "notes.md", "path": "notes.md", "directory": false, "size": 5}
            ])
        );
        assert_eq!(
            folder.list("Quotes").unwrap(),
            json!([
                {"name": "Price & cost #2.csv", "path": path, "directory": false, "size": text.len()}
            ])
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(folder.root().join(path), fs::Permissions::from_mode(0o750))
                .unwrap();
        }
        let empty = folder.write(path, "", saved["version"].as_str()).unwrap();
        assert_eq!(
            empty["version"],
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(folder.read(path).unwrap(), empty);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(folder.root().join(path))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o750
            );
        }
    }

    #[test]
    fn rejects_aliases_traversal_and_private_names_without_leaking_paths() {
        let (_temp, folder) = fixture();
        assert!(Folder::open(Path::new("relative")).is_err());
        let mut traversal = folder.root().as_os_str().to_owned();
        // PathBuf::join can eliminate '..' on Windows verbatim paths.
        traversal.push(if cfg!(windows) {
            r"\..\Workspace"
        } else {
            "/../Workspace"
        });
        assert!(Folder::open(Path::new(&traversal)).is_err());
        #[cfg(windows)]
        for path in [
            r"\\.\C:\Project",
            r"\\?\GLOBALROOT\Device\Project",
            r"\\host\share\Project",
        ] {
            assert!(matches!(
                native::check_selection(Path::new(path)),
                Err(Error::Invalid)
            ));
        }
        for path in [
            "",
            ".",
            "..",
            "a/../b",
            "a/./b",
            "a//b",
            "a/",
            "/bad",
            "C:/bad",
            "C:bad",
            r"\\host\share",
            r"..\bad",
            "note:stream",
            "bad\nname",
            "bad\0name",
            "a.",
            "b ",
            "NUL.txt",
            "Lpt1",
            "com\u{b9}",
            "GIT~1/config",
            "\u{200b}.git/config",
            "\u{ff0e}env",
            "a/\u{ff23}ON.txt",
        ] {
            assert!(!allowed(path), "{path:?}");
            assert!(folder.read(path).is_err());
            assert!(folder.write(path, "bad", None).is_err());
        }
        assert!(!allowed(&"x".repeat(256)));
        assert!(!allowed(&format!("{}b", "a/".repeat(32))));
        assert!(!allowed(
            format!("{}/", "x".repeat(128))
                .repeat(8)
                .trim_end_matches('/')
        ));
        assert!(allowed("src/r\u{e9}sum\u{e9}.md"));
        let err = folder.read("unlisted").unwrap_err();
        assert!(!err.contains("unlisted") && !err.contains("Workspace"));
        for path in [
            ".env",
            "credentials.json",
            "client_secret_local.json",
            "api-key.txt",
            "server.KEY",
            "backup.pem.bak",
            "db.p12",
            "id_ed25519",
            "service-account.json",
            "passwords.csv",
            "oauth2.json",
        ] {
            fs::write(folder.root().join(path), "marker").unwrap();
            assert!(folder.read(path).is_err());
            assert!(folder
                .write(path, "replace", Some(&version_of("marker")))
                .is_err());
        }
        let hidden = folder.root().join(".git");
        fs::create_dir(&hidden).unwrap();
        assert!(Folder::open(&hidden).is_err());
        let private = folder.root().join(".hidden");
        fs::create_dir(&private).unwrap();
        assert!(Folder::from_picker(&private).is_err());
        assert!(folder.list(".git").is_err());
        assert!(folder.write(".git/info.md", "marker", None).is_err());
        assert_eq!(folder.list("").unwrap(), json!([]));
        assert_eq!(folder.search("marker").unwrap(), json!([]));
    }

    #[test]
    fn conflicts_never_clobber_or_recreate_and_clean_up_staging() {
        let (_temp, folder) = fixture();
        let name = "report.txt";
        let path = folder.root().join(name);
        assert!(folder.write("missing/file.txt", "bad", None).is_err());
        let saved = folder.write(name, "first", None).unwrap();
        let version = saved["version"].as_str();
        let stale = "a".repeat(64);
        for wrong in [None, Some(""), Some("invalid"), Some(stale.as_str())] {
            assert!(folder.write(name, "lost", wrong).is_err());
            assert_eq!(folder.read(name).unwrap(), saved);
        }
        fs::write(&path, "other").unwrap();
        assert!(folder
            .write(name, "lost", version)
            .unwrap_err()
            .contains("changed"));
        assert_eq!(fs::read_to_string(&path).unwrap(), "other");
        fs::remove_file(&path).unwrap();
        assert!(folder
            .write(name, "restore", version)
            .unwrap_err()
            .contains("removed"));
        assert_eq!(fs::read_dir(folder.root()).unwrap().count(), 0);
    }

    #[test]
    fn concurrent_creates_and_edits_across_selections_have_one_winner() {
        let (_temp, folder) = fixture();
        let other = Folder::open(folder.root()).unwrap();
        let mut saved = Value::Null;
        for attempt in ["create", "edit"] {
            let barrier = std::sync::Barrier::new(2);
            let version = saved["version"].as_str();
            let results = std::thread::scope(|scope| {
                let first = scope.spawn(|| {
                    barrier.wait();
                    folder.write("note.txt", &format!("first {attempt}"), version)
                });
                barrier.wait();
                let second = other.write("note.txt", &format!("second {attempt}"), version);
                [first.join().unwrap(), second]
            });
            assert_eq!(
                results.iter().filter(|r| r.is_ok()).count(),
                1,
                "{results:?}"
            );
            saved = results.into_iter().find_map(Result::ok).unwrap();
            assert_eq!(folder.read("note.txt").unwrap(), saved);
        }
        assert_eq!(fs::read_dir(folder.root()).unwrap().count(), 1);
    }

    #[test]
    fn rejects_links_and_replaced_selection() {
        let (temp, folder) = fixture();
        let root = folder.root();
        let outside = temp.path().join("outside.txt");
        fs::write(&outside, "outside").unwrap();
        fs::hard_link(&outside, root.join("hard.txt")).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(&outside, root.join("link.txt")).unwrap();
            symlink(temp.path(), root.join("linked")).unwrap();
            assert!(Folder::open(&root.join("linked")).is_err());
            assert!(Folder::from_picker(&root.join("linked/Workspace")).is_err());
            assert!(folder.list("linked").is_err());
            assert!(folder.write("linked/new.txt", "bad", None).is_err());
            assert!(folder.read("linked/outside.txt").is_err());
            assert!(folder.read("link.txt").is_err());
        }
        #[cfg(windows)]
        match std::os::windows::fs::symlink_dir(temp.path(), root.join("linked")) {
            Ok(()) => {
                assert!(Folder::open(&root.join("linked")).is_err());
                assert!(Folder::open(&root.join("linked/Workspace")).is_err());
                assert!(folder.create_project("linked").is_err());
                assert!(folder.list("linked").is_err());
                assert!(folder.write("linked/new.txt", "bad", None).is_err());
                assert!(folder.read("linked/outside.txt").is_err());
            }
            Err(e) if e.raw_os_error() == Some(1314) => {} // ERROR_PRIVILEGE_NOT_HELD
            Err(e) => panic!("failed to create test symlink: {e}"),
        }
        assert!(folder.read("hard.txt").is_err());
        assert!(folder
            .write("hard.txt", "bad", Some(&version_of("outside")))
            .is_err());
        assert_eq!(folder.list("").unwrap(), json!([]));
        assert_eq!(folder.search("outside").unwrap(), json!([]));
        assert_eq!(fs::read_to_string(&outside).unwrap(), "outside");
        fs::rename(root, temp.path().join("old")).unwrap();
        fs::create_dir(root).unwrap();
        fs::write(root.join("new.md"), "replacement").unwrap();
        assert!(folder.list("").is_err());
        assert!(folder.read("new.md").is_err());
        assert!(folder.search("replacement").is_err());
        assert!(folder.write("new.txt", "bad", None).is_err());
    }

    #[test]
    fn text_limit_is_in_bytes_and_invalid_files_are_not_searchable() {
        let (_temp, folder) = fixture();
        let text = "\u{e9}".repeat(MIB as usize / 2);
        let saved = folder.write("ok.txt", &text, None).unwrap();
        assert_eq!(folder.read("ok.txt").unwrap(), saved);
        let huge = text + "x";
        assert!(folder
            .write("ok.txt", &huge, saved["version"].as_str())
            .unwrap_err()
            .contains("1 MiB"));
        fs::write(folder.root().join("huge.txt"), huge).unwrap();
        fs::write(folder.root().join("invalid.txt"), [0xc0, 0x80, b'x']).unwrap();
        fs::write(folder.root().join("binary.txt"), "x\0x").unwrap();
        assert!(folder.read("huge.txt").unwrap_err().contains("1 MiB"));
        assert!(folder.read("invalid.txt").unwrap_err().contains("UTF-8"));
        assert!(folder.read("binary.txt").unwrap_err().contains("UTF-8"));
        assert!(folder.write("bad.txt", "x\0x", None).is_err());
        assert_eq!(folder.search("x").unwrap(), json!([]));
    }

    #[test]
    fn pdf_paths_never_produce_editable_snapshots_or_accept_writes() {
        let (_temp, folder) = fixture();
        let path = "report.PDF";
        let ascii = "%PDF-1.4\nplain text\n%%EOF";
        for name in [path, "disguised.txt"] {
            fs::write(folder.root().join(name), ascii).unwrap();
            assert!(folder.read(name).is_err());
            assert!(folder
                .write(name, "changed", Some(&version_of(ascii)))
                .is_err());
            assert_eq!(fs::read_to_string(folder.root().join(name)).unwrap(), ascii);
        }
        assert!(folder.write("new.pdf", "created", None).is_err());
        assert!(folder.write("new.txt", ascii, None).is_err());
        assert!(!folder.root().join("new.txt").exists());
        assert!(!folder.root().join("new.pdf").exists());
        assert_eq!(folder.search("plain text").unwrap(), json!([]));
    }

    #[test]
    fn pdf_reads_reject_links_replacements_private_and_oversized_files() {
        let (temp, folder) = fixture();
        let root = folder.root();
        let pdf = crate::document::test_pdf(&["Read only"]);
        let path = "Reports/-sample.PdF";
        fs::create_dir(root.join("Reports")).unwrap();
        fs::write(root.join(path), &pdf).unwrap();
        let outside = temp.path().join("outside.pdf");
        fs::write(&outside, &pdf).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(&outside, root.join("link.pdf")).unwrap();
            symlink(temp.path(), root.join("linked")).unwrap();
            assert!(folder.read_pdf("linked/outside.pdf").is_err());
            assert_eq!(
                folder.read_pdf("link.pdf").unwrap_err(),
                String::from(Error::Invalid)
            );
        }
        #[cfg(windows)]
        match std::os::windows::fs::symlink_file(&outside, root.join("link.pdf")) {
            Ok(()) => assert_eq!(
                folder.read_pdf("link.pdf").unwrap_err(),
                String::from(Error::Invalid)
            ),
            Err(e) if e.raw_os_error() == Some(1314) => {} // ERROR_PRIVILEGE_NOT_HELD
            Err(e) => panic!("failed to create test symlink: {e}"),
        }
        fs::hard_link(root.join(path), root.join("alias.pdf")).unwrap();
        fs::create_dir(root.join("directory.pdf")).unwrap();
        for name in [".hidden.pdf", "credentials.pdf", "sample.txt"] {
            fs::write(root.join(name), &pdf).unwrap();
        }
        for name in [
            path,
            "alias.pdf",
            "../outside.pdf",
            r"\\.\NUL.pdf",
            "C:/outside.pdf",
            "LPT2.pdf",
            "directory.pdf",
            ".hidden.pdf",
            "credentials.pdf",
            "sample.txt",
        ] {
            assert_eq!(
                folder.read_pdf(name).unwrap_err(),
                String::from(Error::Invalid),
                "{name}"
            );
        }
        File::create(root.join("huge.pdf"))
            .unwrap()
            .set_len(PDF_LIMIT as u64 + 1)
            .unwrap();
        assert_eq!(
            folder.read_pdf("huge.pdf").unwrap_err(),
            crate::document::TOO_LARGE
        );

        // Swap a same-size file between inspection and opening the descriptor.
        let dir = folder.directory("").unwrap();
        fs::write(root.join("swap.pdf"), &pdf).unwrap();
        let stale = dir.inspect("swap.pdf").unwrap();
        fs::rename(root.join("swap.pdf"), root.join("old.pdf")).unwrap();
        fs::write(root.join("swap.pdf"), &pdf).unwrap();
        assert!(matches!(
            dir.read_bytes("swap.pdf", stale, Open::Read, PDF_LIMIT as u64),
            Err(Error::Conflict)
        ));
        drop(dir); // release the Windows rename guard before replacing the root
        fs::rename(root, temp.path().join("old")).unwrap();
        fs::create_dir(root).unwrap();
        fs::write(root.join("swap.pdf"), &pdf).unwrap();
        assert_eq!(
            folder.read_pdf("swap.pdf").unwrap_err(),
            String::from(Error::Invalid)
        );
    }

    #[test]
    fn literal_search_preserves_lines_and_offsets_and_skips_generated_trees() {
        let (_temp, folder) = fixture();
        for name in [
            "src",
            ".hidden",
            "node_modules",
            "target",
            "build",
            "vendor",
        ] {
            let dir = folder.root().join(name);
            fs::create_dir(&dir).unwrap();
            fs::write(dir.join("entry.ts"), "start\r\nA+B?.* twice a+b?.*\rend").unwrap();
        }
        fs::write(folder.root().join("notes.md"), "aaab\na+b?.*\ragain A+B?.*").unwrap();
        fs::write(folder.root().join("data.bin"), "a+b?.*").unwrap();
        assert_eq!(
            folder.search("A+b?.*").unwrap(),
            json!([
                {"path": "notes.md", "line": 2, "text": "a+b?.*"},
                {"path": "notes.md", "line": 3, "text": "again A+B?.*"},
                {"path": "src/entry.ts", "line": 2, "text": "A+B?.* twice a+b?.*"}
            ])
        );
        let literal = r"[\](x|y){20}$^";
        let line = format!("{}{literal}\n", "\u{130}\u{1f4c4}".repeat(200));
        fs::write(folder.root().join("README"), line.repeat(100)).unwrap();
        let hits = folder.search(literal).unwrap();
        assert_eq!(hits.as_array().unwrap().len(), 80);
        assert_eq!(hits[79]["line"], 80);
        let snippet = hits[0]["text"].as_str().unwrap();
        assert!(snippet.ends_with(literal) && snippet.encode_utf16().count() <= 320);
        for bad in ["", " ", "a\nb", "a\rb", "\0", &"x".repeat(201)] {
            assert!(folder.search(bad).is_err());
        }
    }

    #[test]
    fn raw_directory_and_total_search_byte_limits() {
        let (_temp, folder) = fixture();
        let wide = folder.root().join("wide");
        fs::create_dir(&wide).unwrap();
        fs::write(wide.join("visible.txt"), "match").unwrap();
        for i in 0..500 {
            File::create(wide.join(format!(".hidden{i}"))).unwrap();
        }
        assert!(folder.list("wide").unwrap_err().contains("Too many"));
        assert_eq!(folder.search("match").unwrap(), json!([]));
        let data = "z".repeat(MIB as usize);
        for i in 0..8 {
            fs::write(folder.root().join(format!("{i}.txt")), &data).unwrap();
        }
        fs::write(folder.root().join("last.txt"), "match").unwrap();
        assert_eq!(folder.search("match").unwrap(), json!([]));
    }
}
