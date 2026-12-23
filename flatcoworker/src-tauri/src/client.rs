use reqwest::{
    header::{HeaderValue, ACCEPT, CONTENT_TYPE, ETAG, IF_NONE_MATCH, RETRY_AFTER},
    redirect, Method, RequestBuilder, Response, Url,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{LazyLock, Mutex},
    time::Duration,
};
use uuid::Uuid;
use zeroize::Zeroizing;

mod schedule;

// A second boundary on the legacy automatic lookup tag, not a permission.
static LOOKUPS: LazyLock<HashMap<&str, HashSet<&str>>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("client/lookups.json"))
        .expect("Invalid desktop lookup catalog")
});

pub fn reviewed_lookup(service: &str, name: &str) -> bool {
    LOOKUPS
        .get(service)
        .is_some_and(|names| names.contains(name))
}

const MIB: usize = 1024 * 1024;
const JSON_LIMIT: usize = 8 * MIB;
const FILE_LIMIT: usize = 50 * MIB;
const MODEL_LIMIT: usize = 200;
const ASSIGNMENT_LIMIT: usize = 128; // Gateway access policy limit per list.
const DEVICE_PREFIX: &str = "flatcode_";
const PANEL: &str = "7.9.3"; // Gateway v1 wire version, not the desktop version.
const UPDATE_NEEDED: &str =
    "This Gateway needs a newer FlatCoworker. Update the app, then reopen it.";
const MCP_VERSION: &str = "2025-06-18";
const BAD_REPLY: &str = "Unexpected server response. Check the address and try again.";
const BAD_MODEL: &str = "Enter a valid chat model ID.";
const BAD_TOOLS: &str = "The provider returned invalid tool details.";
const BAD_STREAM: &str = "The server returned an invalid or incomplete stream.";
const TOO_LARGE: &str = "The response is too large. Choose a smaller file or ask for less at once.";
const WORKSPACE: &str = "x-flatclaw-workspace";

fn lower_hex(id: &str, length: usize) -> bool {
    id.len() == length
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn flatcrate(id: &str) -> bool {
    id.strip_prefix("crate-")
        .is_some_and(|hex| lower_hex(hex, 32))
}

// A colon is not a valid Gateway ID. These connection-local projects use
// personal policy, but never a server file route or a FlatCrate header.
pub fn local_project(id: &str) -> bool {
    id.strip_prefix("local:")
        .is_some_and(|hex| lower_hex(hex, 32))
}

// Only a FlatCrate gets a team-scoped /session. Never interpret a legacy
// workspace ID (which fetches personal policy) as authority to run commands.
pub(crate) fn computer_space(id: &str) -> bool {
    local_project(id) || (cfg!(target_os = "linux") && (id == "personal" || flatcrate(id)))
}

fn computer_policy(space: Option<&str>, config: &Value) -> bool {
    space.is_some_and(computer_space)
        && config["permission"]["bash"]
            == json!({
                "*":"ask", "git status":"allow", "git diff":"allow", "sudo *":"deny"
            })
}

fn valid_id(id: &str) -> bool {
    (1..=80).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}

pub fn valid_model(id: &str) -> bool {
    (1..=200).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.:/@+-".contains(&b))
}

fn valid_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 1024
        && path.split('/').count() <= 16
        && path.split('/').all(|name| {
            !matches!(name, "" | "." | "..")
                && name.len() <= 255
                && !name.contains('\\')
                && !name.chars().any(char::is_control)
        })
}

fn direct_model(id: &str, key: &str) -> Result<(), String> {
    if !valid_model(id) || id == key || (key.len() >= 8 && id.contains(key)) {
        return Err(BAD_MODEL.into());
    }
    Ok(())
}

fn endpoint(provider: &str, input: &str) -> Result<(String, String), String> {
    let input = input.trim();
    let raw = match provider {
        "synthetic" => "https://api.synthetic.new/openai/v1".to_owned(),
        "openai" => "https://api.openai.com/v1".to_owned(),
        "flatclaw" if !input.contains("://") => format!("https://{input}"),
        "flatclaw" | "custom" => input.to_owned(),
        _ => return Err("Choose a provider.".into()),
    };
    let invalid = if provider == "flatclaw" {
        "Enter just the HTTPS address of your FlatClaw server."
    } else {
        "Enter the HTTPS API base URL, without /chat/completions. HTTP is only allowed on this device."
    };
    let (_, rest) = raw.split_once("://").ok_or(invalid)?;
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    if raw.len() > 4096
        || raw.contains('\\')
        || raw.chars().any(char::is_control)
        || authority.is_empty()
        || authority.contains('@')
        || (provider == "flatclaw" && !path.is_empty())
    {
        return Err(invalid.into());
    }
    let url = Url::parse(&raw).map_err(|_| invalid)?;
    let host = url.host_str().ok_or(invalid)?;
    let local = matches!(host, "localhost" | "127.0.0.1" | "[::1]");
    if !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url
            .path()
            .trim_end_matches('/')
            .ends_with("/chat/completions")
    {
        return Err(invalid.into());
    }
    let company = match provider {
        "flatclaw" => "FlatClaw".into(),
        "synthetic" => "Synthetic".into(),
        "openai" => "OpenAI".into(),
        _ => match url.port() {
            Some(port) => format!("{host}:{port}"),
            None => host.to_owned(),
        },
    };
    Ok((url.as_str().trim_end_matches('/').to_owned(), company))
}

#[derive(Serialize)]
struct Reasoning {
    levels: Vec<&'static str>,
    default: Option<&'static str>,
    locked: bool,
}

impl Reasoning {
    // Don't expose an override for an absent, malformed or unrecognized policy.
    fn parse(value: &Value) -> Option<Self> {
        const LEVELS: [&str; 6] = ["none", "low", "medium", "high", "xhigh", "max"];
        let input = value["levels"].as_array()?;
        let locked = value["locked"].as_bool()?;
        if input.is_empty() || input.len() > LEVELS.len() || (locked && input.len() != 1) {
            return None;
        }
        let levels: Vec<_> = LEVELS
            .into_iter()
            .filter(|level| input.iter().any(|v| v == level))
            .collect();
        if levels.len() != input.len() {
            return None;
        }
        let default = match value.get("default")? {
            Value::Null => None,
            id => Some(levels.iter().copied().find(|level| id == level)?),
        };
        Some(Self {
            levels,
            default,
            locked,
        })
    }
}

#[derive(Serialize)]
pub struct Model {
    id: String,
    name: String,
    pub tools: bool,
    pub images: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning: Option<Reasoning>,
}

impl Model {
    fn direct(id: &str) -> Self {
        Self {
            id: id.into(),
            name: id.into(),
            tools: true,
            images: true,
            source: None,
            reasoning: None,
        }
    }
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileConsent {
    pub project: String,
    pub model: String,
    pub local_read: bool,
    pub local_write: bool,
    pub shared_read: bool,
    pub shared_create: bool,
    pub execution: bool,
    #[serde(skip)]
    pub commands: HashSet<[u8; 32]>,
}

pub struct Client {
    pub provider: String,
    pub address: String,
    pub view: Value,
    pub instructions: String,
    key: Zeroizing<String>,
    device: String,
    http: reqwest::Client,
    // The public session is a projection, never the authority for routes or permissions.
    base: String,
    account: Option<String>,
    reports_scope: bool,
    space: Option<String>,
    etag: Option<HeaderValue>,
    revisions: [Value; 2],
    // Local capability generation. Never export user IDs, validators or keys as tool IDs.
    pub policy_id: Uuid,
    pub file_consent: FileConsent,
    models: Vec<Model>,
    services: BTreeMap<String, Mutex<&'static str>>,
}

impl Client {
    pub fn new(login: &Value) -> Result<Self, String> {
        let provider = login["provider"].as_str().ok_or("Choose a provider.")?;
        let (address, company) = endpoint(provider, login["address"].as_str().unwrap_or_default())?;
        let key = login["key"].as_str().ok_or("Enter a key.")?.trim();
        let managed = provider == "flatclaw";
        let (device, model, models, instructions) = if managed {
            let token = key.strip_prefix(DEVICE_PREFIX).unwrap_or_default();
            if token.len() != 54 || token.as_bytes()[10] != b'_' || !valid_id(token) {
                return Err("Paste the full device token issued for this computer.".into());
            }
            let device = match login.get("device") {
                None => Uuid::new_v4().to_string(),
                Some(Value::String(id)) if valid_id(id) && id != key => id.clone(),
                _ => return Err("Invalid FlatClaw device ID.".into()),
            };
            (device, "", Vec::new(), "")
        } else {
            if key.len() > 4096
                || !key.bytes().all(|b| b.is_ascii_graphic())
                || (key.is_empty() && provider != "custom")
            {
                return Err("Enter the API key provided by your model provider.".into());
            }
            if key
                .get(..DEVICE_PREFIX.len())
                .is_some_and(|s| s.eq_ignore_ascii_case(DEVICE_PREFIX))
            {
                return Err("A FlatClaw device key cannot be used with another provider.".into());
            }
            let id = login["model"].as_str().ok_or(BAD_MODEL)?.trim();
            direct_model(id, key)?;
            (
                String::new(),
                id,
                vec![Model::direct(id)],
                "No company tools or shared workspaces are connected.",
            )
        };
        if key.len() >= 8 && address.contains(key) {
            return Err("Do not include a key in the server address.".into());
        }
        let view = json!({
            "connection":Uuid::new_v4().to_string(),
            "provider": provider, "address": address, "remembered": false, "direct": !managed,
            "company": company, "user": if managed { "You" } else { "Personal chat" },
            "model": model, "models": models, "services": [], "notice": "",
            "projectTools": !managed && crate::turn::runtime::available(),
            "scratchTools": !managed && cfg!(target_os = "linux") && crate::turn::runtime::available(),
            "projectToolNames": crate::turn::runtime::names(managed)
        });
        let http = reqwest::Client::builder()
            .redirect(redirect::Policy::none())
            .no_proxy()
            .connect_timeout(Duration::from_secs(15))
            .build()
            .map_err(network_error)?;
        let base = if managed {
            format!("{address}/api/flatcode/v1")
        } else {
            address.clone()
        };
        Ok(Self {
            provider: provider.into(),
            address,
            view,
            instructions: instructions.into(),
            key: Zeroizing::new(key.into()),
            device,
            http,
            base,
            account: None,
            reports_scope: false,
            space: None,
            etag: None,
            revisions: [Value::Null, Value::Null],
            policy_id: Uuid::new_v4(),
            file_consent: FileConsent::default(),
            models,
            services: BTreeMap::new(),
        })
    }

