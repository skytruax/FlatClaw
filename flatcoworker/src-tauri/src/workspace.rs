use crate::{
    changes,
    client::{valid_model, Client},
    credentials,
    folder::Folder,
    library::Library,
    managed::ManagedSessions,
    notify,
    turn::Turn,
    Reply,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::WebviewWindow;

pub struct Workspace {
    dir: PathBuf,
    pub client: Option<Client>,
    pub library: Option<Library>,
    pub folder: Option<Folder>,
    pub undo: Option<Value>,
    pub history: Vec<Value>,
    pub managed: ManagedSessions,
    projects: HashMap<PathBuf, Project>,
    pub turn: Option<Turn>,
}

pub async fn blocking<T: Send + 'static>(
    op: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(op)
        .await
        .map_err(|_| "Local operation interrupted.")?
}

pub fn string(v: &Value) -> Result<&str, String> {
    v.as_str().ok_or_else(|| "Missing or invalid value.".into())
}

struct Project {
    id: String,
    folder: Option<Folder>,
}

impl Default for Project {
    fn default() -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            folder: None,
        }
    }
}

pub fn context(turns: &[Value]) -> Vec<Value> {
    turns
        .iter()
        .skip(turns.len().saturating_sub(20))
        .map(|t| json!({"question":t["question"],"answer":t["answer"]}))
        .collect()
}

fn save_copy(path: &Path, data: &[u8]) -> Reply {
    let error = "Choose a new file name in a writable folder.";
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(error)?).map_err(|_| error)?;
    file.write_all(data).map_err(|_| error)?;
    file.persist_noclobber(path).map_err(|_| error)?;
    Ok(json!(true))
}

