use crate::{
    changes,
    client::{local_project, valid_model, Client, FileConsent},
    credentials,
    folder::{Folder, Selection},
    library::{Bindings, FolderProfile, Library},
    managed::ManagedSessions,
    notify,
    turn::Turn,
    Reply,
};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::WebviewWindow;

pub struct Workspace {
    dir: PathBuf,
    pub portal: crate::approvals::Portal,
    pub client: Option<Client>,
    pub library: Option<Library>,
    pub folder: Option<Folder>,
    pub undo: Option<Value>,
    pub history: Vec<Value>,
    pub managed: ManagedSessions,
    // Bindings are private to this profile. Only revalidated selections get a
    // live handle; neither the bindings nor the paths are sent to the Gateway.
    folder_profile: Option<FolderProfile>,
    bindings: Bindings,
    linked: HashMap<String, Folder>,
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

fn project_for_root<'a>(bindings: &'a Bindings, root: &Path) -> Option<&'a str> {
    bindings
        .iter()
        .find(|(_, selection)| selection.root == root)
        .map(|(id, _)| id.as_str())
}

const SWITCH_BEFORE_RELINK: &str =
    "Switch to Chat or another project before reconnecting this folder.";

pub fn context(turns: &[Value]) -> Vec<Value> {
    let mut recent: Vec<_> = turns
        .iter()
        .rev()
        .filter(|t| t["statusOnly"] != true)
        .take(20)
        .map(|t| json!({"question":t["question"],"answer":t["answer"]}))
        .collect();
    recent.reverse();
    recent
}

pub(crate) fn save_copy(path: &Path, data: &[u8]) -> Reply {
    let error = "Choose a new file name in a writable folder.";
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(error)?).map_err(|_| error)?;
    file.write_all(data).map_err(|_| error)?;
    file.persist_noclobber(path).map_err(|_| error)?;
    Ok(json!(true))
}

fn read_file(folder: &Folder, path: &str) -> Reply {
    if crate::document::is_pdf(path) {
        return Ok(json!({"path":path,"text":folder.read_pdf(path)?,"readOnly":true}));
    }
    folder.read(path)
}

pub(crate) async fn choose_file<
    F: std::future::Future<Output = Option<rfd::FileHandle>> + Send + 'static,
>(
    window: &WebviewWindow,
    open: impl FnOnce(rfd::AsyncFileDialog) -> F + Send + 'static,
) -> Result<Option<rfd::FileHandle>, String> {
    let dialog = crate::on_ui(window, move |main| {
        open(rfd::AsyncFileDialog::new().set_parent(&main))
    })
    .await?;
    Ok(dialog.await)
}

async fn pick_folder(window: &WebviewWindow, create: bool) -> Result<Option<Folder>, String> {
    let title = if create {
        "Choose a parent folder"
    } else {
        "Choose a project folder"
    };
    let Some(handle) = choose_file(window, move |d| d.set_title(title).pick_folder()).await? else {
        return Ok(None);
    };
    blocking(move || Folder::from_picker(handle.path()))
        .await
        .map(Some)
}

async fn pick_project(
    window: &WebviewWindow,
    name: &Value,
    bindings: &Bindings,
) -> Result<Option<Folder>, String> {
    let Some(parent) = pick_folder(window, !name.is_null()).await? else {
        return Ok(None);
    };
    if name.is_null() {
        return Ok(Some(parent));
    }
    let name = string(name)?.to_owned();
    // History is indexed by root. A newly created directory must never
    // inherit an unavailable project's conversations or drafts.
    if project_for_root(bindings, &parent.root().join(&name)).is_some() {
        return Err(
            "That location is already linked. Choose another name or forget the old folder first."
                .into(),
        );
    }
    blocking(move || parent.create_project(&name))
        .await
        .map(Some)
}

impl Workspace {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            portal: crate::approvals::Portal::default(),
            client: None,
            library: None,
            folder: None,
            undo: None,
            history: Vec::new(),
            managed: ManagedSessions::default(),
            folder_profile: None,
            bindings: Bindings::new(),
            linked: HashMap::new(),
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

    pub fn local_folder(&self) -> Option<&Folder> {
        match self.client.as_ref().filter(|api| api.managed()) {
            Some(api) => self.linked.get(api.space()?),
            None => self.folder.as_ref(),
        }
    }

    pub fn project_id(&self) -> Option<&str> {
        let folder = self.local_folder()?;
        match self.client.as_ref().filter(|api| api.managed()) {
            Some(api) => api.space(),
            None => project_for_root(&self.bindings, folder.root()),
        }
    }