    pub fn managed(&self) -> bool {
        !self.device.is_empty()
    }

    pub fn key(&self) -> &str {
        self.key.as_str()
    }

    pub fn device(&self) -> &str {
        &self.device
    }

    // A credential belongs in the Authorization header, never a message,
    // tool argument, provider echo, or saved conversation.
    fn check_text(&self, text: &str) -> Result<(), String> {
        if self.key().len() >= 8 && text.contains(self.key()) {
            return Err("The request or reply contains a connection key.".into());
        }
        Ok(())
    }

    pub fn model(&mut self, id: &str) -> Result<Value, String> {
        let id = id.trim();
        if self.managed() {
            return Err("FlatClaw models are assigned by your administrator.".into());
        }
        direct_model(id, self.key())?;
        if self.view["model"] != id {
            self.set_file_consent(FileConsent::default());
        }
        self.models.retain(|m| m.id != id);
        self.models.insert(0, Model::direct(id));
        self.models.truncate(MODEL_LIMIT);
        self.view["model"] = json!(id);
        self.view["models"] = json!(self.models);
        Ok(self.view.clone())
    }

    pub async fn models(&mut self) -> Result<Value, String> {
        if self.managed() {
            return Err("FlatClaw models are assigned by your administrator.".into());
        }
        let response = self.send(Method::GET, "/models", 15, |r| r).await?;
        let result = self.read_json(response).await?;
        let data = result
            .as_array()
            .or_else(|| result["data"].as_array())
            .ok_or("Expected a list of models. Check the API base URL.")?;
        let selected = self.models[0].id.as_str();
        let mut ids = HashSet::from([selected]);
        let mut models = vec![Model::direct(selected)];
        for item in data {
            if let Some(id) = item.as_str().or_else(|| item["id"].as_str()) {
                if valid_model(id)
                    && (self.key().is_empty() || !id.contains(self.key()))
                    && ids.insert(id)
                {
                    models.push(Model::direct(id));
                    if models.len() == MODEL_LIMIT {
                        break;
                    }
                }
            }
        }
        self.models = models;
        self.view["models"] = json!(self.models);
        Ok(self.view["models"].clone())
    }

    pub fn space(&self) -> Option<&str> {
        self.space.as_deref()
    }

    pub fn file_space(&self) -> Option<&str> {
        self.space()
            .filter(|id| *id != "personal" && !local_project(id))
    }

    pub fn services(&self) -> impl Iterator<Item = &str> {
        self.services.keys().map(String::as_str)
    }

    pub fn pdf_enabled(&self) -> bool {
        self.view["builtInTools"]
            .as_array()
            .is_some_and(|tools| tools.iter().any(|t| t == "create_pdf"))
    }

    pub fn set_file_consent(&mut self, consent: FileConsent) {
        self.view["fileConsent"] = json!(consent);
        self.file_consent = consent;
    }

    pub fn clear_policy(&mut self) {
        self.space = None;
        self.set_file_consent(FileConsent::default());
        self.etag = None;
        self.revisions = [Value::Null, Value::Null];
        self.policy_id = Uuid::new_v4();
        self.instructions.clear();
        self.models.clear();
        self.services.clear();
        self.view["space"] = Value::Null;
        self.view["model"] = Value::Null;
        self.view["models"] = json!([]);
        self.view["services"] = json!([]);
        self.view["projectTools"] = json!(false);
        self.view["scratchTools"] = json!(false);
        self.view["hasLookups"] = json!(false);
        self.view["connectionAccess"] = json!({});
        self.view["connectionIssues"] = json!({});
        self.view["connectionNames"] = json!({});
        self.view["builtInTools"] = json!([]);
        self.view["notice"] = json!("");
    }

    pub async fn refresh(&mut self) -> Result<bool, String> {
        self.refresh_for(self.space.clone().as_deref()).await
    }

    pub fn portal_account(&self) -> Option<&str> {
        self.account.as_deref()
    }

    async fn session_data(
        &self,
        scope: Option<&str>,
        validator: Option<&HeaderValue>,
    ) -> Result<Option<(Value, Option<HeaderValue>)>, String> {
        let response = self
            .send(Method::GET, "/session", 15, |mut req| {
                req = req.header("x-flatclaw-essentials", "1");
                if let Some(id) = scope {
                    req = req.header(WORKSPACE, id);
                }
                if let Some(tag) = validator {
                    req = req.header(IF_NONE_MATCH, tag.clone());
                }
                req
            })
            .await?;
        let tag = response.headers().get(ETAG).cloned();
        if response.status() == 304 {
            if validator.is_none() || (tag.is_some() && tag.as_ref() != validator) {
                return Err(BAD_REPLY.into());
            }
            return Ok(None);
        }
        if let Some(value) = &tag {
            let value = value.to_str().map_err(|_| BAD_REPLY)?;
            let quoted = value.strip_prefix("W/").unwrap_or(value);
            let opaque = quoted
                .strip_prefix('"')
                .and_then(|s| s.strip_suffix('"'))
                .ok_or(BAD_REPLY)?;
            if opaque.contains('"') || opaque.contains(' ') {
                return Err(BAD_REPLY.into());
            }
        }
        let data = self.read_json(response).await?;
        let account = data["user"]["id"].as_str();
        if data["user"].get("id").is_some() && !account.is_some_and(|s| lower_hex(s, 64))
            || self.account.is_some() && account != self.account.as_deref()
        {
            return Err("revoked".into());
        }
        // A legacy personal session is not evidence of a FlatCrate assignment.
        let reports_scope = data.get("workspaceId").is_some();
        if scope.is_some() && (account.is_none() || !reports_scope)
            || (reports_scope || self.reports_scope)
                && data["workspaceId"] != scope.unwrap_or("personal")
        {
            return Err(BAD_REPLY.into());
        }
        Ok(Some((data, tag)))
    }

    fn service_projection(&self, data: &Value) -> Result<(Vec<String>, Value), String> {
        let mut ids = Vec::new();
        let mut modes = json!({});
        if let Some(entries) = data["config"]["mcp"].as_object() {
            for (id, service) in entries {
                if valid_id(id)
                    && !id.contains(self.key())
                    && service["type"] == "remote"
                    && service["enabled"] == true
                    && service["url"] == format!("${{FLATCODE}}/mcp/{id}")
                    && (service.get("oauth").is_none() || service["oauth"] == false)
                    && ["command", "environment", "env", "headers", "args"]
                        .iter()
                        .all(|field| service.get(*field).is_none())
                {
                    ids.push(id.clone());
                    if ids.len() > ASSIGNMENT_LIMIT {
                        return Err(BAD_REPLY.into());
                    }
                    let mode = &data["connectionAccess"][id];
                    if id != "essentials" && (mode == "read" || mode == "write") {
                        modes[id] = mode.clone();
                    }
                }
            }
        }
        ids.sort_unstable();
        Ok((ids, modes))
    }

    // Setup hints never install a route. Only registered, scoped labels are
    // displayed; credential fields and arbitrary provider errors stay out.
    fn connection_info(&self, data: &Value, active: &[String]) -> (Value, Value) {
        let mut issues = json!({});
        if let Some(entries) = data["connectionIssues"].as_object() {
            for (id, issue) in entries.iter().take(ASSIGNMENT_LIMIT) {
                if valid_id(id)
                    && !id.contains(self.key())
                    && id != "essentials"
                    && !active.contains(id)
                    && matches!(issue.as_str(), Some("connect" | "disabled" | "unavailable"))
                {
                    issues[id] = issue.clone();
                }
            }
        }
        let mut names = json!({});
        if let Some(entries) = data["connectionNames"].as_object() {
            for (id, name) in entries {
                if !active.contains(id) && issues.get(id).is_none() {
                    continue;
                }
                let label = self.label(name, "").trim();
                if (1..=128).contains(&label.len()) && !label.chars().any(char::is_control) {
                    names[id] = json!(label);
                }
            }
        }
        (issues, names)
    }

    // A preview is never a policy switch. Do not reuse a validator, install
    // routes, or let a denied preview invalidate the active project's policy.
    pub async fn team_connections(&self, id: &str) -> Result<Value, String> {
        if !self.managed() || self.account.is_none() || !flatcrate(id) {
            return Err("Choose an assigned FlatCrate to check its connections.".into());
        }
        let (data, _) = match self.session_data(Some(id), None).await {
            Err(e) if e == "policy" => {
                return Err("Team access changed. Refresh your projects.".into())
            }
            result => result?.ok_or(BAD_REPLY)?,
        };
        if !data["config"]["mcp"].is_object() {
            return Err(BAD_REPLY.into());
        }
        let (mut services, modes) = self.service_projection(&data)?;
        services.retain(|id| id != "essentials");
        let (issues, names) = self.connection_info(&data, &services);
        Ok(json!({"services":services, "connectionAccess":modes,
            "connectionIssues":issues, "connectionNames":names}))
    }

