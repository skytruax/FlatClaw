use crate::folder::Selection;
use std::cmp::Reverse;
use std::collections::{HashMap, VecDeque};
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::mem;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use aes_gcm::aead::{AeadCore, AeadInPlace, KeyInit, OsRng};
use aes_gcm::Aes256Gcm;
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use tempfile::NamedTempFile;
use uuid::Uuid;
use zeroize::Zeroizing;

const LIMIT: usize = 32 * 1024 * 1024;
const FOLDER_LIMIT: usize = 1024 * 1024;
const RESTORE_FOLDERS: &str =
    "Could not restore saved project folders. The original file was not changed.";
const SAVE_FOLDERS: &str =
    "Could not save project folders. Check available disk space and permissions.";
const PERSONAL: &str = "A personal connection is required.";
const UNLOCK: &str =
    "Could not unlock the local session library. The original file was not changed.";
const SAVE: &str = "Unable to save session history. Check available disk space.";
const FULL: &str = "Local history is full. Export and delete older sessions to make space.";
const MISSING: &str = "This session is no longer available.";
const REPLY: &str = "Select an existing reply.";
const MODEL: &str = "Enter a valid chat model ID.";

pub struct Library {
    profile: Option<Profile>,
    history: History,
    selected: Option<String>,
}

struct Profile {
    path: PathBuf,
    secret: Zeroizing<[u8; 32]>,
}

pub type Bindings = HashMap<String, Selection>;

// Gateway and offline projects have no personal history. Share the same
// authenticated, atomic file format, but never a history key or a conversation.
pub struct FolderProfile(Profile);

#[derive(Default, Deserialize, Serialize)]
struct History {
    items: VecDeque<Session>,
    #[serde(default)]
    favorites: Vec<String>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    folders: Bindings,
}

// Storage only. Neither Session nor History is sent to the workbench.
#[derive(Deserialize, Serialize)]
struct Session {
    id: String,
    name: String,
    pinned: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    root: Option<PathBuf>,
    stage: String,
    turns: Vec<Turn>,
    model: String,
    updated: u64,
}

#[derive(Clone, Deserialize, Serialize)]
struct Turn {
    question: String,
    answer: String,
    model: String,
    #[serde(default)]
    mode: Mode,
    time: u64,
    #[serde(default)]
    files: Vec<String>,
    #[serde(default)]
    activity: Vec<Activity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    saved: Option<bool>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    #[default]
    Chat,
    Plan,
    Agent,
}

// Only progress labels, never tool inputs, outputs, or file contents.
#[derive(Clone, Deserialize, Serialize)]
struct Activity {
    name: String,
    #[serde(default)]
    target: String,
    outcome: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    automatic: bool,
}

impl Activity {
    fn protect_root(&mut self, root: Option<&Path>) {
        // Even a declined action may have supplied an absolute path as its target.
        if self.target.starts_with(['/', '\\'])
            || self.target.as_bytes().get(1) == Some(&b':')
            || root
                .and_then(Path::to_str)
                .is_some_and(|r| !r.is_empty() && self.target.contains(r))
        {
            self.target.clear();
        }
    }
}

impl Profile {
    fn derive(dir: &Path, provider: &str, address: &str, key: &str) -> Result<Self, String> {
        let salt = format!("{provider}:{address}");
        Self::scoped(
            dir,
            "history",
            &salt,
            key.as_bytes(),
            b"FlatCoworker/workbench/v1",
        )
    }

    fn scoped(
        dir: &Path,
        prefix: &str,
        salt: &str,
        key: &[u8],
        info: &[u8],
    ) -> Result<Self, String> {
        let mut bytes = Zeroizing::new([0u8; 48]);
        Hkdf::<Sha256>::new(Some(salt.as_bytes()), key)
            .expand(info, &mut *bytes)
            .map_err(|_| UNLOCK)?;
        let mut secret = Zeroizing::new([0u8; 32]);
        secret.copy_from_slice(&bytes[..32]);
        let suffix = u128::from_be_bytes(bytes[32..].try_into().map_err(|_| UNLOCK)?);
        let path = dir.join(format!("{prefix}-{suffix:032x}.bin"));
        Ok(Self { path, secret })
    }

    fn cipher(&self) -> Aes256Gcm {
        Aes256Gcm::new((&*self.secret).into())
    }