    // A missing or unavailable project is never a request for a scratch space.
    // Keep the Chat grant separate from every picker-backed project ID.
    fn consent_scope<'a>(&self, requested: &'a Value) -> Result<(&'a str, bool), String> {
        let api = self.client.as_ref().ok_or("Not connected.")?;
        if self.local_folder().is_some() {
            let id = string(requested)?;
            if self.project_id() == Some(id) && !(api.managed() && id == "personal") {
                return Ok((id, false));
            }
        } else if api.managed() && api.space() == Some("personal") && requested == "personal" {
            return Ok(("personal", true));
        } else if !api.managed()
            && requested.is_null()
            && self
                .library
                .as_ref()
                .is_some_and(|lib| lib.folder().is_none())
        {
            return Ok(("", true));
        }
        Err("Choose the current project.".into())
    }

    fn load_offline(&mut self) -> Result<(), String> {
        if self.client.is_none() && self.folder_profile.is_none() {
            let (profile, bindings) = FolderProfile::open(&self.dir, None)?;
            self.folder_profile = Some(profile);
            self.bindings = bindings;
        }
        Ok(())
    }

    fn commit_bindings(&mut self, next: Bindings, forget: Option<&Path>) -> Result<(), String> {
        if let Some(lib) = &mut self.library {
            lib.set_folders(next.clone(), forget)?;
        } else if let Some(profile) = &self.folder_profile {
            profile.save(&next)?;
        }
        self.bindings = next;
        Ok(())
    }

    fn bind(&mut self, id: String, folder: Folder) -> Result<String, String> {
        let mut next = self.bindings.clone();
        next.insert(id.clone(), folder.selection()?);
        self.commit_bindings(next, None)?;
        self.linked.insert(id.clone(), folder);
        Ok(id)
    }

    fn reopen(&mut self, id: &str) -> Result<Folder, String> {
        if let Some(folder) = self.linked.get(id) {
            folder.validate()?;
            return Ok(folder.clone());
        }
        let folder = self
            .bindings
            .get(id)
            .ok_or("Select a project from this workspace.")?
            .reopen()?;
        self.linked.insert(id.to_owned(), folder.clone());
        Ok(folder)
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

    async fn assignments(&mut self, window: &WebviewWindow, inspect: bool) -> Reply {
        // A listing that failed says nothing about what is assigned. A lost
        // connection, a timeout or a server error must leave every project,
        // conversation, draft and folder link in place and only be reported.
        let spaces = self
            .gateway()?
            .spaces()
            .await
            .and_then(|list| self.project_spaces(list, inspect))?;
        let destination = self
            .gateway()?
            .space()
            .and_then(|id| self.managed.write_destination(id))
            .map(str::to_owned);
        let removed = self.managed.assign(&spaces);
        self.removed(window, removed)?;
        // File grants can change independently of the /session validator.
        if let Some(space) = self.gateway()?.space() {
            if destination.as_deref() != self.managed.write_destination(space) {
                let files = spaces
                    .as_array()
                    .and_then(|list| list.iter().find(|entry| entry["id"] == space))
                    .map(|entry| &entry["files"]);
                let event = json!({"connection":self.gateway()?.view["connection"],"project":space,"files":files,"fileAccessChanged":true});
                self.client
                    .as_mut()
                    .ok_or("Not connected.")?
                    .set_file_consent(FileConsent::default());
                notify(window, event)?;
            }
        }
        Ok(spaces)
    }

    // Internal policy checks must not probe every unrelated project directory
    // on every model request. Inspect links only for an explicit list or pick.
    fn project_spaces(&mut self, mut list: Value, inspect: bool) -> Reply {
        let spaces = list.as_array_mut().ok_or("Invalid workspace list.")?;
        let mut personal = false;
        for entry in spaces.iter_mut() {
            let id = string(&entry["id"])?;
            if id == "personal" {
                personal = true;
                entry["name"] = json!("Chat");
            } else if inspect {
                let saved = self.bindings.contains_key(id);
                let linked = saved && self.reopen(id).is_ok();
                entry["linked"] = json!(linked);
                if saved && !linked {
                    entry["unavailable"] = json!(true);
                }
            }
        }
        // Revoking personal access drops all derived capabilities and their
        // conversation histories through the same removal path as a team.
        if personal {
            spaces.extend(self.local_projects(true, inspect));
        }
        Ok(list)
    }

    fn local_projects(&mut self, managed: bool, inspect: bool) -> Vec<Value> {
        let ids: Vec<_> = self
            .bindings
            .keys()
            .filter(|id| !managed || local_project(id))
            .cloned()
            .collect();
        let mut projects = Vec::new();
        for id in ids {
            let name = self.bindings[&id].root.file_name().and_then(|s| s.to_str());
            let mut item = json!({"id":id, "name":name});
            if managed {
                item["kind"] = json!("local");
            }
            if inspect && self.reopen(&id).is_err() {
                item["unavailable"] = json!(true);
            }
            projects.push(item);
        }
        projects.sort_by(|a, b| {
            a["name"]
                .as_str()
                .cmp(&b["name"].as_str())
                .then(a["id"].as_str().cmp(&b["id"].as_str()))
        });
        projects
    }

    fn link_project(&mut self, team: Option<&str>, folder: Folder, name: Option<&str>) -> Reply {
        self.managed
            .turns(team.unwrap_or("personal"), &Value::Null)?;
        let active = self.client.as_ref().and_then(Client::space);
        if let Some(id) = team {
            // An invalid cached handle is not a working link. Don't retarget
            // an open editor, pending undo or live file approvals in place.
            if id == "personal"
                || local_project(id)
                || self.linked.get(id).is_some_and(|f| f.validate().is_ok())
            {
                return Err("Select an unlinked team project.".into());
            }
            if active == Some(id) {
                return Err(SWITCH_BEFORE_RELINK.into());
            }
        }
        let path = name.map(|name| folder.root().join(name));
        let root = path.as_deref().unwrap_or(folder.root());
        let selected = name.is_none().then(|| folder.selection()).transpose()?;
        let mut replacing = team.map(str::to_owned);
        for (id, other) in &self.bindings {
            if team == Some(id.as_str()) {
                continue;
            }
            // Match a moved local folder by directory identity, never by name.
            if let Some(selected) = &selected {
                let mut original = other.clone();
                original.root = selected.root.clone();
                if original == *selected {
                    if team.is_some() || !local_project(id) {
                        return Err("Choose a folder separate from your other projects.".into());
                    }
                    if other.root == root {
                        return Ok(json!(id));
                    }
                    if active == Some(id.as_str()) {
                        return Err(SWITCH_BEFORE_RELINK.into());
                    }
                    replacing = Some(id.clone());
                    continue;
                }
            }
            if root.starts_with(&other.root) || other.root.starts_with(root) {
                return Err("Choose a folder separate from your other projects.".into());
            }
        }
        let folder = match name {
            Some(name) => folder.create_project(name)?,
            None => folder,
        };
        let id = replacing.unwrap_or_else(|| format!("local:{}", uuid::Uuid::new_v4().simple()));
        self.bind(id, folder).map(Value::String)
    }

    fn revoke_bindings(&mut self, removed: &mut Vec<String>) -> Result<(), String> {
        // The first listing after a restart has no previous in-memory
        // assignments to diff. Personal policy also governs all local links.
        let personal = self.managed.turns("personal", &Value::Null).is_ok();
        let before = self.bindings.len();
        self.bindings.retain(|id, _| {
            let assigned = if local_project(id) {
                personal && !removed.contains(id)
            } else {
                self.managed.turns(id, &Value::Null).is_ok()
            };
            if !assigned {
                if self.managed.turns(id, &Value::Null).is_ok() {
                    self.managed.remove(id);
                    removed.push(id.clone());
                }
                self.linked.remove(id);
            }
            assigned
        });
        if before != self.bindings.len() {
            if let Some(profile) = &self.folder_profile {
                profile.save(&self.bindings)?;
            }
        }
        Ok(())
    }

    fn removed(&mut self, window: &WebviewWindow, mut removed: Vec<String>) -> Result<(), String> {
        // A failed disk write must never undo a revocation in memory.
        let saved = self.revoke_bindings(&mut removed);
        if !removed.is_empty() {
            let api = self.client.as_mut().ok_or("Not connected.")?;
            if api
                .space()
                .is_some_and(|space| removed.iter().any(|id| id == space))
            {
                api.clear_policy();
                self.turn = None;
                self.undo = None;
            }
            notify(
                window,
                json!({"removedSpaces":removed, "connection":api.view["connection"]}),
            )?;
        }
        saved
    }

    pub async fn policy(&mut self, window: &WebviewWindow, space: &str) -> Result<bool, String> {
        self.assignments(window, false).await?;
        self.managed.turns(space, &Value::Null)?;
        let api = self.client.as_mut().ok_or("Not connected.")?;
        match api.refresh_for(Some(space)).await {
            Ok(changed) => Ok(changed),
            // The Gateway refused this workspace: the assignment is gone.
            Err(e) if e == "policy" => {
                self.managed.remove(space);
                self.removed(window, vec![space.to_owned()])?;
                Err("Access to this workspace was denied. Refresh your projects.".into())
            }
            // A timeout, a busy model server or a lost connection says nothing
            // about the assignment. The project stays and the failure is reported.
            Err(e) => Err(e),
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

    fn register(&mut self, folder: Folder) -> Result<String, String> {
        self.load_offline()?;
        let id = project_for_root(&self.bindings, folder.root())
            .map(str::to_owned)
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        if let Some(previous) = self.bindings.get(&id) {
            // A legacy path needs one explicit pick. Otherwise, even an
            // inactive project can still have drafts or saved conversations.
            if (self.library.is_some() || self.linked.contains_key(&id))
                && *previous != Selection::legacy(folder.root())
                && *previous != folder.selection()?
            {
                return Err(
                    "Project folder changed. Forget the old link before choosing this folder."
                        .into(),
                );
            }
        }
        self.bind(id, folder)
    }

    fn unlink(&mut self, id: &str) -> Reply {
        let managed = self.client.as_ref().is_some_and(Client::managed);
        if managed {
            self.managed.turns(id, &Value::Null)?;
        }
        let mut next = self.bindings.clone();
        let selection = next.remove(id).ok_or("Choose a linked project.")?;
        let active = self.project_id() == Some(id)
            || self.library.as_ref().and_then(Library::folder) == Some(selection.root.as_path());
        self.commit_bindings(next, Some(&selection.root))?;
        self.linked.remove(id);
        if managed {
            self.managed.remove(id);
        }
        if active {
            self.clear()?;
            self.folder = None;
            if let Some(api) = &mut self.client {
                if managed {
                    api.clear_policy();
                } else {
                    api.set_file_consent(FileConsent::default());
                }
            }
        }
        Ok(Value::Null)
    }

    fn open_local(&mut self, project: &Value, session: &Value, keep_editor: bool) -> Reply {
        let mut unavailable = false;
        let folder = if project.is_null() {
            None
        } else {
            let id = string(project)?;
            match self.reopen(id) {
                Ok(folder) => Some(folder),
                Err(_) if keep_editor => {
                    return Err("Project folder unavailable. Keep a copy of your unsaved edits before leaving this project.".into());
                }
                Err(_) if !session.is_null() && self.bindings.contains_key(id) => {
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
                .and_then(|(_, root)| project_for_root(&self.bindings, root));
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
        if unavailable
            || self.folder.as_ref().map(Folder::root) != folder.as_ref().map(Folder::root)
        {
            if let Some(api) = &mut self.client {
                api.set_file_consent(FileConsent::default());
            }
        }
        self.folder = folder;
        Ok(
            json!({"turns":turns, "session":self.client.as_ref().map(|c| &c.view),
            "git":self.folder.as_ref().is_some_and(changes::available), "unavailable":unavailable}),
        )
    }

    pub async fn finish_login(&mut self, view: WebviewWindow) -> Result<(), String> {
        let api = self
            .client
            .as_ref()
            .filter(|api| api.managed())
            .ok_or("Not connected.")?;
        self.portal.accept(api, &self.dir, view).await
    }

    async fn disconnect(&mut self, window: &WebviewWindow, reason: &str) -> Reply {
        let closed = crate::approvals::close(window);
        let managed = self.client.as_ref().is_some_and(Client::managed);
        *self = Self::new(self.dir.clone());
        // Clear the view immediately, but always revoke opt-in even if the window closed.
        let reset = notify(window, json!({"signedOut":true,"reason":reason}));
        let dir = self.dir.clone();
        let cleanup = blocking(move || credentials::clear(&dir)).await;
        let ended = if managed {
            self.portal.end(&self.dir).await
        } else {
            Ok(())
        };
        closed?;
        reset?;
        if let Err(message) = cleanup.and(ended) {
            // The request that triggered revocation belongs to the previous session.
            notify(window, json!({"credentialWarning": message}))?;
        }
        Ok(Value::Null)
    }

    pub async fn check(&mut self, window: &WebviewWindow, result: Reply) -> Reply {
        match result.as_ref().err().map(String::as_str) {
            Some("revoked") => {
                let reason = "This device was revoked. Connect with a new device token.";
                self.disconnect(window, reason).await?;
                Err(reason.into())
            }
            // A model, tool or upload can be denied independently of membership.
            // Only assignments() and the scoped session check revoke workspaces.
            Some("policy") => Err(
                "Your company policy does not allow that action. Refresh to check your access."
                    .into(),
            ),
            _ => result,
        }
    }

    async fn connect(&mut self, login: &Value, restore: bool) -> Reply {
        let mut api = Client::new(login)?;
        if api.managed() {
            api.refresh().await?;
        }
        // Preserve the active offline editor when signing in to chat, but
        // never transfer a connected account's folder on a change of key.
        let keep = !api.managed() && self.client.is_none();
        let active = self
            .project_id()
            .zip(self.folder.as_ref())
            .filter(|_| keep)
            .map(|(id, folder)| (id.to_owned(), folder.clone()));
        let dir = self.dir.clone();
        let remember = login["remember"] == true;
        let next = blocking(move || {
            let mut next = Self::new(dir.clone());
            if api.managed() {
                // Legacy Gateways without a confirmed account are temporary.
                if let Some(account) = api.portal_account() {
                    let (profile, bindings) = FolderProfile::open(&dir, Some((&api.address, account)))?;
                    next.folder_profile = Some(profile);
                    next.bindings = bindings;
                }
            } else {
                let lib = Library::open(&dir, &api.provider, &api.address, api.key())?;
                next.bindings = lib.folders().clone();
                let mut known: HashSet<_> = next.bindings.values().map(|s| s.root.clone()).collect();
                for (_, root) in lib.project_roots() {
                    if known.insert(root.to_owned()) {
                        next.bindings.insert(uuid::Uuid::new_v4().to_string(), Selection::legacy(root));
                    }
                }
                next.library = Some(lib);
                if let Some((id, folder)) = active {
                    // The open editor and its unsent draft keep their current ID.
                    if let Some(other) = project_for_root(&next.bindings, folder.root()) {
                        if next.bindings[other] != folder.selection()? {
                            return Err("This location was linked to another folder for this provider. Switch to Chat before connecting.".into());
                        }
                    }
                    next.bindings.retain(|_, stored| stored.root != folder.root());
                    next.bind(id, folder.clone())?;
                    next.folder = Some(folder);
                }
            }
            let saved = if restore { true } else if remember {
                let mut data = json!({"provider":api.provider,"address":api.address,"key":api.key(),"model":api.view["model"]});
                if api.managed() { data["device"] = json!(api.device()); }
                match credentials::save(&dir, &data) {
                    Ok(()) => true,
                    Err(e) => { api.view["notice"] = json!(e); false }
                }
            } else { credentials::clear(&dir)?; false };
            api.view["remembered"] = json!(saved);
            next.client = Some(api);
            Ok(next)
        }).await?;
        let view = next.client.as_ref().ok_or("Not connected.")?.view.clone();
        *self = next;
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
            "openApprovals" => {
                let id = if a.is_null() { None } else { Some(string(a)?) };
                let page = crate::approvals::Page::Review(id);
                self.portal.login.get_or_insert_with(uuid::Uuid::new_v4);
                crate::approvals::open(window, self.gateway()?, page, self.portal.login).await?;
                return Ok(Value::Null);
            }
            "closePortal" => {
                let closed = crate::approvals::close(window);
                self.portal.end(&self.dir).await?;
                closed?;
                return Ok(Value::Null);
            }
            "approvalDecision" => {
                let api = self
                    .client
                    .as_ref()
                    .filter(|api| api.managed())
                    .ok_or("Not connected.")?;
                return self.portal.decide(api, string(a)?, string(b)?).await;
            }
            "openMemberPage" => {
                let page = match string(a)? {
                    "approvals" => crate::approvals::Page::Review(None),
                    "list" => crate::approvals::Page::Tasks,
                    _ => return Err("Unknown account page.".into()),
                };
                self.portal.login = None;
                crate::approvals::open(window, self.gateway()?, page, None).await?;
                return Ok(Value::Null);
            }
            "approvalList" | "scheduledTasks" => {
                let client = self.gateway()?;
                let result = if action == "approvalList" {
                    client.approval_list().await
                } else {
                    client.schedule(string(a)?, b, c).await
                };
                if result.as_ref().is_err_and(|e| e == "member_page") {
                    // Let the renderer check that the requesting panel is still open.
                    return Ok(json!({"memberPage":true}));
                }
                if action == "approvalList" {
                    let api = self.client.as_ref().ok_or("Not connected.")?;
                    return self.portal.panel(api, &self.dir, result?).await;
                }
                return result;
            }
            "spaces" => return self.assignments(window, true).await,
            "teamConnections" => {
                let team = string(a)?;
                self.managed.turns(team, &Value::Null)?;
                return self.gateway()?.team_connections(team).await;
            }
            "serviceTools" => {
                let space = string(a)?;
                if self.check_policy(window, space).await? {
                    return Err("Connections changed. Refresh to see the latest tools.".into());
                }
                return crate::turn::service_tools(self.active(space)?, string(b)?).await;
            }
            "setFileApprovals" => {
                let (project, scratch) = self.consent_scope(a)?;
                // Turning approvals off (including on a model switch) needs no network access.
                if b.is_null() {
                    let api = self.client.as_mut().ok_or("Not connected.")?;
                    api.set_file_consent(FileConsent::default());
                    return Ok(api.view["fileConsent"].clone());
                }
                let api = self.client.as_ref().ok_or("Not connected.")?;
                if api.managed() && self.check_policy(window, project).await? {
                    return Err("Access changed. Review your project settings again.".into());
                }
                if !scratch {
                    let folder = self.local_folder().ok_or("Open a folder first.")?;
                    folder.validate()?;
                    #[cfg(target_os = "linux")]
                    if c["execution"] == true {
                        folder.execution_root()?;
                    }
                }
                let api = self.client.as_ref().ok_or("Not connected.")?;
                let model = api.chat_model(string(b)?, &Value::Null)?;
                let consent = FileConsent {
                    project: project.to_owned(),
                    model: string(b)?.to_owned(),
                    local_read: c["localRead"] == true,
                    local_write: c["localWrite"] == true,
                    shared_read: c["sharedRead"] == true,
                    shared_create: c["sharedCreate"] == true,
                    execution: c["execution"] == true,
                    ..Default::default()
                };
                if !model.tools
                    || (consent.execution && api.view["projectTools"] != true)
                    || (scratch
                        && (api.view["scratchTools"] != true
                            || !consent.execution
                            || consent.local_read
                            || consent.local_write
                            || consent.shared_read
                            || consent.shared_create))
                    || json!(model.source) != c["source"]
                    || (!api.managed() && api.view["model"] != *b)
                    || (consent.shared_read && api.file_space().is_none())
                    || (consent.shared_create
                        && api
                            .file_space()
                            .and_then(|id| self.managed.write_destination(id))
                            .is_none())
                {
                    return Err(
                        "Check your model and project access, then refresh and try again.".into(),
                    );
                }
                let client = self.client.as_mut().ok_or("Not connected.")?;
                client.set_file_consent(consent);
                return Ok(client.view["fileConsent"].clone());
            }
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
                if space != "personal" {
                    self.reopen(space).map_err(|_| {
                        "Project folder unavailable or changed. Choose the folder again."
                    })?;
                }
                self.policy(window, space).await?;
                self.undo = None;
                return Ok(
                    json!({"turns":self.managed.turns(space, b)?, "session":self.active(space)?.view,
                        "localProject":self.linked.get(space).map(Folder::info)}),
                );
            }
            "linkFolder" => {
                let team = if a.is_null() { None } else { Some(string(a)?) };
                self.managed
                    .turns(team.unwrap_or("personal"), &Value::Null)?;
                let name = if b.is_null() { None } else { Some(string(b)?) };
                let Some(folder) = pick_folder(window, name.is_some()).await? else {
                    return Ok(Value::Null);
                };
                // A picker can remain open through membership changes. Do not
                // switch the active policy or grant access on cancellation.
                self.assignments(window, true).await?;
                return self.link_project(team, folder, name);
            }
            "unlinkFolder" => return self.unlink(string(a)?),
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
                let Some(file) = choose_file(window, move |d| {
                    d.set_title("Save a copy").set_file_name(name).save_file()
                })
                .await?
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
            // Managed projects have no Git, export or personal library access.
            if action == "undoEdit" {
                self.check_policy(window, string(&args[3])?).await?;
            } else if !matches!(action, "browse" | "readFile" | "findFiles" | "saveFile") {
                return Err("Personal history is unavailable in a managed workspace.".into());
            }
            self.active(string(&args[3])?)?;
        }
        match action {
            "pickFolder" => {
                self.load_offline()?;
                let Some(next) = pick_project(window, a, &self.bindings).await? else {
                    return Ok(Value::Null);
                };
                return self.register(next).map(Value::String);
            }
            "projects" => {
                self.load_offline()?;
                return Ok(Value::Array(self.local_projects(false, true)));
            }
            "openLocal" => return self.open_local(a, b, c == true),
            "browse" | "readFile" | "findFiles" | "changes" | "saveFile" | "undoEdit" => {
                let folder = self.local_folder().cloned().ok_or("Open a folder first.")?;
                let action = action.to_owned();
                let restoring = action == "undoEdit";
                let undo = self.undo.as_ref().filter(|_| restoring).cloned();
                if restoring {
                    let edit = undo.as_ref().ok_or("No edit to undo.")?;
                    if edit["project"] != args[3]
                        || self.project_id() != Some(string(&args[3])?)
                        || edit["path"] != *a
                    {
                        return Err("This edit belongs to another project or file.".into());
                    }
                }
                let result = blocking(move || {
                    let path = args[0].as_str().unwrap_or_default();
                    match action.as_str() {
                        "browse" => folder.list(path),
                        "readFile" => read_file(&folder, path),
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
                        .and_then(|root| project_for_root(&self.bindings, root));
                    item["projectId"] = json!(project);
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
                let Some(file) = choose_file(window, |d| {
                    d.set_title("Export a plain-text copy")
                        .set_file_name("Conversation.md")
                        .save_file()
                })
                .await?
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

    fn direct(key: &str) -> Value {
        json!({"provider":"custom", "address":"http://127.0.0.1/v1", "key":key, "model":"fixture"})
    }

    #[test]
    fn computer_consent_distinguishes_empty_chat_from_missing_or_linked_projects() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(dir.path().into());
        ws.client = Some(Client::new(&direct("")).unwrap());
        assert!(ws.consent_scope(&Value::Null).is_err());
        ws.library = Some(Library::open(dir.path(), "custom", "http://127.0.0.1/v1", "").unwrap());
        assert_eq!(ws.consent_scope(&Value::Null).unwrap(), ("", true));
        assert!(ws.consent_scope(&json!("personal")).is_err());
        assert!(ws.consent_scope(&json!("missing")).is_err());
        let folder = Folder::open(dir.path())
            .unwrap()
            .create_project("Local")
            .unwrap();
        let id = json!(ws.register(folder).unwrap());
        ws.open_local(&id, &Value::Null, false).unwrap();
        assert!(ws.consent_scope(&Value::Null).is_err());
        assert_eq!(
            ws.consent_scope(&id).unwrap(),
            (id.as_str().unwrap(), false)
        );
    }

    #[tokio::test]
    async fn direct_folders_survive_without_turns_and_never_carry_grants_or_cross_keys() {
        let dir = tempfile::tempdir().unwrap();
        let parent = Folder::open(dir.path()).unwrap();
        let first = parent.create_project("First").unwrap();
        let second = parent.create_project("Second").unwrap();
        let login = direct("fixture-one");
        let mut ws = Workspace::new(dir.path().into());
        ws.connect(&login, false).await.unwrap();
        let id = ws.register(first.clone()).unwrap();
        let other = ws.register(second.clone()).unwrap();
        ws.open_local(&json!(id), &Value::Null, false).unwrap();
        ws.client.as_mut().unwrap().set_file_consent(FileConsent {
            project: id.clone(),
            local_read: true,
            execution: true,
            ..Default::default()
        });
        ws.connect(&direct("fixture-two"), false).await.unwrap();
        assert!(ws.local_folder().is_none());
        assert!(ws.bindings.is_empty());
        assert!(ws.open_local(&json!(id), &Value::Null, false).is_err());
        drop(ws);

        let mut ws = Workspace::new(dir.path().into());
        ws.connect(&login, true).await.unwrap();
        assert!(ws.local_folder().is_none());
        assert_eq!(
            ws.local_projects(false, true),
            [
                json!({"name":"First","id":id}),
                json!({"name":"Second","id":other})
            ]
        );
        for (project, folder) in [(&id, &first), (&other, &second), (&id, &first)] {
            ws.open_local(&json!(project), &Value::Null, false).unwrap();
            assert_eq!(ws.local_folder().unwrap().root(), folder.root());
            let consent = &ws.client.as_ref().unwrap().file_consent;
            assert!(!consent.local_read && !consent.execution);
        }
        let lib = ws.library.as_mut().unwrap();
        lib.record(
            &json!({"text":"Question", "model":"fixture"}),
            "Reply",
            Some(first.root()),
            &[],
        )
        .unwrap();
        let session = json!(lib.current_id());
        ws.unlink(&id).unwrap();
        assert!(first.root().is_dir() && ws.local_folder().is_none());
        ws.connect(&login, false).await.unwrap();
        assert!(!ws.bindings.contains_key(&id) && ws.bindings.contains_key(&other));
        let chat = ws.open_local(&Value::Null, &session, false).unwrap();
        assert_eq!(chat["turns"][0]["answer"], "Reply");
        assert!(ws.local_folder().is_none());
    }

    #[tokio::test]
    async fn direct_replacement_does_not_take_over_a_saved_chat_or_dirty_editor() {
        let dir = tempfile::tempdir().unwrap();
        let parent = Folder::open(dir.path()).unwrap();
        let root = parent.create_project("Original").unwrap();
        let login = direct("fixture-key");
        let mut ws = Workspace::new(dir.path().into());
        ws.connect(&login, false).await.unwrap();
        let id = json!(ws.register(root.clone()).unwrap());
        let lib = ws.library.as_mut().unwrap();
        lib.record(
            &json!({"text":"First", "model":"fixture"}),
            "Reply",
            Some(root.root()),
            &[],
        )
        .unwrap();
        let chat = json!(lib.current_id());
        ws.open_local(&id, &Value::Null, false).unwrap();
        fs::rename(root.root(), parent.root().join("Moved")).unwrap();
        let replacement = parent.create_project("Original").unwrap();

        assert!(ws.open_local(&id, &chat, true).is_err());
        assert_eq!(ws.project_id(), id.as_str());
        assert!(ws.library.as_ref().unwrap().current_id().is_none());
        ws.open_local(&Value::Null, &Value::Null, false).unwrap();
        assert!(ws.register(replacement.clone()).is_err());
        ws.connect(&login, true).await.unwrap();
        assert!(ws.register(replacement.clone()).is_err());
        let readonly = ws.open_local(&id, &chat, false).unwrap();
        assert_eq!(readonly["unavailable"], true);
        assert_eq!(readonly["turns"][0]["answer"], "Reply");
        assert!(ws.local_folder().is_none());
        drop(ws);

        let mut offline = Workspace::new(dir.path().into());
        let other = json!(offline.register(replacement).unwrap());
        offline.open_local(&other, &Value::Null, false).unwrap();
        assert!(offline.connect(&login, false).await.is_err());
        assert_eq!(offline.project_id(), other.as_str());
        assert!(offline.client.is_none());
    }

    #[tokio::test]
    async fn offline_choices_stay_separate_from_keyless_and_keyed_profiles() {
        let dir = tempfile::tempdir().unwrap();
        let parent = Folder::open(dir.path()).unwrap();
        let mut ws = Workspace::new(dir.path().into());
        let id = ws
            .register(parent.create_project("Offline").unwrap())
            .unwrap();
        let other = ws
            .register(parent.create_project("Inactive").unwrap())
            .unwrap();
        drop(ws);
        let mut ws = Workspace::new(dir.path().into());
        ws.load_offline().unwrap();
        assert_eq!(ws.bindings.len(), 2);
        ws.open_local(&json!(id), &Value::Null, false).unwrap();
        ws.connect(&direct(""), false).await.unwrap();
        assert_eq!(ws.project_id(), Some(id.as_str()));
        assert!(!ws.bindings.contains_key(&other));
        ws.connect(&direct("fixture-key"), false).await.unwrap();
        assert!(ws.bindings.is_empty() && ws.local_folder().is_none());
        ws.connect(&direct(""), false).await.unwrap();
        assert!(ws.bindings.is_empty());
        let mut ws = Workspace::new(dir.path().into());
        ws.load_offline().unwrap();
        ws.unlink(&id).unwrap();
        let (_, saved) = FolderProfile::open(dir.path(), None).unwrap();
        assert!(!saved.contains_key(&id) && saved.contains_key(&other));
    }

    #[test]
    fn gateway_restores_only_assigned_links_and_forgets_revoked_or_unlinked_projects() {
        let dir = tempfile::tempdir().unwrap();
        let parent = Folder::open(dir.path()).unwrap();
        let account = "a".repeat(64);
        let scope = Some(("https://example.invalid", account.as_str()));
        let open = || {
            let mut ws = Workspace::new(dir.path().into());
            let (profile, bindings) = FolderProfile::open(dir.path(), scope).unwrap();
            ws.folder_profile = Some(profile);
            ws.bindings = bindings;
            ws.client = Some(
                Client::new(
                    &json!({"provider":"flatclaw", "address":"https://example.invalid",
                "key":format!("flatcode_0123456789_{}", "a".repeat(43))}),
                )
                .unwrap(),
            );
            ws
        };
        let team = json!({"id":"team", "name":"Shared"});
        let all = json!([{"id":"personal"}, team, {"id":"old"}]);
        let mut ws = open();
        ws.managed.assign(&all);
        let local = ws
            .link_project(None, parent.clone(), Some("Local"))
            .unwrap();
        ws.link_project(Some("team"), parent.clone(), Some("Team"))
            .unwrap();
        ws.link_project(Some("old"), parent.clone(), Some("Old"))
            .unwrap();
        drop(ws);

        let mut ws = open();
        assert!(ws.linked.is_empty());
        assert!(ws.project_spaces(Value::Null, true).is_err());
        assert_eq!(ws.bindings.len(), 3);
        let projects = ws
            .project_spaces(json!([{"id":"personal"}, team]), true)
            .unwrap();
        assert_eq!(projects[1]["linked"], true);
        assert_eq!(
            projects[2],
            json!({"id":local,"kind":"local","name":"Local"})
        );
        assert!(ws.local_folder().is_none());
        assert!(!ws.linked.contains_key("old"));
        let mut removed = ws.managed.assign(&projects);
        ws.revoke_bindings(&mut removed).unwrap();
        assert!(!open().bindings.contains_key("old"));
        assert!(ws
            .link_project(Some("team"), parent.clone(), Some("Other"))
            .is_err());
        let only_team = ws.project_spaces(json!([team]), true).unwrap();
        let mut removed = ws.managed.assign(&only_team);
        ws.revoke_bindings(&mut removed).unwrap();
        assert!(!open().bindings.contains_key(local.as_str().unwrap()));
        ws.unlink("team").unwrap();
        assert!(open().bindings.is_empty());
        assert!(parent.root().join("Team").is_dir());
    }

    #[test]
    fn moved_managed_folders_can_be_reselected_without_losing_sessions() {
        let dir = tempfile::tempdir().unwrap();
        let parent = Folder::open(dir.path()).unwrap();
        let mut ws = Workspace::new(dir.path().into());
        let spaces = json!([{"id":"personal"}, {"id":"team"}]);
        ws.managed.assign(&spaces);
        let local = ws
            .link_project(None, parent.clone(), Some("Local"))
            .unwrap();
        ws.link_project(Some("team"), parent.clone(), Some("Team"))
            .unwrap();
        let initial = ws.project_spaces(spaces.clone(), true).unwrap();
        ws.managed.assign(&initial);
        let session = ws
            .managed
            .record(&json!({"space":local, "text":"Draft"}), "Reply", &[])
            .unwrap();
        let moved = parent.root().join("Moved");
        let shared = parent.root().join("Shared");
        fs::rename(parent.root().join("Local"), &moved).unwrap();
        fs::rename(parent.root().join("Team"), &shared).unwrap();
        let stale = ws.project_spaces(spaces.clone(), true).unwrap();
        assert_eq!(stale[1]["unavailable"], true);
        assert_eq!(stale[2]["unavailable"], true);
        let folder = Folder::from_picker(&moved).unwrap();
        assert!(ws.link_project(Some("team"), folder.clone(), None).is_err());
        assert_eq!(ws.link_project(None, folder, None).unwrap(), local);
        ws.link_project(Some("team"), Folder::from_picker(&shared).unwrap(), None)
            .unwrap();
        let current = ws.project_spaces(spaces, true).unwrap();
        assert_eq!(current[1]["linked"], true);
        assert_eq!(current[2]["name"], "Moved");
        assert!(ws.managed.assign(&current).is_empty());
        assert_eq!(
            ws.managed.turns(local.as_str().unwrap(), &session).unwrap()[0]["answer"],
            "Reply"
        );
    }

    #[test]
    fn unavailable_offline_folder_cannot_silently_adopt_a_replacement_or_link() {
        let dir = tempfile::tempdir().unwrap();
        let parent = Folder::open(dir.path()).unwrap();
        let root = parent.root().join("Notes");
        let moved = parent.root().join("Moved");
        let mut ws = Workspace::new(dir.path().into());
        let id = ws
            .register(parent.create_project("Notes").unwrap())
            .unwrap();
        drop(ws);
        fs::rename(&root, &moved).unwrap();
        let mut ws = Workspace::new(dir.path().into());
        ws.load_offline().unwrap();
        assert_eq!(ws.local_projects(false, true)[0]["unavailable"], true);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&moved, &root).unwrap();
            assert!(ws.open_local(&json!(id), &Value::Null, false).is_err());
            fs::remove_file(&root).unwrap();
        }
        fs::create_dir(&root).unwrap();
        assert!(ws.open_local(&json!(id), &Value::Null, false).is_err());
        assert!(ws.local_folder().is_none());
        assert_eq!(
            ws.register(Folder::from_picker(&root).unwrap()).unwrap(),
            id
        );
        ws.open_local(&json!(id), &Value::Null, false).unwrap();
        assert_eq!(ws.local_folder().unwrap().root(), root);
    }

    #[test]
    fn project_creation_is_private_and_never_reopens_or_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Parent");
        fs::create_dir(&path).unwrap();
        let parent = Folder::from_picker(&path).unwrap();
        for name in [
            "",
            ".",
            "..",
            "../escape",
            "a/b",
            "a\\b",
            ".ssh",
            ".hidden",
            " spaced ",
            "trailing.",
            "credentials",
            "bad\0name",
            "/absolute",
            "C:/absolute",
            "C:relative",
            r"\\host\share",
            r"\\.\NUL",
            r"\\?\C:\path",
            "note:stream",
            "NUL.txt",
            "conout$",
            "CLOCK$",
            "LPT1",
            "COM\u{b2}.dir",
            "GIT~1",
            "\u{ff0e}hidden",
            "a\u{ff0f}b",
            &"x".repeat(256),
        ] {
            assert_eq!(
                parent.create_project(name).unwrap_err(),
                "Enter a single project name, not a path."
            );
        }
        assert_eq!(fs::read_dir(parent.root()).unwrap().count(), 0);
        let project = parent.create_project("Site notes").unwrap();
        assert_eq!(project.root(), parent.root().join("Site notes"));
        assert_eq!(project.info(), json!({"name":"Site notes", "git":false}));
        #[cfg(unix)]
        {
            use std::os::unix::fs::{symlink, PermissionsExt};
            assert_eq!(
                fs::metadata(project.root()).unwrap().permissions().mode() & 0o077,
                0
            );
            symlink(project.root(), parent.root().join("link")).unwrap();
            assert!(parent.create_project("link").is_err());
        }
        let saved = project.write("notes.txt", "original", None).unwrap();
        assert!(parent.create_project("Site notes").is_err());
        assert!(project.create_project("notes.txt").is_err());
        assert_eq!(read_file(&project, "notes.txt").unwrap(), saved);
    }

    #[test]
    fn managed_projects_keep_folders_separate_and_depend_on_their_assignment() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(dir.path().into());
        let parent = Folder::open(dir.path()).unwrap();
        let local = parent.create_project("Local").unwrap();
        let team = parent.create_project("Team").unwrap();
        let child = local.create_project("Child").unwrap();
        let assignment = json!({"id":"team","kind":"flatcrate","name":"Shared","files":"write"});
        let both = json!([{"id":"personal"}, assignment]);
        ws.managed.assign(&both);
        let id = ws.link_project(None, local.clone(), None).unwrap();
        assert!(crate::client::local_project(id.as_str().unwrap()));
        assert_eq!(ws.link_project(None, local.clone(), None).unwrap(), id);
        for overlap in [local, parent, child] {
            assert!(ws.link_project(Some("team"), overlap, None).is_err());
        }
        ws.link_project(Some("team"), team, None).unwrap();
        let projects = ws.project_spaces(both, true).unwrap();
        ws.managed.assign(&projects);
        assert_eq!(projects[0]["name"], "Chat");
        assert_eq!(projects[1]["linked"], true);
        assert_eq!(projects[2], json!({"id":id,"kind":"local","name":"Local"}));
        assert_eq!(ws.managed.write_destination("team"), Some("Shared"));
        assert_eq!(ws.managed.write_destination(id.as_str().unwrap()), None);
        let remaining = ws.project_spaces(json!([assignment]), true).unwrap();
        let removed = ws.managed.assign(&remaining);
        assert!(removed.iter().any(|item| item == &id));
        assert!(ws
            .managed
            .turns(id.as_str().unwrap(), &Value::Null)
            .is_err());
        assert!(ws.managed.turns("team", &Value::Null).is_ok());
    }

    #[test]
    fn concurrent_project_creates_have_one_winner() {
        let dir = tempfile::tempdir().unwrap();
        let parent = Folder::open(dir.path()).unwrap();
        let barrier = std::sync::Barrier::new(2);
        std::thread::scope(|scope| {
            let first = scope.spawn(|| {
                barrier.wait();
                parent.create_project("Notes")
            });
            barrier.wait();
            let second = parent.create_project("Notes");
            assert_ne!(first.join().unwrap().is_ok(), second.is_ok());
        });
    }

    #[test]
    fn pdf_reader_returns_only_relative_path_and_read_only_text() {
        if !crate::document::pdf_reader_available() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let folder = Folder::open(dir.path()).unwrap();
        let path = "Reports/-sample.PdF";
        fs::create_dir(folder.root().join("Reports")).unwrap();
        fs::write(
            folder.root().join(path),
            crate::document::test_pdf(&["Read only"]),
        )
        .unwrap();
        assert_eq!(
            read_file(&folder, path).unwrap(),
            json!({"path":path, "text":"[Page 1]\nRead only", "readOnly":true})
        );
    }

    #[test]
    fn same_named_project_roots_are_distinct_and_paths_are_not_ids() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(dir.path().into());
        let first = dir.path().join("first/Notes");
        let second = dir.path().join("second/Notes");
        fs::create_dir_all(&first).unwrap();
        fs::create_dir_all(&second).unwrap();
        let first = Folder::open(&first).unwrap();
        let id = json!(ws.register(first.clone()).unwrap());
        let other = json!(ws.register(Folder::open(&second).unwrap()).unwrap());
        assert_ne!(id, other);
        assert_eq!(id, ws.register(first.clone()).unwrap());
        assert!(ws.open_local(&json!(second), &Value::Null, false).is_err());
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
        assert!(ws.open_local(&other, &session, false).is_err());
        assert!(ws.open_local(&Value::Null, &session, false).is_err());
        ws.open_local(&id, &session, false).unwrap();
        assert_eq!(ws.history[0]["answer"], "Reply");
        assert_eq!(ws.folder.as_ref().unwrap().root(), first.root());
        ws.open_local(&other, &Value::Null, false).unwrap();
        assert!(ws.history.is_empty());
    }

    #[test]
    fn replacement_directory_is_not_the_original_project() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(dir.path().into());
        let root = dir.path().join("Notes");
        fs::create_dir(&root).unwrap();
        let selected = Folder::open(&root).unwrap();
        let id = json!(ws.register(selected.clone()).unwrap());
        fs::rename(&root, dir.path().join("old")).unwrap();
        fs::create_dir(&root).unwrap();
        assert!(selected.create_project("New").is_err());
        assert!(!root.join("New").exists() && !dir.path().join("old/New").exists());
        assert!(ws.open_local(&id, &Value::Null, false).is_err());
        assert!(ws.folder.is_none());
    }
}