    // Switching is transactional. Never send the previous project's validator,
    // or commit the new route before its policy has been checked.
    pub async fn refresh_for(&mut self, space: Option<&str>) -> Result<bool, String> {
        if space.is_some_and(|id| {
            (!valid_id(id) && !local_project(id)) || (id.starts_with("crate-") && !flatcrate(id))
        }) {
            return Err(BAD_REPLY.into());
        }
        let scope = space.filter(|id| flatcrate(id));
        let same = space == self.space();
        let validator = self.etag.as_ref().filter(|_| same);
        let Some((data, tag)) = self.session_data(scope, validator).await? else {
            return Ok(false);
        };
        let account = data["user"]["id"].as_str();
        let reports_scope = data.get("workspaceId").is_some();
        let config = &data["config"];
        let unavailable =
            "No assigned model is available. Ask your administrator to check your FlatClaw access.";
        let mut models = Vec::new();
        for (id, model) in config["provider"]["flatclaw"]["models"]
            .as_object()
            .ok_or(unavailable)?
        {
            if !valid_id(id) || !model.is_object() || id.contains(self.key()) {
                continue;
            }
            let images = model["attachment"] == true
                && model["modalities"]["input"]
                    .as_array()
                    .is_some_and(|kinds| kinds.iter().any(|kind| kind == "image"));
            models.push(Model {
                id: id.clone(),
                name: self.label(&model["name"], id).into(),
                tools: model["tool_call"] != false,
                images,
                reasoning: Reasoning::parse(&data["reasoning"][id]),
                source: match data["modelSources"][id].as_str() {
                    Some("synthetic") => Some("synthetic"),
                    Some("sglang") => Some("sglang"),
                    Some("primary") => Some("primary"),
                    _ => None,
                },
            });
        }
        if models.is_empty() || models.len() > ASSIGNMENT_LIMIT {
            return Err(unavailable.into());
        }
        let selected = config["model"]
            .as_str()
            .and_then(|s| s.strip_prefix("flatclaw/"))
            .filter(|id| models.iter().any(|m| m.id == *id))
            .unwrap_or_default();
        let (ids, modes) = self.service_projection(&data)?;
        // Commit the ETag together with the validated projection. Ignore plugins, URLs and provider options.
        let previous = self.view.clone();
        let same_identity =
            self.account.as_deref() == account && self.reports_scope == reports_scope;
        self.account = account.map(str::to_owned);
        self.reports_scope = reports_scope;
        self.space = space.map(str::to_owned);
        self.view["space"] = json!(space);
        // Never interpret an unknown or stricter Gateway policy as an allowance.
        let execution = computer_policy(space, config)
            && crate::turn::runtime::available()
            && self.view["projectToolNames"]
                .as_array()
                .is_some_and(|tools| !tools.is_empty());
        self.view["projectTools"] = json!(execution);
        self.view["scratchTools"] = json!(execution && space == Some("personal"));
        self.view["user"] = json!(self.label(&data["user"]["name"], "You"));
        self.view["company"] = json!(self.label(&data["server"]["name"], "FlatClaw"));
        self.view["notice"] = json!(self.label(&data["notice"], ""));
        self.view["model"] = json!(selected);
        self.view["models"] = json!(models);
        self.view["services"] = json!(ids);
        self.view["connectionAccess"] = modes;
        let (issues, names) = self.connection_info(&data, &ids);
        self.view["connectionIssues"] = issues;
        self.view["connectionNames"] = names;
        let services: BTreeMap<_, _> = ids
            .into_iter()
            .map(|id| (id, Mutex::new(MCP_VERSION)))
            .collect();
        let builtins = [
            "create_pdf",
            "run_python",
            "count_text",
            "summarize_numbers",
            "web_search",
            "web_fetch",
        ];
        let enabled = builtins
            .into_iter()
            .filter(|name| {
                services.contains_key("essentials")
                    && data["builtInTools"]
                        .as_array()
                        .is_some_and(|tools| tools.iter().any(|t| t == name))
            })
            .collect::<Vec<_>>();
        // Any connected service can have Gateway-authorized direct operations.
        // Expose the opt-out; only the scoped listing can skip a prompt.
        self.view["hasLookups"] = json!(
            services.keys().any(|id| id != "essentials")
                || enabled
                    .iter()
                    .any(|name| reviewed_lookup("essentials", name))
        );
        self.view["builtInTools"] = json!(enabled);
        let instructions = self.label(&data["instructions"], "");
        let revisions = [
            data["workspaceRevision"].clone(),
            data["toolRevision"].clone(),
        ];
        if same
            && same_identity
            && previous == self.view
            && self.instructions == instructions
            && tag == self.etag
            && revisions == self.revisions
        {
            // Some servers don't use validators. Retain the negotiated protocol
            // only for an identical policy in this exact workspace.
            return Ok(false);
        }
        self.instructions = instructions.into();
        // File consent is local to this connection, workspace and policy. A
        // switch or changed projection must not carry consent to a new route.
        self.set_file_consent(FileConsent::default());
        self.models = models;
        self.services = services;
        self.etag = tag;
        self.revisions = revisions;
        self.policy_id = Uuid::new_v4();
        Ok(true)
    }

    fn label<'a>(&self, value: &'a Value, fallback: &'a str) -> &'a str {
        value
            .as_str()
            .filter(|s| !s.is_empty() && !s.contains(self.key()))
            .unwrap_or(fallback)
    }

    pub async fn spaces(&self) -> Result<Value, String> {
        let response = self
            .send(Method::GET, "/workspaces", 30, |r| {
                r.header("x-flatclaw-flatcrates", "1")
            })
            .await?;
        let result = self.read_json(response).await?;
        let list = result["workspaces"]
            .as_array()
            .ok_or("Could not list your workspaces.")?;
        let mut seen = HashSet::new();
        let mut spaces = Vec::new();
        for space in list {
            let Some(id) = space["id"].as_str() else {
                continue;
            };
            if !valid_id(id) || id.contains(self.key()) {
                continue;
            }
            if !seen.insert(id) {
                return Err(BAD_REPLY.into());
            }
            let mut entry = json!({ "id": id, "name": self.label(&space["name"], id) });
            if space["kind"] == "flatcrate" {
                if !flatcrate(id) {
                    continue;
                }
                entry["kind"] = json!("flatcrate");
                if let Some(mode) = space.get("files") {
                    if !matches!(mode.as_str(), Some("read" | "write")) {
                        return Err(BAD_REPLY.into());
                    }
                    entry["files"] = mode.clone();
                }
            } else if id.starts_with("crate-") {
                // A missing or malformed kind must not downgrade to personal policy.
                continue;
            }
            spaces.push(entry);
        }
        Ok(Value::Array(spaces))
    }

    pub async fn files(&self, space: &str, folder: &str) -> Result<Value, String> {
        if self.file_space() != Some(space)
            || !valid_id(space)
            || (!folder.is_empty() && !valid_path(folder))
        {
            return Err("Invalid workspace or folder name.".into());
        }
        let response = self
            .send(Method::GET, &format!("/workspaces/{space}"), 30, |r| {
                r.query(&[("path", folder)])
            })
            .await?;
        let result = self.read_json(response).await?;
        let files = result["files"]
            .as_array()
            .ok_or("Could not list this folder.")?;
        let prefix = if folder.is_empty() {
            String::new()
        } else {
            format!("{folder}/")
        };
        Ok(Value::Array(
            files
                .iter()
                .filter_map(|file| {
                    let name = file["name"].as_str()?;
                    let path = file["path"].as_str()?;
                    if name.contains('/')
                        || !valid_path(path)
                        || path.strip_prefix(&prefix) != Some(name)
                        || path.contains(self.key())
                    {
                        return None;
                    }
                    Some(
                        json!({ "path": path, "name": name, "size": file["size"].as_u64(),
                "directory": file["directory"] == true }),
                    )
                })
                .collect(),
        ))
    }

    pub async fn download(&self, space: &str, path: &str, limit: usize) -> Result<Vec<u8>, String> {
        if self.file_space() != Some(space) || !valid_id(space) || !valid_path(path) {
            return Err("Invalid workspace or file name.".into());
        }
        let response = self
            .send(Method::GET, &format!("/workspaces/{space}"), 120, |r| {
                r.query(&[("path", path), ("download", "1")])
            })
            .await?;
        read_body(response, limit.min(FILE_LIMIT)).await
    }

    pub async fn upload(&self, space: &str, path: &str, bytes: Vec<u8>) -> Result<(), String> {
        if self.file_space() != Some(space) || !valid_id(space) || !valid_path(path) {
            return Err("Invalid workspace or file name.".into());
        }
        if bytes.len() > FILE_LIMIT {
            return Err("Choose a file up to 50 MB.".into());
        }
        let response = self
            .send(Method::POST, &format!("/workspaces/{space}"), 120, |r| {
                r.query(&[("path", path)])
                    .header(CONTENT_TYPE, "application/octet-stream")
                    .body(bytes)
            })
            .await?;
        read_body(response, JSON_LIMIT).await?;
        Ok(())
    }