    fn read(&self, limit: usize) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        let meta = match fs::symlink_metadata(&self.path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(UNLOCK.into()),
        };
        // Node stores the GCM tag before, not after, the ciphertext.
        let mut iv = [0u8; 12];
        let mut tag = [0u8; 16];
        let header = iv.len() + tag.len();
        let len = usize::try_from(meta.len()).map_err(|_| UNLOCK)?;
        if !meta.is_file() || !(header..=header + limit).contains(&len) {
            return Err(UNLOCK.into());
        }
        let mut file = File::open(&self.path).map_err(|_| UNLOCK)?;
        let mut body = Zeroizing::new(vec![0; len - header]);
        file.read_exact(&mut iv).map_err(|_| UNLOCK)?;
        file.read_exact(&mut tag).map_err(|_| UNLOCK)?;
        file.read_exact(&mut body).map_err(|_| UNLOCK)?;
        if file.read(&mut [0]).map_err(|_| UNLOCK)? != 0 {
            return Err(UNLOCK.into());
        }
        self.cipher()
            .decrypt_in_place_detached(&iv.into(), b"", &mut body, &tag.into())
            .map_err(|_| UNLOCK)?;
        Ok(Some(body))
    }

    fn load(&self) -> Result<History, String> {
        let Some(body) = self.read(LIMIT)? else {
            return Ok(History::default());
        };
        // Early profiles were just an array. Decode directly into typed records
        // rather than constructing a second, potentially large JSON tree.
        let mut history: History = if body.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'[')
        {
            History {
                items: serde_json::from_slice(&body).map_err(|_| UNLOCK)?,
                ..History::default()
            }
        } else {
            serde_json::from_slice(&body).map_err(|_| UNLOCK)?
        };
        if history.favorites.len() > 30 {
            return Err(UNLOCK.into());
        }
        for item in &mut history.items {
            for turn in &mut item.turns {
                if turn.files.iter().any(|name| name.contains(['/', '\\'])) {
                    return Err(UNLOCK.into());
                }
                for step in &mut turn.activity {
                    step.protect_root(item.root.as_deref());
                }
            }
        }
        Ok(history)
    }

    fn persist(&self, body: &mut [u8]) -> Result<(), String> {
        let iv = Aes256Gcm::generate_nonce(&mut OsRng);
        let tag = self
            .cipher()
            .encrypt_in_place_detached(&iv, b"", body)
            .map_err(|_| SAVE)?;
        let dir = self.path.parent().ok_or(SAVE)?;
        fs::create_dir_all(dir).map_err(|_| SAVE)?;
        // Private (0600 on Unix), same filesystem, removed on any error.
        let mut tmp = NamedTempFile::new_in(dir).map_err(|_| SAVE)?;
        tmp.write_all(&iv).map_err(|_| SAVE)?;
        tmp.write_all(&tag).map_err(|_| SAVE)?;
        tmp.write_all(body).map_err(|_| SAVE)?;
        tmp.as_file().sync_all().map_err(|_| SAVE)?;
        tmp.persist(&self.path).map_err(|_| SAVE)?;
        Ok(())
    }
}

impl FolderProfile {
    // A stable, per-OS-profile secret, not a login or a device key. Gateway
    // identities survive device key rotation. The app holds workspace.lock.
    fn secret(dir: &Path) -> io::Result<Zeroizing<[u8; 32]>> {
        let path = dir.join(".folders-v1.key");
        let mut key = Zeroizing::new([0; 32]);
        match fs::symlink_metadata(&path) {
            Ok(meta) => {
                if !meta.is_file() || meta.len() != 32 {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    if meta.mode() & 0o077 != 0 || meta.nlink() != 1 {
                        return Err(io::ErrorKind::PermissionDenied.into());
                    }
                }
                File::open(path)?.read_exact(&mut *key)?;
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                key.copy_from_slice(&Aes256Gcm::generate_key(&mut OsRng));
                let mut temp = NamedTempFile::new_in(dir)?;
                temp.write_all(&*key)?;
                temp.as_file().sync_all()?;
                temp.persist_noclobber(path)?;
            }
            Err(e) => return Err(e),
        }
        Ok(key)
    }

    pub fn open(dir: &Path, gateway: Option<(&str, &str)>) -> Result<(Self, Bindings), String> {
        let scope = match gateway {
            Some((origin, account)) => format!("gateway:{origin}:{account}"),
            None => "offline".into(),
        };
        let key = Self::secret(dir).map_err(|_| RESTORE_FOLDERS)?;
        let profile = Profile::scoped(dir, ".folders", &scope, &*key, b"FlatCoworker/folders/v1")
            .map_err(|_| RESTORE_FOLDERS)?;
        let folders = match profile.read(FOLDER_LIMIT).map_err(|_| RESTORE_FOLDERS)? {
            Some(body) => serde_json::from_slice(&body).map_err(|_| RESTORE_FOLDERS)?,
            None => Bindings::new(),
        };
        Ok((Self(profile), folders))
    }