impl Workspace {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            client: None,
            library: None,
            folder: None,
            undo: None,
            history: Vec::new(),
            managed: ManagedSessions::default(),
            projects: HashMap::new(),
            turn: None,
        }
    }

    pub fn gateway(&self) -> Result<&Client, String> {
        self.client
            .as_ref()
            .filter(|c| c.managed())
            .ok_or_else(|| "Connect to FlatClaw Gateway first.".into())
    }

    pub fn active(&self, space: &str) -> Result<&Client, String> {
        let api = self.gateway()?;
        if api.space() != Some(space) {
            return Err("Choose an assigned workspace first.".into());
        }
        self.managed.turns(space, &Value::Null)?;
        Ok(api)
    }

    fn clear(&mut self) -> Reply {
        self.turn = None;
        self.undo = None;
        self.history.clear();
        if let Some(lib) = &mut self.library {
            lib.select(None)?;
        }
        Ok(Value::Null)
    }

    pub async fn assignments(&mut self, window: &WebviewWindow) -> Reply {
        let spaces = self.gateway()?.spaces().await;
        let removed = self.managed.assign(spaces.as_ref().unwrap_or(&Value::Null));
        self.removed(window, removed)?;
        spaces
    }

    fn removed(&mut self, window: &WebviewWindow, removed: Vec<String>) -> Result<(), String> {
        if !removed.is_empty() {
            let api = self.client.as_mut().ok_or("Not connected.")?;
            if api
                .space()
                .is_some_and(|space| removed.iter().any(|id| id == space))
            {
                api.clear_policy();
                self.turn = None;
            }
            notify(
                window,
                json!({"removedSpaces":removed, "connection":api.view["connection"]}),
            )?;
        }
        Ok(())
    }

    pub async fn policy(&mut self, window: &WebviewWindow, space: &str) -> Result<bool, String> {
        self.assignments(window).await?;
        self.managed.turns(space, &Value::Null)?;
        let api = self.client.as_mut().ok_or("Not connected.")?;
        match api.refresh_for(Some(space)).await {
            Ok(changed) => Ok(changed),
            Err(e) if e == "revoked" => Err(e),
            Err(e) => {
                self.managed.remove(space);
                self.removed(window, vec![space.to_owned()])?;
                if e == "policy" {
                    return Err(
                        "Access to this workspace was denied. Refresh your projects.".into(),
                    );
                }
                Err(e)
            }
        }
    }

    pub async fn check_policy(
        &mut self,
        window: &WebviewWindow,
        space: &str,
    ) -> Result<bool, String> {
        self.active(space)?;
        let changed = self.policy(window, space).await?;
        if changed {
            notify(window, json!({"session": self.active(space)?.view}))?;
        }
        Ok(changed)
    }

    // The renderer can reopen a picker selection or a root from this unlocked
    // library. It cannot supply a path. Keep the original directory handle pinned.
    fn register(&mut self, folder: Folder) -> String {
        let entry = self.projects.entry(folder.root().to_owned()).or_default();
        entry.folder = Some(folder);
        entry.id.clone()
    }

    fn open_local(&mut self, project: &Value, session: &Value) -> Reply {
        let mut unavailable = false;
        let folder = if project.is_null() {
            None
        } else if self.folder.as_ref().is_some_and(|f| {
            self.projects
                .get(f.root())
                .is_some_and(|p| p.id == *project)
        }) {
            let current = self.folder.as_ref().expect("selected folder");
            current.validate()?;
            Some(current.clone())
        } else {
            let (root, entry) = self
                .projects
                .iter_mut()
                .find(|(_, p)| p.id == *project)
                .ok_or("Select a project from this workspace.")?;
            let opened = match &entry.folder {
                Some(folder) => folder.validate().map(|()| folder.clone()),
                None => Folder::open(root).and_then(|folder| {
                    if folder.root() == root {
                        Ok(folder)
                    } else {
                        Err("Project folder changed.".into())
                    }
                }),
            };
            match opened {
                Ok(folder) => {
                    entry.folder = Some(folder.clone());
                    Some(folder)
                }
                Err(_) if !session.is_null() => {
                    unavailable = true;
                    None
                }
                Err(e) => return Err(e),
            }
        };
        let turns = if session.is_null() {
            self.clear()?;
            json!([])
        } else {
            let lib = self
                .library
                .as_mut()
                .ok_or("No personal history available.")?;
            let id = string(session)?;
            let expected = lib
                .project_roots()
                .find(|(key, _)| *key == id)
                .and_then(|(_, root)| self.projects.get(root))
                .map(|p| p.id.as_str());
            if expected != project.as_str() {
                return Err("This session belongs to another project.".into());
            }
            let turns = lib.select(Some(id))?;
            let entries = turns.as_array().ok_or("Cannot read this session.")?;
            if let Some(model) = entries.last().and_then(|t| t["model"].as_str()) {
                self.client
                    .as_mut()
                    .ok_or("Connect to a personal provider first.")?
                    .model(model)?;
            }
            self.history = context(entries);
            self.undo = None;
            turns
        };
        self.folder = folder;
        Ok(
            json!({"turns":turns, "session":self.client.as_ref().map(|c| &c.view),
            "git":self.folder.as_ref().is_some_and(changes::available), "unavailable":unavailable}),
        )
    }

    async fn disconnect(&mut self, window: &WebviewWindow, reason: &str) -> Reply {
        *self = Self::new(self.dir.clone());
        // Clear the view immediately, but always revoke opt-in even if the window closed.
        let reset = notify(window, json!({"signedOut":true,"reason":reason}));
        let dir = self.dir.clone();
        let cleanup = blocking(move || credentials::clear(&dir)).await;
        reset?;
        if let Err(message) = cleanup {
            // The request that triggered revocation belongs to the previous session.
            notify(window, json!({"credentialWarning": message}))?;
        }
        Ok(Value::Null)
    }

    pub async fn check(&mut self, window: &WebviewWindow, result: Reply) -> Reply {
        match result.as_ref().err().map(String::as_str) {
            Some("revoked") => {
                let reason =
                    "This device was revoked or needs an update. Connect with a new device token.";
                self.disconnect(window, reason).await?;
                Err(reason.into())
            }
            Some("policy") => {
                if let Some(space) = self
                    .client
                    .as_ref()
                    .and_then(Client::space)
                    .map(str::to_owned)
                {
                    self.managed.remove(&space);
                    self.removed(window, vec![space])?;
                }
                Err(
                    "Your company policy does not allow that action. Check the current assignment."
                        .into(),
                )
            }
            _ => result,
        }
    }

    async fn connect(&mut self, login: &Value, restore: bool) -> Reply {
        let mut api = Client::new(login)?;
        if api.managed() {
            api.refresh().await?;
        }
        let dir = self.dir.clone();
        let remember = login["remember"] == true;
        let (api,library) = blocking(move || {
            let library = if api.managed() { None } else {
                Some(Library::open(&dir, &api.provider, &api.address, api.key())?)
            };
            let saved = if restore { true } else if remember {
                let mut data = json!({"provider":api.provider,"address":api.address,"key":api.key(),"model":api.view["model"]});
                if api.managed() { data["device"] = json!(api.device()); }
                match credentials::save(&dir, &data) {
                    Ok(()) => true,
                    Err(e) => { api.view["notice"] = json!(e); false }
                }
            } else { credentials::clear(&dir)?; false };
            api.view["remembered"] = json!(saved);
            Ok((api, library))
        }).await?;
        self.clear()?;
        self.managed = ManagedSessions::default();
        if api.managed() {
            self.folder = None;
            self.projects.clear();
        } else {
            if self.client.is_some() {
                self.projects
                    .retain(|root, _| self.folder.as_ref().is_some_and(|f| f.root() == root));
            }
            if let Some(lib) = &library {
                for (_, root) in lib.project_roots() {
                    self.projects.entry(root.to_owned()).or_default();
                }
            }
        }
        let view = api.view.clone();
        self.library = library;
        self.client = Some(api);
        Ok(view)
    }

    pub async fn command(&mut self, window: &WebviewWindow, action: &str, args: Value) -> Reply {
        let a = &args[0];
        let b = &args[1];
        let c = &args[2];
        if action == "abort" {
            if self.turn.as_ref().is_some_and(|turn| *a == turn.id) {
                self.turn = None;
            }
            return Ok(Value::Null);
        }
        // Explicit refresh or navigation invalidates even an unchanged ETag.
        // Internal policy checks during a turn are handled separately.
        if matches!(action, "spaces" | "refreshPolicy" | "openManagedSession")
            && self.client.as_ref().is_some_and(Client::managed)
        {
            self.turn = None;
        }
        if self.turn.is_some()
            && !matches!(
                action,
                "appearance" | "disconnect" | "library" | "readFile" | "browse"
            )
        {
            return Err("Wait for the reply or stop it first.".into());
        }
        match action {
            "appearance" => {
                let file = self.dir.join("appearance.txt");
                if a.is_null() {
                    return match fs::read_to_string(file) {
                        Ok(value) if matches!(value.trim(), "light" | "dark" | "system") => {
                            Ok(json!(value.trim()))
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!("system")),
                        _ => Err("Could not restore the saved theme.".into()),
                    };
                }
                let name = string(a)?;
                if !matches!(name, "light" | "dark" | "system") {
                    return Err("Unknown theme.".into());
                }
                fs::write(file, name).map_err(|_| "Could not save theme.")?;
                return Ok(a.clone());
            }
            "resume" => {
                if let Some(api) = &self.client {
                    return Ok(api.view.clone());
                }
                let dir = self.dir.clone();
                return match blocking(move || credentials::load(&dir)).await? {
                    Some(login) => self.connect(&login, true).await,
                    None => Ok(Value::Null),
                };
            }
            "connect" if self.client.is_none() => return self.connect(a, false).await,
            "disconnect" => return self.disconnect(window, "").await,
            "spaces" => return self.assignments(window).await,
            "managedSessions" => {
                self.active(string(a)?)?;
                return self
                    .managed
                    .list(string(a)?, b.as_str().unwrap_or_default());
            }
            "openManagedSession" => {
                let space = string(a)?;
                // Never switch the policy if the requested conversation belongs elsewhere.
                self.managed.turns(space, b)?;
                self.policy(window, space).await?;
                return Ok(
                    json!({"turns":self.managed.turns(space, b)?, "session":self.active(space)?.view}),
                );
            }
            "files" => return self.active(string(a)?)?.files(string(a)?, string(b)?).await,
            "refreshPolicy" => {
                let space = string(a)?;
                self.active(space)?;
                self.policy(window, space).await?;
                return Ok(self.active(space)?.view.clone());
            }
            "save" => {
                let space = string(a)?;
                self.active(space)?;
                let path = string(b)?;
                let name = path
                    .rsplit('/')
                    .next()
                    .unwrap_or_default()
                    .replace(['<', '>', ':', '"', '\\', '|', '?', '*'], "_");
                let Some(file) = rfd::AsyncFileDialog::new()
                    .set_title("Save a copy")
                    .set_file_name(name)
                    .save_file()
                    .await
                else {
                    return Ok(json!(false));
                };
                self.check_policy(window, space).await?;
                let bytes = self
                    .active(space)?
                    .download(space, path, 50 * 1024 * 1024)
                    .await?;
                return blocking(move || save_copy(file.path(), &bytes)).await;
            }
            _ => (),
        }
        if self.client.as_ref().is_some_and(Client::managed) {
            return Err(
                "Personal files and history are unavailable in a managed workspace.".into(),
            );
        }
        match action {
            "pickFolder" => {
                let Some(handle) = rfd::AsyncFileDialog::new()
                    .set_title("Choose a project folder")
                    .pick_folder()
                    .await
                else {
                    return Ok(Value::Null);
                };
                let next = blocking(move || Folder::open(handle.path())).await?;
                return Ok(json!(self.register(next)));
            }
            "projects" => {
                let mut projects: Vec<_> = self.projects.iter().map(|(root, p)| {
                    json!({"id":p.id, "name":root.file_name().map(|s| s.to_string_lossy())})
                }).collect();
                projects.sort_by(|a, b| {
                    a["name"]
                        .as_str()
                        .cmp(&b["name"].as_str())
                        .then(a["id"].as_str().cmp(&b["id"].as_str()))
                });
                return Ok(Value::Array(projects));
            }
            "openLocal" => return self.open_local(a, b),
            "browse" | "readFile" | "findFiles" | "changes" | "saveFile" | "undoEdit" => {
                let folder = self.folder.clone().ok_or("Open a folder first.")?;
                let action = action.to_owned();
                let undo = self.undo.clone();
                let restoring = action == "undoEdit";
                let result = blocking(move || {
                    let path = args[0].as_str().unwrap_or_default();
                    match action.as_str() {
                        "browse" => folder.list(path),
                        "readFile" => folder.read(path),
                        "findFiles" => folder.search(path),
                        "changes" => changes::review(&folder, args[0].as_str()),
                        "saveFile" => folder.write(path, string(&args[1])?, args[2].as_str()),
                        "undoEdit" => {
                            let edit = undo.ok_or("No edit to undo.")?;
                            folder.write(
                                string(&edit["path"])?,
                                string(&edit["text"])?,
                                Some(string(&edit["version"])?),
                            )
                        }
                        _ => unreachable!(),
                    }
                })
                .await?;
                if restoring {
                    self.undo = None;
                }
                return Ok(result);
            }
            _ => (),
        }
        let api = self
            .client
            .as_mut()
            .ok_or("Connect to a personal provider first.")?;
        let lib = self
            .library
            .as_mut()
            .ok_or("No personal history available.")?;
        match action {
            "updateKey" => {
                let login = json!({"provider":api.provider,"address":api.address,"model":api.view["model"],"key":a,"remember":b});
                self.connect(&login, false).await
            }
            "models" => api.models().await,
            "model" => api.model(string(a)?),
            "favorite" if valid_model(string(a)?) => lib.favorite(string(a)?),
            "library" => {
                let mut state = lib.state(a.as_str().unwrap_or_default());
                let roots: HashMap<_, _> = lib.project_roots().collect();
                for item in state["items"]
                    .as_array_mut()
                    .ok_or("Cannot list sessions.")?
                {
                    let project = roots
                        .get(string(&item["id"])?)
                        .and_then(|root| self.projects.get(*root));
                    item["projectId"] = json!(project.map(|p| &p.id));
                }
                Ok(state)
            }
            "savedReplies" => Ok(lib.saved()),
            "sessionAction" => {
                let current = lib.current_id() == a.as_str();
                let result = lib.change(string(a)?, string(b)?, c)?;
                if current && b == "delete" {
                    self.clear()?;
                }
                Ok(result)
            }
            "exportSession" => {
                let data = lib.markdown(string(a)?)?;
                let Some(file) = rfd::AsyncFileDialog::new()
                    .set_title("Export a plain-text copy")
                    .set_file_name("Conversation.md")
                    .save_file()
                    .await
                else {
                    return Ok(json!(false));
                };
                blocking(move || save_copy(file.path(), data.as_bytes())).await
            }
            _ => Err("Unknown workspace command.".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_named_project_roots_are_distinct_and_paths_are_not_ids() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(dir.path().into());
        let first = dir.path().join("first/Notes");
        let second = dir.path().join("second/Notes");
        fs::create_dir_all(&first).unwrap();
        fs::create_dir_all(&second).unwrap();
        let first = Folder::open(&first).unwrap();
        let id = json!(ws.register(first.clone()));
        let other = json!(ws.register(Folder::open(&second).unwrap()));
        assert_ne!(id, other);
        assert_eq!(id, ws.register(first.clone()));
        assert!(ws.open_local(&json!(second), &Value::Null).is_err());
        let mut lib = Library::open(dir.path(), "custom", "http://127.0.0.1/v1", "").unwrap();
        lib.record(
            &json!({"text":"Hello", "model":"fixture"}),
            "Reply",
            Some(first.root()),
            &[],
        )
        .unwrap();
        let session = json!(lib.current_id());
        ws.library = Some(lib);
        ws.client = Some(Client::new(&json!({"provider":"custom", "address":"http://127.0.0.1/v1", "key":"", "model":"fixture"})).unwrap());
        assert!(ws.open_local(&other, &session).is_err());
        assert!(ws.open_local(&Value::Null, &session).is_err());
        ws.open_local(&id, &session).unwrap();
        assert_eq!(ws.history[0]["answer"], "Reply");
        assert_eq!(ws.folder.as_ref().unwrap().root(), first.root());
        ws.open_local(&other, &Value::Null).unwrap();
        assert!(ws.history.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn replacement_directory_is_not_the_original_project() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(dir.path().into());
        let root = dir.path().join("Notes");
        fs::create_dir(&root).unwrap();
        let id = json!(ws.register(Folder::open(&root).unwrap()));
        fs::rename(&root, dir.path().join("old")).unwrap();
        fs::create_dir(&root).unwrap();
        assert!(ws.open_local(&id, &Value::Null).is_err());
        assert!(ws.folder.is_none());
    }
}