    pub async fn mcp(&self, service: &str, body: Value) -> Result<Value, String> {
        let version = self
            .services
            .get(service)
            .ok_or("This company connection is unavailable.")?;
        let method = body["method"].as_str().ok_or("Invalid MCP request.")?;
        let timeout = if method == "tools/call" { 120 } else { 30 };
        let protocol = *version.lock().map_err(|_| BAD_REPLY)?;
        let payload = encode(&body)?;
        let response = self
            .send(Method::POST, &format!("/mcp/{service}"), timeout, |req| {
                let req = req
                    .header(CONTENT_TYPE, "application/json")
                    .header(ACCEPT, "application/json, text/event-stream")
                    .body(payload);
                if method == "initialize" {
                    req
                } else {
                    req.header("mcp-protocol-version", protocol)
                }
            })
            .await?;
        let reply = if is_sse(&response) {
            let mut reply = None;
            read_events(response, |data| {
                let event: Value = serde_json::from_str(data).map_err(|_| BAD_STREAM)?;
                if !event["id"].is_null() && event["id"] == body["id"] {
                    reply = Some(event);
                    return Ok(true);
                }
                Ok(false)
            })
            .await?;
            reply.ok_or(BAD_STREAM)?
        } else {
            self.read_json(response).await?
        };
        if reply.is_null() && body["id"].is_null() {
            return Ok(Value::Null);
        }
        if reply["id"] != body["id"] || !reply["error"].is_null() || reply.get("result").is_none() {
            return Err("The company connection returned an invalid reply.".into());
        }
        if method == "initialize" {
            *version.lock().map_err(|_| BAD_REPLY)? =
                match reply["result"]["protocolVersion"].as_str() {
                    Some("2025-03-26") => "2025-03-26",
                    Some(MCP_VERSION) => MCP_VERSION,
                    Some("2025-11-25") => "2025-11-25",
                    _ => return Err("Unsupported company connection version.".into()),
                };
        }
        Ok(reply)
    }

    pub fn chat_model(&self, id: &str, effort: &Value) -> Result<&Model, String> {
        let model = self
            .models
            .iter()
            .find(|m| m.id == id)
            .ok_or("Choose an assigned model.")?;
        if !effort.is_null()
            && !model.reasoning.as_ref().is_some_and(|policy| {
                !policy.locked && policy.levels.iter().any(|level| effort == level)
            })
        {
            return Err(
                "Reasoning settings changed. Review the model before sending again.".into(),
            );
        }
        Ok(model)
    }

    pub async fn complete(
        &self,
        model: &str,
        effort: &Value,
        messages: &[Value],
        tools: &[Value],
        stream: bool,
        delta: impl Fn(&str) + Send + Sync,
    ) -> Result<Value, String> {
        let selected = self.chat_model(model, effort)?;
        if !tools.is_empty() && !selected.tools {
            return Err("This model does not support tools.".into());
        }
        #[derive(Serialize)]
        struct Chat<'a> {
            model: &'a str,
            #[serde(skip_serializing_if = "Option::is_none")]
            reasoning_effort: Option<&'a str>,
            messages: &'a [Value],
            stream: bool,
            #[serde(skip_serializing_if = "Option::is_none")]
            tools: Option<&'a [Value]>,
            #[serde(skip_serializing_if = "Option::is_none")]
            parallel_tool_calls: Option<bool>,
        }
        let body = encode(&Chat {
            model,
            reasoning_effort: effort.as_str(),
            messages,
            stream,
            tools: (!tools.is_empty()).then_some(tools),
            parallel_tool_calls: (self.managed() && !tools.is_empty()).then_some(false),
        })?;
        self.check_text(std::str::from_utf8(&body).map_err(|_| BAD_REPLY)?)?;
        let route = if self.managed() {
            "/openai/chat/completions"
        } else {
            "/chat/completions"
        };
        // The Gateway gives inference ten minutes. Include time for the
        // queue and return trip, without retrying a submitted turn.
        let seconds = if self.managed() { 630 } else { 180 };
        let response = self
            .send(Method::POST, route, seconds, |r| {
                r.header(CONTENT_TYPE, "application/json").body(body)
            })
            .await?;
        if stream && is_sse(&response) {
            let mut completion = Completion::default();
            let mut emitted = 0;
            let done = read_events(response, |data| {
                let done = completion.event(data, &|_| {})?;
                let pending = &completion.content[emitted..];
                self.check_text(pending)?;
                // Hold only a possible key prefix across SSE boundaries.
                let mut end = pending.len();
                if self.key().len() >= 8 {
                    let first = end.saturating_sub(self.key().len() - 1);
                    for i in first..end {
                        if self.key().as_bytes().starts_with(&pending.as_bytes()[i..]) {
                            end = i;
                            break;
                        }
                    }
                }
                if end > 0 {
                    delta(&pending[..end]);
                    emitted += end;
                }
                Ok(done)
            })
            .await?;
            let result = completion.finish(done)?;
            let message = &result["choices"][0]["message"];
            self.check_text(&message.to_string())?;
            if let Some(rest) = message["content"].as_str().and_then(|s| s.get(emitted..)) {
                if !rest.is_empty() {
                    delta(rest);
                }
            }
            return Ok(result);
        }
        let result = self.read_json(response).await?;
        let choice = &result["choices"][0];
        let message = &choice["message"];
        self.check_text(&message.to_string())?;
        if !choice["error"].is_null()
            || choice["finish_reason"] == "error"
            || !message.is_object()
            || !message["error"].is_null()
        {
            return Err(
                "The model could not answer. Check your model access and try again.".into(),
            );
        }
        validate_calls(&message["tool_calls"])?;
        if stream {
            if let Some(text) = message["content"].as_str().filter(|s| !s.is_empty()) {
                delta(text);
            }
        }
        Ok(result)
    }

    async fn read_json(&self, response: Response) -> Result<Value, String> {
        let status = response.status().as_u16();
        let bytes = read_body(response, JSON_LIMIT).await?;
        if bytes.is_empty() && matches!(status, 202 | 204) {
            return Ok(Value::Null);
        }
        let data: Value =
            serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes))
                .map_err(|_| BAD_REPLY)?;
        if !data["error"].is_null() {
            return Err(match (self.managed(), data["error"]["code"].as_str()) {
                (true, Some("flatcode_off")) => "revoked",
                (false, Some("invalid_api_key" | "authentication_error")) => "provider_key",
                _ => "The server reported an error. Check your access and try again.",
            }
            .into());
        }
        Ok(data)
    }

    async fn send(
        &self,
        method: Method,
        route: &str,
        seconds: u64,
        configure: impl FnOnce(RequestBuilder) -> RequestBuilder,
    ) -> Result<Response, String> {
        let direct_route = matches!(route, "/models" | "/chat/completions");
        let account_route = route == "/approvals" || route.starts_with("/scheduled-tasks");
        let account_list =
            method == Method::GET && matches!(route, "/approvals" | "/scheduled-tasks");
        if self.managed() == direct_route
            || (self.managed()
                && !matches!(route, "/session" | "/workspaces")
                && !account_route
                && self.space.is_none())
        {
            return Err("A connected FlatClaw session is required.".into());
        }
        let mut builder = self
            .http
            .request(method, format!("{}{route}", self.base))
            .timeout(Duration::from_secs(seconds));
        if !self.key().is_empty() {
            builder = builder.bearer_auth(self.key());
        }
        if self.managed() {
            builder = builder
                .header("x-flatcode-panel", PANEL)
                .header("x-flatcode-device", self.device());
            if route.starts_with("/openai/") || route.starts_with("/mcp/") {
                if let Some(id) = self.space().filter(|id| flatcrate(id)) {
                    builder = builder.header(WORKSPACE, id);
                }
            }
        }
        let mut request = configure(builder).build().map_err(network_error)?;
        let mut retries = if route == "/openai/chat/completions" {
            2
        } else {
            0
        };
        loop {
            let retry = if retries > 0 {
                request.try_clone()
            } else {
                None
            };
            let response = self.http.execute(request).await.map_err(|error| {
                if !error.is_timeout() {
                    return network_error(error);
                }
                if route.starts_with("/mcp/") {
                    "The service request timed out. Check its status before retrying.".into()
                } else if route.ends_with("/chat/completions") {
                    "The model timed out. Try a shorter section or lower the reasoning effort."
                        .into()
                } else {
                    network_error(error)
                }
            })?;
            let status = response.status().as_u16();
            if response.status().is_success() || (route == "/session" && status == 304) {
                return Ok(response);
            }
            if self.managed() && status == 401 {
                return Err("revoked".into());
            }
            // The key is still valid. Treating this as a revocation would erase a
            // saved key that only an administrator can issue again.
            if self.managed() && status == 426 {
                return Err(UPDATE_NEEDED.into());
            }
            if self.managed() && account_list && status == 404 {
                return Err("member_page".into());
            }
            if !self.managed() && matches!(status, 401 | 403) {
                return Err("provider_key".into());
            }
            // Never surface upstream bodies, diagnostics, URLs or authorization data in errors.
            if self.managed() && !response.status().is_redirection() {
                let after = response
                    .headers()
                    .get(RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(1)
                    .max(1);
                let error = match read_body(response, 64 * 1024).await {
                    Ok(raw) => serde_json::from_slice::<Value>(&raw).unwrap_or(Value::Null),
                    Err(_) if status == 403 && account_route => {
                        return Err("Your agent could not authorize this request.".into())
                    }
                    Err(_) if status == 403 => return Err("policy".into()),
                    Err(err) => return Err(err),
                };
                let code = &error["error"]["code"];
                if code == "flatcode_off" {
                    return Err("revoked".into());
                }
                if status == 403 && account_route {
                    return Err(if code == "no_agent" {
                        "Your account needs an assigned agent. Ask your administrator."
                    } else {
                        "Your account does not have access to this agent action. Refresh your connection."
                    }.into());
                }
                if status == 403 {
                    return Err("policy".into());
                }
                if status == 429 && code == "limit_reached" {
                    return Err("This request exceeds your weekly token limit. Check your usage in FlatClaw before trying again.".into());
                }
                if status == 429 && code == "busy" {
                    if let Some(next) = retry.filter(|_| after <= 30) {
                        retries -= 1;
                        request = next;
                        tokio::time::sleep(Duration::from_secs(after)).await;
                        continue;
                    }
                    return Err(format!(
                        "The Gateway is busy. Try again in {after} seconds."
                    ));
                }
                if code == "inference_unavailable" || code == "upstream_error" {
                    return Err("Your assigned model is unavailable. Ask your administrator to check FlatClaw Gateway.".into());
                }
            }
            return Err(match status {
                300..=399 => "The server redirected the request. Check the address.".into(),
                404 if route == "/scheduled-tasks" => "This Gateway does not offer desktop scheduled tasks yet. Use Scheduled tasks in the Portal.".into(),
                404 if route.starts_with("/scheduled-tasks/") => "Task no longer available. Refresh the list.".into(),
                400 if route.starts_with("/scheduled-tasks") => "Check the task name, instruction, time and schedule.".into(),
                409 if route.starts_with("/scheduled-tasks") => "The task changed. Refresh before trying again.".into(),
                409 if self.managed() && route.starts_with("/workspaces/") => {
                    "That file already exists. Rename your copy and upload it again.".into()
                }
                409 if self.managed() => "Your access or this model's settings changed. Refresh this project and try again.".into(),
                400 if self.managed() && route.starts_with("/workspaces/") => "The team folder does not accept this file or folder name. Rename it and try again.".into(),
                404 if self.managed() && route.starts_with("/workspaces/") => "That file or folder is no longer available. Refresh the folder.".into(),
                413 => "This request is too large. Try a smaller file or a new chat.".into(),
                429 => "The rate limit or quota was reached. Please try again later.".into(),
                _ => format!("The server returned HTTP {status}. Check the address or try again."),
            });
        }
    }
}