    pub fn save(&self, folders: &Bindings) -> Result<(), String> {
        let mut body = Zeroizing::new(serde_json::to_vec(folders).map_err(|_| SAVE_FOLDERS)?);
        if body.len() > FOLDER_LIMIT {
            return Err("Too many saved project folders. Remove a folder first.".into());
        }
        self.0.persist(&mut body).map_err(|_| SAVE_FOLDERS.into())
    }
}

// Enforce the limit on escaped UTF-8 JSON as it's written. Keyless profiles
// only count bytes; keyed profiles encrypt the same buffer in place.
struct BoundedJson {
    remaining: usize,
    body: Option<Zeroizing<Vec<u8>>>,
}

impl Write for BoundedJson {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if buf.len() > self.remaining {
            return Err(io::ErrorKind::WriteZero.into());
        }
        self.remaining -= buf.len();
        if let Some(body) = &mut self.body {
            body.extend_from_slice(buf);
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

// Workbench lengths are UTF-16 code units. Never split a Unicode character.
fn prefix(text: &str, mut units: usize) -> &str {
    for (i, c) in text.char_indices() {
        if c.len_utf16() > units {
            return &text[..i];
        }
        units -= c.len_utf16();
    }
    text
}

impl Library {
    pub fn open(dir: &Path, provider: &str, address: &str, key: &str) -> Result<Self, String> {
        if !matches!(provider, "synthetic" | "openai" | "custom")
            || address.trim().is_empty()
            || key
                .trim_start()
                .get(..9)
                .is_some_and(|s| s.eq_ignore_ascii_case("flatcode_"))
        {
            return Err(PERSONAL.into());
        }
        let (profile, history) = if key.trim().is_empty() {
            (None, History::default())
        } else {
            let profile = Profile::derive(dir, provider, address, key)?;
            let history = profile.load()?;
            (Some(profile), history)
        };
        Ok(Self {
            profile,
            history,
            selected: None,
        })
    }

    // Mutations are exclusive. Roll back just the edit on failure rather than
    // copying every conversation before each append or metadata change.
    fn commit(&mut self, undo: impl FnOnce(&mut History)) -> Result<(), String> {
        let mut writer = BoundedJson {
            remaining: LIMIT,
            body: self.profile.as_ref().map(|_| Zeroizing::new(Vec::new())),
        };
        let result = match serde_json::to_writer(&mut writer, &self.history) {
            Err(e) if e.is_io() => Err(FULL.into()),
            Err(_) => Err(SAVE.into()),
            Ok(()) => match (&self.profile, &mut writer.body) {
                (Some(profile), Some(body)) => profile.persist(body),
                _ => Ok(()),
            },
        };
        if result.is_err() {
            undo(&mut self.history);
        }
        result
    }

    fn index(&self, id: &str) -> Result<usize, String> {
        self.history
            .items
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| MISSING.into())
    }

    fn timestamp(&self) -> Result<u64, String> {
        let ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| SAVE)?
            .as_millis() as u64;
        // Preserve the order of turns recorded in the same clock tick.
        Ok(self
            .history
            .items
            .front()
            .map_or(ms, |s| ms.max(s.updated.saturating_add(1))))
    }

    pub fn state(&self, query: &str) -> Value {
        let term = prefix(query, 240).trim().to_lowercase();
        let matches = |text: &str| text.to_lowercase().contains(term.as_str());
        let mut items = Vec::new();
        let mut last_used = HashMap::<&str, (u64, usize)>::new();
        for item in &self.history.items {
            let project = item
                .project
                .as_deref()
                .and_then(|p| p.rsplit(['/', '\\']).next());
            let mut found = term.is_empty() || matches(&item.name) || project.is_some_and(matches);
            let mut saved = 0;
            for turn in &item.turns {
                found = found || matches(&turn.question) || matches(&turn.answer);
                saved += usize::from(turn.saved == Some(true));
                // Search and fork timestamps must not affect model recency.
                let order = last_used.len();
                let entry = last_used.entry(&turn.model).or_insert((0, order));
                entry.0 = entry.0.max(turn.time);
            }
            if found {
                items.push(json!({
                    "id": item.id, "name": item.name, "project": project,
                    "updated": item.updated, "pinned": item.pinned, "stage": item.stage,
                    "model": item.model, "total": item.turns.len(), "saved": saved,
                }));
            }
        }
        let mut models: Vec<_> = last_used.into_iter().collect();
        models.sort_unstable_by_key(|&(_, (time, order))| (Reverse(time), order));
        let recent: Vec<_> = models.into_iter().take(5).map(|(id, _)| id).collect();
        let mut state = json!({
            "persistent": self.profile.is_some(), "favorites": self.history.favorites,
            "recentModels": recent, "current": self.selected,
        });
        state["items"] = Value::Array(items);
        state
    }

