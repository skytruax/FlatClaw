use crate::{
    changes,
    client::{valid_model, Client, FileConsent},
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
    // Local selections are capabilities, not server-side workspace paths. Never
    // import them from personal history or forward them to the Gateway.
    linked: HashMap<String, Folder>,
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

async fn pick_project(window: &WebviewWindow, name: &Value) -> Result<Option<Folder>, String> {
    let Some(parent) = pick_folder(window, !name.is_null()).await? else {
        return Ok(None);
    };
    if name.is_null() {
        return Ok(Some(parent));
    }
    let name = string(name)?.to_owned();
    blocking(move || parent.create_project(&name))
        .await
        .map(Some)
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
            linked: HashMap::new(),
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
            None => Some(&self.projects.get(folder.root())?.id),
        }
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
        // A listing that failed says nothing about what is assigned. A lost
        // connection, a timeout or a server error must leave every project,
        // conversation, draft and folder link in place and only be reported.
        let spaces = self
            .gateway()?
            .spaces()
            .await
            .and_then(|list| self.project_spaces(list))?;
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

    fn project_spaces(&self, mut list: Value) -> Reply {
        let spaces = list.as_array_mut().ok_or("Invalid workspace list.")?;
        let mut personal = false;
        for entry in spaces.iter_mut() {
            let id = string(&entry["id"])?;
            if id == "personal" {
                personal = true;
                entry["name"] = json!("Quick chat");
            } else {
                entry["linked"] = json!(self.linked.contains_key(id));
            }
        }
        // Revoking personal access drops all derived capabilities and their
        // conversation histories through the same removal path as a team.
        if personal {
            let mut locals: Vec<_> = self
                .linked
                .iter()
                .filter(|(id, _)| crate::client::local_project(id))
                .map(|(id, folder)| json!({"id":id, "kind":"local", "name":folder.info()["name"]}))
                .collect();
            locals.sort_by(|a, b| {
                a["name"]
                    .as_str()
                    .cmp(&b["name"].as_str())
                    .then(a["id"].as_str().cmp(&b["id"].as_str()))
            });
            spaces.extend(locals);
        }
        Ok(list)
    }

    fn link_project(&mut self, team: Option<&str>, folder: Folder, name: Option<&str>) -> Reply {
        self.managed
            .turns(team.unwrap_or("personal"), &Value::Null)?;
        if team.is_some_and(|id| {
            id == "personal" || crate::client::local_project(id) || self.linked.contains_key(id)
        }) {
            return Err("Select an unlinked team project.".into());
        }
        let path = name.map(|name| folder.root().join(name));
        let root = path.as_deref().unwrap_or(folder.root());
        for (id, other) in &self.linked {
            if name.is_none()
                && team.is_none()
                && crate::client::local_project(id)
                && other.root() == root
            {
                other.validate()?;
                return Ok(json!(id));
            }
            if root.starts_with(other.root()) || other.root().starts_with(root) {
                return Err("Choose a folder separate from your other projects.".into());
            }
        }
        let folder = match name {
            Some(name) => folder.create_project(name)?,
            None => folder,
        };
        let id = team
            .map(str::to_owned)
            .unwrap_or_else(|| format!("local:{}", uuid::Uuid::new_v4().simple()));
        self.linked.insert(id.clone(), folder);
        Ok(json!(id))
    }

    fn removed(&mut self, window: &WebviewWindow, removed: Vec<String>) -> Result<(), String> {
        if !removed.is_empty() {
            for id in &removed {
                self.linked.remove(id);
            }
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
        Ok(())
    }

    pub async fn policy(&mut self, window: &WebviewWindow, space: &str) -> Result<bool, String> {
        self.assignments(window).await?;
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
        if self.folder.as_ref().map(Folder::root) != folder.as_ref().map(Folder::root) {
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

    async fn disconnect(&mut self, window: &WebviewWindow, reason: &str) -> Reply {
        let closed = crate::approvals::close(window);
        *self = Self::new(self.dir.clone());
        // Clear the view immediately, but always revoke opt-in even if the window closed.
        let reset = notify(window, json!({"signedOut":true,"reason":reason}));
        let dir = self.dir.clone();
        let cleanup = blocking(move || credentials::clear(&dir)).await;
        closed?;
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
                let reason = "This device was revoked. Connect with a new device token.";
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
        self.linked.clear();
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
            "openApprovals" => {
                let id = if a.is_null() { None } else { Some(string(a)?) };
                let page = crate::approvals::Page::Review(id);
                crate::approvals::open(window, self.gateway()?, page).await?;
                return Ok(Value::Null);
            }
            "closePortal" => {
                crate::approvals::close(window)?;
                return Ok(Value::Null);
            }
            "openMemberPage" => {
                let page = match string(a)? {
                    "approvals" => crate::approvals::Page::Review(None),
                    "list" => crate::approvals::Page::Tasks,
                    _ => return Err("Unknown account page.".into()),
                };
                crate::approvals::open(window, self.gateway()?, page).await?;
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
                return result;
            }
            "spaces" => return self.assignments(window).await,
            "teamConnections" => {
                let team = string(a)?;
                self.managed.turns(team, &Value::Null)?;
                return self.gateway()?.team_connections(team).await;
            }
            "setFileApprovals" => {
                let project = string(a)?;
                if self.project_id() != Some(project) {
                    return Err("Choose the current project.".into());
                }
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
                self.local_folder()
                    .ok_or("Open a folder first.")?
                    .validate()?;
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
                    self.linked
                        .get(space)
                        .ok_or("Choose a folder for this project first.")?
                        .validate()?;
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
                self.assignments(window).await?;
                return self.link_project(team, folder, name);
            }
            "unlinkFolder" => {
                let space = string(a)?;
                self.active(space)?;
                if self.linked.remove(space).is_some() {
                    self.undo = None;
                    self.managed.remove(space);
                    self.client.as_mut().ok_or("Not connected.")?.clear_policy();
                }
                return Ok(Value::Null);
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
                let Some(next) = pick_project(window, a).await? else {
                    return Ok(Value::Null);
                };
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
        let projects = ws.project_spaces(both).unwrap();
        ws.managed.assign(&projects);
        assert_eq!(projects[0]["name"], "Quick chat");
        assert_eq!(projects[1]["linked"], true);
        assert_eq!(projects[2], json!({"id":id,"kind":"local","name":"Local"}));
        assert_eq!(ws.managed.write_destination("team"), Some("Shared"));
        assert_eq!(ws.managed.write_destination(id.as_str().unwrap()), None);
        let remaining = ws.project_spaces(json!([assignment])).unwrap();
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

    #[test]
    fn replacement_directory_is_not_the_original_project() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(dir.path().into());
        let root = dir.path().join("Notes");
        fs::create_dir(&root).unwrap();
        let selected = Folder::open(&root).unwrap();
        let id = json!(ws.register(selected.clone()));
        fs::rename(&root, dir.path().join("old")).unwrap();
        fs::create_dir(&root).unwrap();
        assert!(selected.create_project("New").is_err());
        assert!(!root.join("New").exists() && !dir.path().join("old/New").exists());
        assert!(ws.open_local(&id, &Value::Null).is_err());
        assert!(ws.folder.is_none());
    }
}