fn network_error(err: reqwest::Error) -> String {
    if err.is_timeout() {
        "The server took too long to respond. Please try again.".into()
    } else {
        "Could not reach the server. Check the address, network and server certificate.".into()
    }
}

fn encode(value: &impl Serialize) -> Result<Vec<u8>, String> {
    struct Body(Vec<u8>);
    impl std::io::Write for Body {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            if bytes.len() > JSON_LIMIT - self.0.len() {
                return Err(std::io::ErrorKind::WriteZero.into());
            }
            self.0.extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut body = Body(Vec::new());
    serde_json::to_writer(&mut body, value).map_err(|_| "The request exceeds 8 MiB.")?;
    Ok(body.0)
}

// Apply the same byte budget to chunked, fixed-length and streaming replies.
async fn receive(
    mut response: Response,
    mut remaining: usize,
    mut consume: impl FnMut(&[u8]) -> Result<bool, String>,
) -> Result<bool, String> {
    if response
        .content_length()
        .is_some_and(|len| len > remaining as u64)
    {
        return Err(TOO_LARGE.into());
    }
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        remaining = remaining.checked_sub(chunk.len()).ok_or(TOO_LARGE)?;
        if consume(&chunk)? {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) async fn read_body(response: Response, limit: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    receive(response, limit, |chunk| {
        bytes.extend_from_slice(chunk);
        Ok(false)
    })
    .await?;
    Ok(bytes)
}

fn is_sse(response: &Response) -> bool {
    response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(';').next())
        .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("text/event-stream"))
}

#[derive(Default)]
struct Events {
    line: Vec<u8>,
    data: String,
    cr: bool,
    started: bool,
}

impl Events {
    // Split bytes before decoding: a network chunk can end mid-UTF-8, mid-CRLF or mid-event.
    fn feed(
        &mut self,
        bytes: &[u8],
        handle: &mut impl FnMut(&str) -> Result<bool, String>,
    ) -> Result<bool, String> {
        for &byte in bytes {
            let after_cr = self.cr;
            self.cr = byte == b'\r';
            if after_cr && byte == b'\n' {
                continue;
            }
            if !matches!(byte, b'\r' | b'\n') {
                self.line.push(byte);
                continue;
            }
            let mut line = std::str::from_utf8(&self.line).map_err(|_| BAD_STREAM)?;
            if !self.started {
                line = line.strip_prefix('\u{feff}').unwrap_or(line);
                self.started = true;
            }
            if let Some(part) = line.strip_prefix("data:") {
                self.data.push_str(part.strip_prefix(' ').unwrap_or(part));
                self.data.push('\n');
            } else if line
                .strip_prefix("event:")
                .is_some_and(|event| event.trim() == "error")
            {
                return Err(BAD_STREAM.into());
            } else if line.is_empty() {
                let payload = self.data.trim();
                if !payload.is_empty() && handle(payload)? {
                    return Ok(true);
                }
                self.data.clear();
            }
            self.line.clear();
        }
        Ok(false)
    }
}

async fn read_events(
    response: Response,
    mut handle: impl FnMut(&str) -> Result<bool, String>,
) -> Result<bool, String> {
    let mut events = Events::default();
    if receive(response, JSON_LIMIT, |chunk| {
        events.feed(chunk, &mut handle)
    })
    .await?
    {
        return Ok(true);
    }
    events.feed(b"\n\n", &mut handle)
}

fn provider_executed(call: &Value) -> bool {
    ["providerExecuted", "provider_executed"]
        .iter()
        .any(|field| {
            let flag = &call[*field];
            !flag.is_null() && flag.as_bool() != Some(false)
        })
}

fn validate_calls(value: &Value) -> Result<(), String> {
    if value.is_null() {
        return Ok(());
    }
    let calls = value.as_array().ok_or(BAD_TOOLS)?;
    if calls.len() > 128 {
        return Err(BAD_TOOLS.into());
    }
    let mut ids = HashSet::new();
    for call in calls {
        let id = call["id"].as_str().ok_or(BAD_TOOLS)?;
        let function = &call["function"];
        if id.is_empty()
            || !ids.insert(id)
            || call["type"] != "function"
            || provider_executed(call)
            || function["name"].as_str().unwrap_or_default().is_empty()
            || !function["arguments"].is_string()
        {
            return Err(BAD_TOOLS.into());
        }
    }
    Ok(())
}

#[derive(Default)]
struct ToolCall {
    id: String,
    name: String,
    arguments: String,
}

#[derive(Default)]
struct Completion {
    metadata: Value,
    content: String,
    summary: String,
    refusal: String,
    calls: Vec<ToolCall>,
    finish_reason: Option<String>,
    seen: bool,
}

impl Completion {
    fn append_tool(&mut self, part: &Value, position: usize) -> Result<(), String> {
        let index = match &part["index"] {
            Value::Null => position,
            index => index.as_u64().filter(|&i| i < 128).ok_or(BAD_TOOLS)? as usize,
        };
        let function = &part["function"];
        if !part.is_object()
            || index >= 128
            || provider_executed(part)
            || (!part["type"].is_null() && part["type"] != "function")
            || (!function.is_null() && !function.is_object())
        {
            return Err(BAD_TOOLS.into());
        }
        if index >= self.calls.len() {
            self.calls.resize_with(index + 1, ToolCall::default);
        }
        let call = &mut self.calls[index];
        // Some providers repeat IDs and names verbatim. Arguments are always fragments.
        for (target, fragment) in [
            (&mut call.id, &part["id"]),
            (&mut call.name, &function["name"]),
        ] {
            if !fragment.is_null() {
                let text = fragment.as_str().ok_or(BAD_TOOLS)?;
                if text != target.as_str() {
                    target.push_str(text);
                }
            }
        }
        if !function["arguments"].is_null() {
            call.arguments
                .push_str(function["arguments"].as_str().ok_or(BAD_TOOLS)?);
        }
        Ok(())
    }

    fn event(&mut self, data: &str, emit: &impl Fn(&str)) -> Result<bool, String> {
        if data == "[DONE]" {
            return Ok(true);
        }
        let mut chunk: Value = serde_json::from_str(data).map_err(|_| BAD_STREAM)?;
        if !chunk["error"].is_null() {
            return Err(BAD_STREAM.into());
        }
        for field in ["id", "model", "created", "usage"] {
            if !chunk[field].is_null() {
                self.metadata[field] = chunk[field].take();
            }
        }
        let choices = chunk["choices"].as_array().ok_or(BAD_STREAM)?;
        let Some(choice) = choices
            .iter()
            .find(|c| c.is_object() && (c["index"].is_null() || c["index"] == 0))
        else {
            return Ok(false); // Additional alternatives and usage-only events.
        };
        self.seen = true;
        let delta = &choice["delta"];
        if !choice["error"].is_null()
            || !delta["error"].is_null()
            || choice["finish_reason"] == "error"
            || (!delta.is_null() && !delta.is_object())
        {
            return Err(BAD_STREAM.into());
        }
        if !choice["finish_reason"].is_null() {
            self.finish_reason = Some(choice["finish_reason"].as_str().ok_or(BAD_STREAM)?.into());
        }
        if !delta["tool_calls"].is_null() {
            for (position, part) in delta["tool_calls"]
                .as_array()
                .ok_or(BAD_TOOLS)?
                .iter()
                .enumerate()
            {
                self.append_tool(part, position)?;
            }
        }
        if !delta["refusal"].is_null() {
            self.refusal
                .push_str(delta["refusal"].as_str().ok_or(BAD_STREAM)?);
        }
        if let Some(text) = delta["reasoning_summary"].as_str() {
            if self.summary.len() + text.len() <= 16_384 {
                self.summary.push_str(text);
            }
        }
        if !delta["content"].is_null() {
            let text = delta["content"].as_str().ok_or(BAD_STREAM)?;
            if !text.is_empty() {
                self.content.push_str(text);
                emit(text);
            }
        }
        Ok(false)
    }