    pub fn favorite(&mut self, id: &str) -> Result<Value, String> {
        if id.is_empty() || id.len() > 200 {
            return Err(MODEL.into());
        }
        let mut next = self.history.favorites.clone();
        if next.iter().any(|v| v == id) {
            next.retain(|v| v != id);
        } else {
            if next.len() >= 30 {
                return Err("Remove a favorite before adding another.".into());
            }
            next.insert(0, id.to_owned());
        }
        let old = mem::replace(&mut self.history.favorites, next);
        self.commit(|h| h.favorites = old)?;
        Ok(json!(self.history.favorites))
    }

    pub fn saved(&self) -> Value {
        let mut replies = Vec::new();
        for item in &self.history.items {
            for (index, turn) in item.turns.iter().enumerate() {
                if turn.saved == Some(true) {
                    replies.push(json!({
                        "id": item.id, "name": item.name, "index": index,
                        "excerpt": prefix(&turn.answer, 200),
                    }));
                }
            }
        }
        Value::Array(replies)
    }

    pub fn select(&mut self, id: Option<&str>) -> Result<Value, String> {
        let Some(id) = id.filter(|id| !id.is_empty()) else {
            self.selected = None;
            return Ok(json!([]));
        };
        let item = &self.history.items[self.index(id)?];
        let turns = serde_json::to_value(&item.turns).map_err(|_| UNLOCK)?;
        self.selected = Some(item.id.clone());
        Ok(turns)
    }

    pub fn folder(&self) -> Option<&Path> {
        let id = self.current_id()?;
        self.history
            .items
            .iter()
            .find(|s| s.id == id)?
            .root
            .as_deref()
    }

    pub fn current_id(&self) -> Option<&str> {
        self.selected.as_deref()
    }

    pub fn project_roots(&self) -> impl Iterator<Item = (&str, &Path)> {
        self.history
            .items
            .iter()
            .filter_map(|item| Some((item.id.as_str(), item.root.as_deref()?)))
    }

    pub fn folders(&self) -> &Bindings {
        &self.history.folders
    }

    // Detach chats and remove their root in the same transaction, so history
    // cannot bring a forgotten project back on the next login or fork.
    pub fn set_folders(&mut self, next: Bindings, forget: Option<&Path>) -> Result<(), String> {
        let previous = mem::replace(&mut self.history.folders, next);
        let mut detached = Vec::new();
        if let Some(root) = forget {
            for (i, item) in self.history.items.iter_mut().enumerate() {
                if item.root.as_deref() == Some(root) {
                    detached.push((i, item.root.take(), item.project.take()));
                }
            }
        }
        self.commit(|h| {
            h.folders = previous;
            for (i, root, name) in detached {
                h.items[i].root = root;
                h.items[i].project = name;
            }
        })
    }

    pub fn record(
        &mut self,
        input: &Value,
        answer: &str,
        root: Option<&Path>,
        activity: &[Value],
    ) -> Result<usize, String> {
        let mode = match input.get("mode") {
            None => Mode::Chat,
            Some(mode) => Mode::deserialize(mode).map_err(|_| PERSONAL)?,
        };
        if input["direct"] == false
            || input["managed"] == true
            || input["provider"] == "flatclaw"
            || (!input["space"].is_null() && input["space"] != "")
            || (!input["paths"].is_null() && !input["paths"].as_array().is_some_and(Vec::is_empty))
        {
            return Err(PERSONAL.into());
        }
        let origin = self.current_id().map(|id| self.index(id)).transpose()?;
        if let Some(i) = origin {
            if self.history.items[i].root.as_deref().map(Path::as_os_str)
                != root.map(Path::as_os_str)
            {
                return Err("The project changed during this session. Start a new session.".into());
            }
        }
        let text = input["text"].as_str().ok_or("Enter a message.")?;
        let model = input["model"]
            .as_str()
            .filter(|m| !m.is_empty() && m.len() <= 200)
            .ok_or(MODEL)?;
        if text.len().saturating_add(answer.len()) > LIMIT {
            return Err(FULL.into());
        }
        let mut files = Vec::new();
        if let Some(local) = input.get("local") {
            let local = local
                .as_array()
                .filter(|a| a.len() <= 5)
                .ok_or("Attach up to five files per message.")?;
            for file in local {
                let path = file["path"].as_str().ok_or("Invalid attachment name.")?;
                if path.len() > 1024 || path.contains(['/', '\\']) || path.chars().any(|c| c < ' ')
                {
                    return Err("Invalid attachment name.".into());
                }
                files.push(path.to_owned());
            }
        }
        if activity.len() > 16 {
            return Err("Stopped at the limit of 16 project actions.".into());
        }
        let mut steps = Vec::with_capacity(activity.len());
        for step in activity {
            if !matches!(
                step["name"].as_str(),
                Some(
                    "read_file"
                        | "list_files"
                        | "search_files"
                        | "edit_file"
                        | "create_file"
                        // Project tools. Without these a turn that ran one is never saved.
                        | "bash"
                        | "web_search"
                        | "chrome"
                        | "computer_use"
                )
            ) || !matches!(
                step["outcome"].as_str(),
                Some("Completed" | "Declined" | "Failed")
            ) || step["target"].as_str().is_some_and(|s| prefix(s, 900) != s)
            {
                return Err("Invalid project activity.".into());
            }
            let mut step = Activity::deserialize(step).map_err(|_| "Invalid project activity.")?;
            step.protect_root(root);
            steps.push(step);
        }
        let now = self.timestamp()?;
        let mut item = match origin {
            Some(i) => self.history.items.remove(i).ok_or(MISSING)?,
            None => Session {
                id: Uuid::new_v4().to_string(),
                name: prefix(text.trim().split('\n').next().unwrap_or_default(), 90).to_owned(),
                pinned: false,
                project: root
                    .and_then(Path::file_name)
                    .map(|s| s.to_string_lossy().into_owned()),
                root: root.map(Path::to_path_buf),
                stage: "Active".into(),
                turns: Vec::new(),
                model: String::new(),
                updated: 0,
            },
        };
        let index = item.turns.len();
        let previous_model = mem::replace(&mut item.model, model.to_owned());
        let previous_time = mem::replace(&mut item.updated, now);
        item.turns.push(Turn {
            question: text.to_owned(),
            answer: answer.to_owned(),
            model: model.to_owned(),
            mode,
            time: now,
            files,
            activity: steps,
            saved: None,
        });
        self.history.items.push_front(item);
        self.commit(|h| {
            let mut item = h.items.pop_front().expect("just inserted");
            if let Some(i) = origin {
                item.turns.pop();
                item.model = previous_model;
                item.updated = previous_time;
                h.items.insert(i, item);
            }
        })?;
        self.selected = Some(self.history.items[0].id.clone());
        Ok(index)
    }

    pub fn change(&mut self, id: &str, action: &str, value: &Value) -> Result<Value, String> {
        let i = self.index(id)?;
        let item = &mut self.history.items[i];
        match action {
            "rename" => {
                let name = value
                    .as_str()
                    .filter(|s| !s.trim().is_empty() && prefix(s, 90) == *s)
                    .ok_or("Use a title of 1 to 90 characters.")?;
                let old = mem::replace(&mut item.name, name.trim().to_owned());
                self.commit(|h| h.items[i].name = old)?;
            }
            "pin" => {
                let old = item.pinned;
                item.pinned = !old;
                self.commit(|h| h.items[i].pinned = old)?;
            }
            "stage" => {
                let stage = value
                    .as_str()
                    .filter(|s| matches!(*s, "Backlog" | "Active" | "Done"))
                    .ok_or("Choose a board column.")?;
                let old = mem::replace(&mut item.stage, stage.to_owned());
                self.commit(|h| h.items[i].stage = old)?;
            }
            "save" | "fork" => {
                let n = value
                    .as_f64()
                    .filter(|n| n.fract() == 0.0 && *n >= 0.0 && *n < item.turns.len() as f64)
                    .ok_or(REPLY)? as usize;
                if action == "save" {
                    let old = item.turns[n].saved;
                    item.turns[n].saved = Some(!old.unwrap_or(false));
                    self.commit(|h| h.items[i].turns[n].saved = old)?;
                } else {
                    let id = Uuid::new_v4().to_string();
                    let branch = Session {
                        id: id.clone(),
                        name: prefix(&format!("Branch: {}", item.name), 90).to_owned(),
                        pinned: item.pinned,
                        project: item.project.clone(),
                        root: item.root.clone(),
                        stage: "Active".into(),
                        turns: item.turns[..=n].to_vec(),
                        model: item.turns[n].model.clone(),
                        updated: self.timestamp()?,
                    };
                    self.history.items.push_front(branch);
                    self.commit(|h| {
                        h.items.pop_front();
                    })?;
                    return Ok(Value::String(id));
                }
            }
            "delete" => {
                let old = self.history.items.remove(i).ok_or(MISSING)?;
                self.commit(|h| h.items.insert(i, old))?;
                if self.current_id() == Some(id) {
                    self.selected = None;
                }
            }
            _ => return Err("Unknown session action.".into()),
        }
        Ok(Value::Null)
    }