    fn finish(mut self, done: bool) -> Result<Value, String> {
        if !self.seen || (!done && self.finish_reason.as_deref().unwrap_or_default().is_empty()) {
            return Err(BAD_STREAM.into());
        }
        let mut message = json!({ "role": "assistant", "content": null });
        if !self.summary.is_empty() {
            message["reasoning_summary"] = Value::String(self.summary);
        }
        if !self.content.is_empty() {
            message["content"] = Value::String(self.content);
        }
        if !self.refusal.is_empty() {
            message["refusal"] = Value::String(self.refusal);
        }
        let default_finish = if self.calls.is_empty() {
            "stop"
        } else {
            "tool_calls"
        };
        if !self.calls.is_empty() {
            message["tool_calls"] = Value::Array(
                self.calls
                    .into_iter()
                    .map(|call| {
                        json!({ "id": call.id, "type": "function",
                    "function": { "name": call.name, "arguments": call.arguments } })
                    })
                    .collect(),
            );
            validate_calls(&message["tool_calls"])?;
        }
        let mut choice = json!({ "index": 0, "finish_reason": self.finish_reason.as_deref().unwrap_or(default_finish) });
        choice["message"] = message;
        self.metadata["object"] = json!("chat.completion");
        self.metadata["choices"] = Value::Array(vec![choice]);
        Ok(self.metadata)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        thread,
    };

    fn gateway(address: &str) -> Value {
        json!({ "provider": "flatclaw", "address": address,
            "key": format!("flatcode_0123456789_{}", "a".repeat(43)) })
    }

    #[test]
    fn computer_policy_requires_a_recognized_scope_and_exact_command_rules() {
        let mut config = json!({"permission":{"bash":{"*":"ask","git status":"allow","git diff":"allow","sudo *":"deny"}}});
        let local = format!("local:{}", "a".repeat(32));
        let team = format!("crate-{}", "a".repeat(32));
        assert!(computer_policy(Some(&local), &config));
        assert!(!computer_policy(None, &config));
        for scope in ["legacy", "crate-unconfirmed", "local:", ""] {
            assert!(!computer_policy(Some(scope), &config));
        }
        for scope in [team.as_str(), "personal"] {
            assert_eq!(
                computer_policy(Some(scope), &config),
                cfg!(target_os = "linux")
            );
            assert!(!computer_policy(Some(scope), &json!({})));
        }
        config["permission"]["bash"]["*"] = json!("deny");
        assert!(!computer_policy(Some(&team), &config));
        assert!(!computer_policy(Some("personal"), &config));
        config["permission"]["bash"]["*"] = json!("ask");
        config["permission"]["bash"]["extra"] = json!("allow");
        assert!(!computer_policy(Some(&local), &config));
    }

    #[test]
    fn pins_provider_bases_and_separates_credentials() {
        let managed = Client::new(&gateway(" Test.invalid:443/ ")).unwrap();
        assert_eq!(managed.address, "https://test.invalid");
        assert_eq!(managed.device().len(), 36);
        for url in [
            "http://example.invalid",
            "https://user@example.invalid",
            "https://host/a",
            "https://host?query",
            "https://host#fragment",
            "file:///tmp",
        ] {
            assert!(Client::new(&gateway(url)).is_err());
        }
        let mut direct = json!({ "provider":"synthetic", "address":"https://ignored.invalid/",
            "model":"syn:large:text", "key":"test-only", "device":"ignored" });
        let client = Client::new(&direct).unwrap();
        assert_eq!(client.address, "https://api.synthetic.new/openai/v1");
        assert!(client.device().is_empty() && !client.managed());
        direct["provider"] = json!("openai");
        assert_eq!(
            Client::new(&direct).unwrap().address,
            "https://api.openai.com/v1"
        );
        direct["provider"] = json!("custom");
        direct["key"] = json!(managed.key());
        assert!(Client::new(&direct).is_err());
        direct["key"] = json!("");
        for url in [
            "http://localhost.invalid",
            "https://x/v1/chat/completions/",
            "https://x/v1?key=x",
        ] {
            direct["address"] = json!(url);
            assert!(Client::new(&direct).is_err());
        }
        direct["address"] = json!("http://[::1]:8080/v1/");
        assert_eq!(
            Client::new(&direct).unwrap().address,
            "http://[::1]:8080/v1"
        );
        assert!(valid_model("org/name@v1+new"));
        assert!(!valid_model(&"m".repeat(201)) && !valid_model("bad\nid"));
    }