    pub fn markdown(&self, id: &str) -> Result<String, String> {
        let item = &self.history.items[self.index(id)?];
        let mut out = format!("# {}", item.name);
        for turn in &item.turns {
            write!(
                out,
                "\n\n## You\n\n{}\n\n## FlatCoworker ({})\n\n{}",
                turn.question, turn.model, turn.answer
            )
            .map_err(|_| SAVE)?;
        }
        out.push('\n');
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    const PROVIDER: &str = "synthetic";
    const ADDRESS: &str = "https://example.invalid/v1";
    const KEY: &str = "test-only-key";
    const FILE: &str = "history-3313792c69d43f17225c1e6552b61555.bin";

    fn open(dir: &Path) -> Library {
        Library::open(dir, PROVIDER, ADDRESS, KEY).unwrap()
    }

    #[test]
    fn folder_bindings_are_private_scoped_and_authenticated() {
        let dir = tempdir().unwrap();
        let dir = dir.path();
        let account = "a".repeat(64);
        let other = "b".repeat(64);
        let scope = Some((ADDRESS, account.as_str()));
        let (profile, mut folders) = FolderProfile::open(dir, scope).unwrap();
        let folder = crate::folder::Folder::open(dir)
            .unwrap()
            .create_project("Private")
            .unwrap();
        folders.insert("test-team".into(), folder.selection().unwrap());
        profile.save(&folders).unwrap();
        let mut bytes = fs::read(&profile.0.path).unwrap();
        for text in ["Private", "test-team", ADDRESS, &account] {
            assert!(!String::from_utf8_lossy(&bytes).contains(text));
        }
        for different in [
            None,
            Some((ADDRESS, other.as_str())),
            Some(("https://other.invalid", account.as_str())),
        ] {
            assert!(FolderProfile::open(dir, different).unwrap().1.is_empty());
        }
        bytes[0] ^= 1;
        fs::write(&profile.0.path, &bytes).unwrap();
        assert!(FolderProfile::open(dir, scope).is_err());
        assert_eq!(fs::read(&profile.0.path).unwrap(), bytes);
    }

    #[test]
    fn limits_count_escaped_json_bytes_and_utf16_units() {
        // Two quotes, a two-byte character and an escaped newline.
        for body in [None, Some(Zeroizing::new(Vec::new()))] {
            let mut out = BoundedJson { remaining: 6, body };
            serde_json::to_writer(&mut out, "\u{e9}\n").unwrap();
            assert_eq!(out.remaining, 0);
            assert!(out.write_all(b" ").is_err());
        }
        assert_eq!(prefix("x\u{1f30d}y", 2), "x");
        assert_eq!(prefix("x\u{1f30d}y", 3), "x\u{1f30d}");
    }

    #[test]
    fn reads_node_profiles_and_leaves_bad_files_alone() {
        // Node crypto.hkdfSync + createCipheriv, with fixed test IVs. Plaintexts:
        // [] and {"items":[],"favorites":["model-favorite"]}.
        let legacy: &[u8] = &[
            0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 154, 235, 234, 217, 94, 205, 48, 65, 152, 91, 61,
            61, 145, 253, 186, 250, 153, 196,
        ];
        let mut current = [
            12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 249, 146, 81, 11, 219, 8, 56, 124, 24,
            190, 155, 92, 146, 133, 22, 144, 0, 213, 129, 19, 119, 48, 63, 179, 152, 135, 95, 25,
            170, 160, 250, 203, 18, 227, 151, 44, 163, 5, 230, 10, 35, 73, 22, 238, 4, 9, 89, 15,
            228, 173, 247, 67, 54, 17, 9, 69, 72, 114, 44,
        ];
        let dir = tempdir().unwrap();
        let path = dir.path().join(FILE);
        fs::write(&path, legacy).unwrap();
        assert_eq!(open(dir.path()).state("")["favorites"], json!([]));
        fs::write(&path, current).unwrap();
        assert_eq!(
            open(dir.path()).state("")["favorites"],
            json!(["model-favorite"])
        );

        current[32] ^= 1;
        for bytes in [&current[..], &current[..27]] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(
                Library::open(dir.path(), PROVIDER, ADDRESS, KEY)
                    .err()
                    .as_deref(),
                Some(UNLOCK)
            );
            assert_eq!(fs::read(&path).unwrap(), bytes);
        }
        File::create(&path)
            .unwrap()
            .set_len(LIMIT as u64 + 29)
            .unwrap();
        assert!(Library::open(dir.path(), PROVIDER, ADDRESS, KEY).is_err());
    }