    // One HTTP/1.1 response per connection. Keep the requests for assertions on the wire contract.
    fn server(
        replies: Vec<(u16, &'static str, &'static str)>,
    ) -> (String, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let task = thread::spawn(move || {
            let mut requests = Vec::new();
            for (status, headers, body) in replies {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&socket);
                let mut request = String::new();
                while !request.ends_with("\r\n\r\n") {
                    assert_ne!(reader.read_line(&mut request).unwrap(), 0);
                }
                let mut request = request.to_ascii_lowercase();
                let size = request
                    .lines()
                    .find_map(|s| s.strip_prefix("content-length: "))
                    .unwrap_or("0")
                    .parse::<usize>()
                    .unwrap();
                let mut bytes = vec![0; size];
                reader.read_exact(&mut bytes).unwrap();
                request.push_str(std::str::from_utf8(&bytes).unwrap());
                requests.push(request);
                let response = format!("HTTP/1.1 {status} Test\r\nConnection: close\r\n{headers}Content-Length: {}\r\n\r\n{body}", body.len());
                socket.write_all(response.as_bytes()).unwrap();
            }
            requests
        });
        (address, task)
    }

    const SSE: &str = "Content-Type: text/event-stream; charset=utf-8\r\n";

    #[tokio::test]
    async fn direct_key_is_never_sent_as_input_or_echoed_to_the_renderer() {
        let (address, server) = server(vec![
            (
                200,
                "",
                r#"{"choices":[{"message":{"content":"mock-provider-key"}}]}"#,
            ),
            (
                200,
                SSE,
                concat!(
                    "data: {\"choices\":[{\"delta\":{\"content\":\"prefix mock-pro\"}}]}\n\n",
                    "data: {\"choices\":[{\"delta\":{\"content\":\"vider-key\"}}]}\n\n",
                    "data: [DONE]\n\n"
                ),
            ),
        ]);
        let api = Client::new(&json!({"address":address,"provider":"custom","key":"mock-provider-key","model":"demo"})).unwrap();
        let emitted = Mutex::new(String::new());
        for input in [api.key(), "plain", "stream"] {
            let error = api
                .complete(
                    "demo",
                    &Value::Null,
                    &[json!({"role":"user","content":input})],
                    &[],
                    true,
                    |s| emitted.lock().unwrap().push_str(s),
                )
                .await
                .unwrap_err();
            assert!(!error.contains(api.key()));
        }
        assert_eq!(emitted.into_inner().unwrap(), "prefix ");
        for request in server.join().unwrap() {
            assert_eq!(request.matches(api.key()).count(), 1);
            assert!(request.contains("authorization: bearer mock-provider-key"));
        }
    }

    #[test]
    fn reasoning_rejects_inconsistent_or_unknown_policies() {
        for policy in [
            Value::Null,
            json!({"levels":[], "default":null, "locked":false}),
            json!({"levels":["low","high"], "default":"high", "locked":true}),
            json!({"levels":["high"], "default":"low", "locked":false}),
            json!({"levels":["high","high"], "default":null, "locked":false}),
            json!({"levels":["unknown"], "default":null, "locked":false}),
            json!({"levels":["max"], "default":"max"}),
        ] {
            assert!(Reasoning::parse(&policy).is_none());
        }
    }

    #[tokio::test]
    async fn reasoning_only_sends_permitted_explicit_overrides() {
        const POLICY: &str = r#"{
            "reasoning":{
              "selected":{"levels":["none","low","medium","high","xhigh","max"],"default":"medium","locked":false},
              "fixed":{"levels":["max"],"default":"max","locked":true},
              "absentAlias":{"levels":["high"],"default":null,"locked":false}
            },
            "config":{"model":"flatclaw/selected","provider":{"flatclaw":{"models":{"selected":{},"fixed":{},"plain":{}}}}}
        }"#;
        let ok = (200, "", r#"{"choices":[{"message":{"content":"ok"}}]}"#);
        let (address, server) = server(vec![(200, "", POLICY), ok, ok, ok, ok]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        client.refresh_for(Some("personal")).await.unwrap();
        assert!(!client.view.to_string().contains("absentAlias"));
        assert!(client.chat_model("fixed", &json!("max")).is_err());
        assert!(client.chat_model("plain", &json!("high")).is_err());
        for invalid in [json!(false), json!(["low"]), json!("HIGH"), json!("bad")] {
            assert!(client.chat_model("selected", &invalid).is_err());
        }
        for level in ["none", "low", "medium", "high", "xhigh", "max"] {
            assert!(client.chat_model("selected", &json!(level)).is_ok());
        }
        for (alias, effort) in [
            ("fixed", Value::Null),
            ("selected", Value::Null),
            ("selected", json!("none")),
            ("selected", json!("xhigh")),
        ] {
            client
                .complete(alias, &effort, &[], &[], false, |_| {})
                .await
                .unwrap();
        }
        let requests = server.join().unwrap();
        assert!(requests[1..3].iter().all(|r| !r.contains("reasoning")));
        assert!(requests[3].contains(r#""reasoning_effort":"none""#));
        assert!(requests[4].contains(r#""reasoning_effort":"xhigh""#));
    }

    const SESSION: &str = r#"{
        "instructions":"private prompt", "user":{"name":"User"}, "server":{"name":"Team"},
        "config":{"model":"flatclaw/company", "provider":{"flatclaw":{
            "options":{"baseURL":"https://ignored.invalid"}, "models":{
                "company":{}, "bad/id":{}, "vision":{"attachment":true,"modalities":{"input":["image"]},"tool_call":false}
            }}}, "mcp":{
            "office":{"type":"remote","enabled":true,"url":"${FLATCODE}/mcp/office"},
            "disabled":{"type":"remote","enabled":false,"url":"${FLATCODE}/mcp/disabled"},
            "other":{"type":"remote","enabled":true,"url":"https://ignored.invalid"}
        }}}"#;

    #[tokio::test]
    async fn policy_etag_mcp_and_chat_use_only_approved_routes() {
        let (address, server) = server(vec![
            (200, "ETag: \"v1\"\r\n", SESSION),
            (304, "", ""),
            (
                200,
                "",
                r#"{"id":1,"result":{"protocolVersion":"2025-03-26"}}"#,
            ),
            (202, "", ""),
            (
                200,
                SSE,
                "data: {\"method\":\"notice\"}\n\ndata: {\"id\":2,\"result\":{\"tools\":[]}}\n\n",
            ),
            (
                200,
                "",
                r#"{"choices":[{"message":{"role":"assistant","content":"ok"}}]}"#,
            ),
            (
                200,
                "ETag: \"v2\"\r\n",
                r#"{"config":{"model":"flatclaw/unknown"}}"#,
            ),
        ]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        assert!(client.refresh_for(Some("personal")).await.unwrap());
        assert!(!client.refresh().await.unwrap());
        assert_eq!(client.view["services"], json!(["office"]));
        assert_eq!(client.view["hasLookups"], true);
        assert_eq!(client.view["models"].as_array().unwrap().len(), 2);
        assert_eq!(client.view["models"][1]["images"], true);
        assert_eq!(client.instructions, "private prompt");
        for forbidden in [client.key(), "private prompt", "ignored.invalid"] {
            assert!(!client.view.to_string().contains(forbidden));
        }
        assert!(client.model("other").is_err());
        assert!(client
            .complete("other", &Value::Null, &[], &[], false, |_| {})
            .await
            .is_err());
        assert!(client
            .complete("vision", &Value::Null, &[], &[json!({})], false, |_| {})
            .await
            .is_err());
        let rpc = |id, method| json!({"jsonrpc":"2.0", "id":id, "method":method, "params":{}});
        assert!(client.mcp("other", rpc(1, "initialize")).await.is_err());
        client.mcp("office", rpc(1, "initialize")).await.unwrap();
        let init = json!({"jsonrpc":"2.0", "method":"notifications/initialized"});
        assert!(client.mcp("office", init).await.unwrap().is_null());
        let list = client.mcp("office", rpc(2, "tools/list")).await.unwrap();
        assert_eq!(list["result"]["tools"], json!([]));
        client
            .complete(
                "company",
                &Value::Null,
                &[],
                &[json!({})],
                false,
                |_| panic!(),
            )
            .await
            .unwrap();
        assert!(client.refresh().await.is_err());
        assert_eq!(client.etag.unwrap(), "\"v1\"");
        let requests = server.join().unwrap();
        assert!(requests.iter().all(|r| r.contains("/api/flatcode/v1/")
            && r.contains("x-flatcode-panel: 7.9.3")
            && r.contains("x-flatcode-device:")
            && r.contains("authorization: bearer flatcode_")));
        assert!(requests[1].contains("if-none-match: \"v1\""));
        assert!(requests.iter().all(|r| !r.contains("x-flatclaw-workspace")));
        for request in &requests {
            assert_eq!(
                request.contains("x-flatclaw-essentials: 1"),
                request.starts_with("get /api/flatcode/v1/session ")
            );
        }
        assert!(!requests[2].contains("mcp-protocol-version:"));
        assert!(requests[4].contains("mcp-protocol-version: 2025-03-26"));
        assert!(requests[5].contains("/openai/chat/completions "));
        assert!(requests[5].contains("\"parallel_tool_calls\":false"));
    }

    #[tokio::test]
    async fn private_policy_changes_invalidate_credentials_even_without_validators() {
        const A: &str = r#"{"toolRevision":"private-one","workspaceRevision":1,
            "config":{"model":"flatclaw/chat","provider":{"flatclaw":{"models":{"chat":{}}}}}}"#;
        const B: &str = r#"{"toolRevision":"private-two","workspaceRevision":1,
            "config":{"model":"flatclaw/chat","provider":{"flatclaw":{"models":{"chat":{}}}}}}"#;
        const C: &str = r#"{"toolRevision":"private-two","workspaceRevision":2,
            "config":{"model":"flatclaw/chat","provider":{"flatclaw":{"models":{"chat":{}}}}}}"#;
        let (address, server) =
            server(vec![(200, "", A), (200, "", A), (200, "", B), (200, "", C)]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        client.refresh_for(Some("personal")).await.unwrap();
        let original = client.policy_id;
        let view = client.view.clone();
        assert!(!client.refresh().await.unwrap());
        assert_eq!(original, client.policy_id);
        assert!(client.refresh().await.unwrap());
        assert_ne!(original, client.policy_id);
        let rotated = client.policy_id;
        assert!(client.refresh().await.unwrap());
        assert_ne!(rotated, client.policy_id);
        assert_eq!(view, client.view);
        assert!(!view.to_string().contains("private-one"));
        server.join().unwrap();
    }

    #[tokio::test]
    async fn local_and_quick_chat_have_no_server_file_scope_or_shared_consent() {
        let (address, server) = server(vec![(200, "", SESSION), (200, "", SESSION)]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        let local = "local:0123456789abcdef0123456789abcdef";
        for space in [local, "personal"] {
            assert!(client.refresh_for(Some(space)).await.unwrap());
            assert_eq!(client.file_space(), None);
            assert!(!client.file_consent.local_read);
            assert!(client.files(space, "").await.is_err());
            assert!(client.upload(space, "notes.md", vec![]).await.is_err());
            client.set_file_consent(FileConsent {
                project: space.into(),
                local_read: true,
                ..Default::default()
            });
        }
        assert!(server
            .join()
            .unwrap()
            .iter()
            .all(|r| !r.contains(local) && !r.contains(WORKSPACE)));
    }

    #[tokio::test]
    async fn scheduler_only_targets_the_connected_account_even_in_a_team() {
        let (address, server) = server(vec![(200, "", r#"{"tasks":[]}"#)]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        client.space = Some("crate-0123456789abcdef0123456789abcdef".into());
        let other = json!({"target":"other"});
        assert!(client
            .schedule("create", &Value::Null, &other)
            .await
            .is_err());
        client
            .schedule("list", &Value::Null, &Value::Null)
            .await
            .unwrap();
        let requests = server.join().unwrap();
        assert!(requests[0].starts_with("get /api/flatcode/v1/scheduled-tasks "));
        assert!(requests[0].contains("x-flatcode-device:"));
        assert!(!requests[0].contains(WORKSPACE));
    }

    #[tokio::test]
    async fn preview_checks_team_and_account_without_installing_a_policy() {
        const ID: &str = "crate-0123456789abcdef0123456789abcdef";
        const TEAM: &str = r#"{"workspaceId":"crate-0123456789abcdef0123456789abcdef",
            "user":{"id":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"},
            "instructions":"not for the renderer", "config":{"mcp":{
                "fireflies":{"type":"remote","enabled":true,"url":"${FLATCODE}/mcp/fireflies"},
                "figma":{"type":"remote","enabled":true,"url":"${FLATCODE}/mcp/figma","headers":{}},
                "essentials":{"type":"remote","enabled":true,"url":"${FLATCODE}/mcp/essentials"}
            }},"connectionAccess":{"fireflies":"read","figma":"write","unknown":"write"}}"#;
        let (address, server) = server(vec![
            (200, "ETag: \"team\"\r\n", TEAM),
            (403, "", "{}"),
            (304, "", ""),
            (200, "", TEAM),
            (200, "", TEAM),
        ]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        assert!(client.team_connections(ID).await.is_err());
        client.account = Some("0123456789abcdef".repeat(4));
        client.space = Some("personal".into());
        client.etag = Some(HeaderValue::from_static("\"personal\""));
        let before = client.policy_id;
        assert!(client.team_connections("personal").await.is_err());
        assert_eq!(
            client.team_connections(ID).await.unwrap(),
            json!({"services":["fireflies"],"connectionAccess":{"fireflies":"read"},
                   "connectionIssues":{},"connectionNames":{}})
        );
        let denied = client.team_connections(ID).await.unwrap_err();
        assert!(denied.contains("Team access changed"));
        assert!(client.team_connections(ID).await.is_err());
        let other = "crate-1123456789abcdef0123456789abcdef";
        assert!(client.team_connections(other).await.is_err());
        assert_eq!(client.space(), Some("personal"));
        assert_eq!(client.etag.as_ref().unwrap(), "\"personal\"");
        assert_eq!(client.policy_id, before);
        assert!(client.services.is_empty());
        assert!(client.instructions.is_empty());
        client.account = Some("f".repeat(64));
        assert_eq!(client.team_connections(ID).await.unwrap_err(), "revoked");
        let requests = server.join().unwrap();
        assert!(requests
            .iter()
            .all(|r| r.contains(WORKSPACE) && !r.contains("if-none-match")));
    }

    #[tokio::test]
    async fn flatcrate_routing_rejects_ambiguous_assignments_and_policy_downgrades() {
        const ID: &str = "crate-0123456789abcdef0123456789abcdef";
        const LIST: &str = r#"{"workspaces":[{"id":"personal"},{"id":"old"},
            {"id":"crate-0123456789abcdef0123456789abcdef","kind":"flatcrate","name":"Project"},
            {"id":"crate-0123456789abcdef0123456789abcdeA","kind":"flatcrate"},
            {"id":"crate-1123456789abcdef0123456789abcdef"},
            {"id":"crate-short","kind":"flatcrate"},{"id":"spoof","kind":"flatcrate"}]}"#;
        const POLICY: &str = r#"{"workspaceId":"crate-0123456789abcdef0123456789abcdef",
            "user":{"id":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"},
            "modelSources":{"real":"sglang","removed":"synthetic"},
            "config":{"model":"flatclaw/removed","provider":{"flatclaw":{"models":{"real":{}}}}}}"#;
        let (address, server) = server(vec![
            (200, "", LIST),
            (200, "ETag: \"same\"\r\n", POLICY),
            (304, "", ""),
            (200, "", POLICY),
            (200, "", SESSION),
            (200, "", r#"{"workspaces":[{"id":"team"},{"id":"team"}]}"#),
        ]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        assert_eq!(
            client.spaces().await.unwrap(),
            json!([
                {"id":"personal","name":"personal"}, {"id":"old","name":"old"},
                {"id":ID,"kind":"flatcrate","name":"Project"}
            ])
        );
        assert!(client.refresh_for(Some("crate-invalid")).await.is_err());
        assert!(client.refresh_for(Some(ID)).await.unwrap());
        assert_eq!(client.view["model"], "");
        assert_eq!(client.view["models"].as_array().unwrap().len(), 1);
        assert_eq!(client.view["models"][0]["source"], "sglang");
        assert!(client.files("old", "").await.is_err());
        assert!(client.download("old", "notes.txt", 100).await.is_err());
        assert!(client.upload("old", "notes.txt", vec![]).await.is_err());
        for _ in 0..3 {
            assert!(client.refresh_for(Some("old")).await.is_err());
            assert_eq!(client.space(), Some(ID));
        }
        assert!(client.spaces().await.is_err());
        client.clear_policy();
        assert!(client
            .complete("real", &Value::Null, &[], &[], false, |_| {})
            .await
            .is_err());
        let requests = server.join().unwrap();
        assert!(requests[0].contains("x-flatclaw-flatcrates: 1"));
        assert!(requests[1].contains(&format!("x-flatclaw-workspace: {ID}")));
        assert!(requests[2..]
            .iter()
            .all(|r| !r.contains("x-flatclaw-workspace") && !r.contains("if-none-match")));
    }

    #[tokio::test]
    async fn workspace_paths_are_query_values_and_downloads_are_bounded() {
        let (address, server) = server(vec![
            (200, "", SESSION),
            (200, "", r#"{"workspaces":[{"id":"team"},{"id":"../bad"}]}"#),
            (
                200,
                "",
                r#"{"files":[{"path":"a/b","name":"b","size":2},{"path":"b","name":"b"}]}"#,
            ),
            (201, "", "{}"),
            (200, "", "ok"),
            (200, "", "too big"),
        ]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        client.refresh_for(Some("team")).await.unwrap();
        assert_eq!(
            client.spaces().await.unwrap(),
            json!([{"id":"team", "name":"team"}])
        );
        for path in ["..", "/root", "a/../b", "a//b", "a\\b", "a\nb"] {
            assert!(client.files("team", path).await.is_err());
        }
        let files = client.files("team", "a").await.unwrap();
        assert_eq!(
            files,
            json!([{"name":"b", "path":"a/b", "directory":false, "size":2}])
        );
        let path = "a/b & #.csv";
        client.upload("team", path, b"raw".to_vec()).await.unwrap();
        assert_eq!(client.download("team", path, 2).await.unwrap(), b"ok");
        assert_eq!(
            client.download("team", path, 2).await.unwrap_err(),
            TOO_LARGE
        );
        let requests = server.join().unwrap();
        assert!(
            requests[3].contains("content-type: application/octet-stream")
                && requests[3].ends_with("raw")
        );
        assert!(requests[4].contains("?path=a%2fb+%26+%23.csv&download=1 "));
    }

    #[tokio::test]
    async fn direct_discovery_and_streaming_stay_on_the_original_connection() {
        let (address, server) = server(vec![
            (200, "", r#"{"data":["m",{"id":"org/model"},"org/model",null,"bad id","test-only"]}"#),
            (200, SSE, "data: {\"choices\":[{\"delta\":{\"content\":\"A\"}}]}\n\ndata: [DONE]\n\ndata: invalid\n\n"),
            (200, "", r#"{"choices":[{"message":{"content":"B"}}]}"#),
            (307, "Location: /unexpected\r\n", "test-only"), (401, "", "test-only"), (403, "", "test-only"),
            (200, "", r#"{"error":{"message":"test-only"},"data":["ignored"]}"#),
        ]);
        let mut client = Client::new(
            &json!({"provider":"custom", "address":format!("{address}/v1/"),
            "key":"test-only", "model":"m"}),
        )
        .unwrap();
        assert!(client.refresh().await.is_err() && client.spaces().await.is_err());
        assert!(client.chat_model("m", &json!("low")).is_err());
        let models = client.models().await.unwrap();
        assert_eq!(models.as_array().unwrap().len(), 2);
        assert_eq!(
            models[1],
            json!({"id":"org/model", "name":"org/model", "tools":true, "images":true})
        );
        assert_eq!(client.model(" new ").unwrap()["models"][0]["id"], "new");
        assert!(!client.view.to_string().contains(client.key()));
        let text = Mutex::new(String::new());
        for (model, expected) in [("org/model", "A"), ("new", "B")] {
            let answer = client
                .complete(model, &Value::Null, &[], &[], true, |s| {
                    text.lock().unwrap().push_str(s)
                })
                .await
                .unwrap();
            assert_eq!(answer["choices"][0]["message"]["content"], expected);
        }
        assert_eq!(text.into_inner().unwrap(), "AB");
        assert!(!client.models().await.unwrap_err().contains("test-only"));
        assert_eq!(client.models().await.unwrap_err(), "provider_key");
        assert_eq!(client.models().await.unwrap_err(), "provider_key");
        assert!(!client.models().await.unwrap_err().contains("test-only"));
        assert_eq!(client.view["model"], "new");
        let requests = server.join().unwrap();
        assert!(requests
            .iter()
            .all(|r| !r.contains("x-flatcode-") && r.contains("authorization: bearer test-only")));
        assert!(requests[0].starts_with("get /v1/models "));
        assert!(
            requests[1].starts_with("post /v1/chat/completions ")
                && !requests[1].contains("\"tools\"")
        );
    }

    #[tokio::test]
    async fn rejects_uncached_304_and_distinguishes_revocations_from_policy() {
        let (address, server) = server(vec![
            (304, "", ""),
            (403, "", "not json"),
            (401, "", ""),
            (426, "", ""),
            (403, "", r#"{"error":{"code":"flatcode_off"}}"#),
        ]);
        let mut client = Client::new(&gateway(&address)).unwrap();
        assert!(client.refresh().await.is_err());
        // A Gateway that needs a newer app is not a revocation: the saved key stays valid.
        for expected in ["policy", "revoked", UPDATE_NEEDED, "revoked"] {
            assert_eq!(client.refresh().await.unwrap_err(), expected);
        }
        server.join().unwrap();
    }

    #[test]
    fn fragmented_events_merge_interleaved_calls_without_emitting_arguments() {
        let mut events = Events::default();
        let mut completion = Completion::default();
        let output = Mutex::new(String::new());
        let data = concat!(
            "\u{feff}: ping\r\n\r\ndata: {\"choices\":[\r\ndata: {\"delta\":{\"content\":\"\u{96ea}\"}}]}\r\n\r\n",
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"b","function":{"name":"two","arguments":"{"}},{"index":0,"id":"a","function":{"name":"lo","arguments":"{\"n\":"}}]}}]}"#, "\r\r",
            r#"data: {"choices":[{"finish_reason":"tool_calls","delta":{"tool_calls":[{"index":0,"id":"1","function":{"name":"ok","arguments":"2}"}},{"index":1,"id":"b","function":{"name":"two","arguments":"}"}}]}}]}"#, "\n\n",
            "data: {\"choices\":[],\"usage\":{\"total_tokens\":4}}\n\ndata: [DONE]\n\n",
        );
        let mut done = false;
        for byte in data.as_bytes() {
            done = events
                .feed(&[*byte], &mut |s| {
                    completion.event(s, &|text| output.lock().unwrap().push_str(text))
                })
                .unwrap();
            if done {
                break;
            }
        }
        assert!(done);
        let result = completion.finish(done).unwrap();
        assert_eq!(output.into_inner().unwrap(), "\u{96ea}");
        assert_eq!(result["usage"]["total_tokens"], 4);
        assert_eq!(
            result["choices"][0]["message"]["tool_calls"],
            json!([
                {"id":"a1","type":"function","function":{"name":"look","arguments":"{\"n\":2}"}},
                {"id":"b","type":"function","function":{"name":"two","arguments":"{}"}}
            ])
        );
    }

    #[test]
    fn rejects_partial_or_invalid_tool_batches_and_oversized_input() {
        for part in [
            json!({"index":128}),
            json!({"index":-1}),
            json!({"providerExecuted":true}),
            json!({"function":{"arguments":{}}}),
        ] {
            assert!(Completion::default().append_tool(&part, 0).is_err());
        }
        let mut partial = Completion::default();
        partial
            .event(
                r#"{"choices":[{"delta":{"tool_calls":[{"id":"a","function":{"name":"x"}}]}}]}"#,
                &|_| panic!(),
            )
            .unwrap();
        assert!(partial.finish(false).is_err());
        let mut sparse = Completion::default();
        sparse.event(r#"{"choices":[{"delta":{"tool_calls":[{"index":1,"id":"b","function":{"name":"x"}}]}}]}"#, &|_| panic!()).unwrap();
        assert!(sparse.finish(true).is_err());
        assert!(Events::default()
            .feed(b"event: error\n", &mut |_| Ok(false))
            .is_err());
        assert!(Events::default()
            .feed(b"data: \xff\n", &mut |_| Ok(false))
            .is_err());
        assert!(encode(&"a".repeat(JSON_LIMIT)).is_err());
    }
}