    #[test]
    fn encrypted_history_forks_and_keeps_project_metadata_private() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("private-parent").join("Trip");
        let input = json!({
            "text": "Plan the trip", "model": "test", "paths": [], "key": KEY,
            "local": [{"path":"notes.txt", "bytes":"private raw attachment"}],
        });
        let step = json!({"name":"read_file", "target":"notes.txt", "outcome":"Completed",
                          "root":root, "result":"private tool result"});
        let mut lib = open(dir.path());
        lib.favorite("model-favorite").unwrap();
        assert_eq!(
            lib.record(&input, "Visit Florence", Some(&root), &[step])
                .unwrap(),
            0
        );
        let id = lib.current_id().unwrap().to_owned();
        assert!(lib
            .record(&input, "Wrong folder", Some(dir.path()), &[])
            .is_err());
        let next = json!({"text":"Next?", "model":"other", "mode":"plan"});
        let denied = json!({"name":"list_files", "target":root, "outcome":"Declined"});
        assert_eq!(
            lib.record(&next, "Then Rome", Some(&root), &[denied])
                .unwrap(),
            1
        );
        assert!(lib
            .change(&id, "rename", &json!(" Travel "))
            .unwrap()
            .is_null());
        lib.change(&id, "save", &json!(0)).unwrap();
        lib.change(&id, "pin", &Value::Null).unwrap();
        lib.change(&id, "stage", &json!("Done")).unwrap();
        let fork = lib.change(&id, "fork", &json!(0)).unwrap();
        assert_eq!(lib.current_id(), Some(id.as_str()));
        drop(lib);

        let path = dir.path().join(FILE);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        let bytes = fs::read(&path).unwrap();
        for s in [
            "Travel",
            "Florence",
            KEY,
            "model-favorite",
            "private-parent",
        ] {
            assert!(!String::from_utf8_lossy(&bytes).contains(s));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(path.metadata().unwrap().permissions().mode() & 0o077, 0);
        }
        for (provider, address, key) in [
            (PROVIDER, ADDRESS, "another"),
            (PROVIDER, "https://other.invalid", KEY),
            ("custom", ADDRESS, KEY),
        ] {
            let mut isolated = Library::open(dir.path(), provider, address, key).unwrap();
            assert_eq!(isolated.state("")["favorites"], json!([]));
            assert!(isolated.select(Some(&id)).is_err());
        }

        let mut lib = open(dir.path());
        assert_eq!(lib.current_id(), None);
        let state = lib.state(" TRIP ");
        assert_eq!(state["persistent"], true);
        assert_eq!(state["favorites"], json!(["model-favorite"]));
        assert_eq!(state["items"][0]["name"], "Branch: Travel");
        assert_eq!(state["items"][0]["stage"], "Active");
        assert_eq!(state["items"][0]["model"], "test");
        assert_eq!(state["items"][1]["project"], "Trip");
        assert_eq!(state["items"][1]["pinned"], true);
        assert_eq!(state["items"][1]["stage"], "Done");
        assert_eq!(state["items"][1]["saved"], 1);
        assert_eq!(lib.state("ROME")["items"].as_array().unwrap().len(), 1);
        assert_eq!(
            lib.saved(),
            json!([
                {"id":fork, "name":"Branch: Travel", "index":0, "excerpt":"Visit Florence"},
                {"id":id, "name":"Travel", "index":0, "excerpt":"Visit Florence"}
            ])
        );
        let branch = fork.as_str().unwrap();
        assert_eq!(
            lib.select(Some(branch)).unwrap().as_array().unwrap().len(),
            1
        );
        assert_eq!(lib.folder(), Some(root.as_path()));
        assert_eq!(lib.markdown(branch).unwrap(),
            "# Branch: Travel\n\n## You\n\nPlan the trip\n\n## FlatCoworker (test)\n\nVisit Florence\n");
        let turns = lib.select(Some(&id)).unwrap();
        assert_eq!(turns.as_array().unwrap().len(), 2);
        assert_eq!(turns[0]["mode"], "chat");
        assert_eq!(turns[0]["files"], json!(["notes.txt"]));
        assert_eq!(
            turns[0]["activity"],
            json!([{"name":"read_file","target":"notes.txt","outcome":"Completed"}])
        );
        assert_eq!(turns[1]["activity"][0]["target"], "");
        assert!(!state.to_string().contains("private-parent"));
        assert!(!turns.to_string().contains("private-parent"));
        let stored = serde_json::to_string(&lib.history).unwrap();
        for s in [
            KEY,
            "bytes",
            "private raw attachment",
            "private tool result",
        ] {
            assert!(!stored.contains(s));
        }
        lib.change(&id, "delete", &Value::Null).unwrap();
        assert_eq!(lib.current_id(), None);
        assert_eq!(lib.folder(), None);
        assert_eq!(lib.favorite("model-favorite").unwrap(), json!([]));
        assert_eq!(
            open(dir.path()).state("")["items"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn recency_uses_turn_times_not_search_favorites_or_branch_order() {
        let dir = tempdir().unwrap();
        let mut lib = open(dir.path());
        let input = |model: &str| json!({"text":"Plan", "model":model});
        for model in ["first", "second", "third", "fourth", "fifth", "sixth"] {
            lib.record(&input(model), "Reply", None, &[]).unwrap();
        }
        let id = lib.current_id().unwrap().to_owned();
        lib.select(None).unwrap();
        lib.record(&input("other"), "Reply", None, &[]).unwrap();
        lib.select(Some(&id)).unwrap();
        lib.record(&input("second"), "Reply", None, &[]).unwrap();
        lib.change(&id, "fork", &json!(0)).unwrap();
        lib.favorite("first").unwrap();
        let state = open(dir.path()).state("unmatched");
        assert_eq!(state["items"], json!([]));
        assert_eq!(
            state["recentModels"],
            json!(["second", "other", "sixth", "fifth", "fourth"])
        );
    }

    #[test]
    fn keyless_is_memory_only_and_retains_all_turns() {
        let dir = tempdir().unwrap();
        let mut lib = Library::open(dir.path(), PROVIDER, ADDRESS, "").unwrap();
        for n in 0..24 {
            let input = json!({"text":"  First line\nMore", "model":"test"});
            assert_eq!(
                lib.record(&input, &format!("answer {n}"), None, &[])
                    .unwrap(),
                n
            );
        }
        let id = lib.current_id().unwrap().to_owned();
        assert_eq!(lib.state("")["persistent"], false);
        assert_eq!(lib.state("")["items"][0]["name"], "First line");
        assert!(lib.select(Some("missing")).is_err());
        assert_eq!(lib.current_id(), Some(id.as_str()));
        assert_eq!(lib.select(None).unwrap(), json!([]));
        let turns = lib.select(Some(&id)).unwrap();
        assert_eq!(turns[23]["answer"], "answer 23");
        assert_eq!(turns[0]["answer"], "answer 0");
        for n in 0..30 {
            lib.favorite(&format!("m{n}")).unwrap();
        }
        assert!(lib.favorite("extra").is_err());
        assert_eq!(lib.favorite("m29").unwrap()[0], "m28");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn invalid_actions_and_failed_replacements_leave_selection_and_data_intact() {
        let dir = tempdir().unwrap();
        assert!(Library::open(dir.path(), "flatclaw", ADDRESS, KEY).is_err());
        assert!(Library::open(dir.path(), PROVIDER, ADDRESS, "flatcode_device").is_err());
        let mut lib = open(dir.path());
        let input = json!({"text":"Hello", "model":"one"});
        let mut managed = input.clone();
        managed["space"] = json!("shared");
        assert!(lib.record(&managed, "No", None, &[]).is_err());
        managed["space"] = Value::Null;
        managed["mode"] = json!("managed");
        assert!(lib.record(&managed, "No", None, &[]).is_err());
        assert_eq!(lib.current_id(), None);
        lib.record(&input, "Reply", None, &[]).unwrap();
        let id = lib.current_id().unwrap().to_owned();
        lib.select(None).unwrap();
        lib.record(&input, "Second", None, &[]).unwrap();
        lib.select(Some(&id)).unwrap();
        let before = lib.state("");
        for (action, value) in [
            ("rename", json!(" ")),
            ("rename", json!("\u{1f30d}".repeat(46))),
            ("stage", json!("Other")),
            ("save", json!(0.5)),
            ("fork", json!(1)),
        ] {
            assert!(lib.change(&id, action, &value).is_err());
        }
        let file = dir.path().join(FILE);
        fs::rename(&file, dir.path().join("original")).unwrap();
        fs::create_dir(&file).unwrap(); // Force atomic replacement to fail, even as root.
        assert_eq!(
            lib.record(&input, "Never saved", None, &[]).unwrap_err(),
            SAVE
        );
        assert_eq!(lib.favorite("m").unwrap_err(), SAVE);
        for action in ["save", "pin", "fork", "delete"] {
            assert_eq!(lib.change(&id, action, &json!(0)).unwrap_err(), SAVE);
        }
        assert_eq!(lib.state(""), before);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }
}
