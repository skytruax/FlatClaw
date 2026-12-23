use super::{
    can_edit, notify, Call, Client, Host, Reply, Target, Tool, Turn, WebviewWindow, Workspace,
    INVALID, STALE,
};
use crate::Decision;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

// On Linux every project tool runs in bubblewrap. On the other systems the web
// search runs in the app itself and needs nothing installed, so the tools are
// always on offer there, and `definitions` leaves out what this system cannot run.
pub(crate) fn available() -> bool {
    !cfg!(target_os = "linux")
        || ["/usr/bin/bwrap", "/usr/bin/bash", "/usr/bin/python3"]
            .iter()
            .all(|p| Path::new(p).is_file())
}

// What `definitions` offers outside Linux. A shell is offered only where a
// sandbox for it exists: Seatbelt on macOS. Windows has none yet, so the shell
// is not offered there at all. No system runs a command without one.
#[cfg(not(target_os = "linux"))]
fn adapt(tools: &mut Vec<Tool>) {
    #[cfg(target_os = "macos")]
    let shell = super::seatbelt::available();
    #[cfg(not(target_os = "macos"))]
    let shell = false;
    tools.retain(|tool| tool.name == "web_search" || (tool.name == "bash" && shell));
    for tool in tools.iter_mut().filter(|tool| tool.name == "bash") {
        tool.description = "Run a Bash command, code or tests in this local project. Fresh offline shell with the system's Bash 3.2; system and Homebrew commands, then project node_modules/.bin. No sudo, home folder, /tmp (use $TMPDIR), network, local addresses or background services. Returns stdout, stderr and exitCode. Prefer file tools for edits.".into();
    }
}

/// The names of the project tools this system offers, for the wording of the
/// consent: a system without a shell must not be told about one.
pub(crate) fn names() -> Vec<String> {
    definitions().into_iter().map(|tool| tool.name).collect()
}

pub(super) fn enabled(api: &Client, input: &Value, project: Option<&str>) -> bool {
    let consent = &api.file_consent;
    consent.execution
        && api.view["projectTools"] == true
        && !consent.model.is_empty()
        && input["model"] == consent.model
        && project == Some(&consent.project)
        && input["project"] == consent.project
        && can_edit(input, api.managed())
        && (!api.managed() || api.space().is_some_and(crate::client::local_project))
}

pub(super) fn definitions() -> Vec<Tool> {
    let mut tools = Vec::new();
    let mut add = |name: &str, description: &str, required: &str, properties: Value| {
        tools.push(Tool {
            name: name.into(), alias: name.into(), description: description.into(),
            target: Target::Runtime, lookup: false,
            schema: json!({"type":"object","properties":properties,"required":[required],"additionalProperties":false}),
        });
    };
    let command = json!({"type":"string","minLength":1,"maxLength":8192});
    add("bash", "Run a Bash command, code or tests in this local project. Fresh offline shell; no sudo, home directory or background services. Returns stdout, stderr and exitCode. Prefer file tools for edits.", "command", json!({
        "command":command, "workdir":{"type":"string","description":"Project relative subdirectory. Defaults to project root."},
        "timeout":{"type":"integer","description":"Milliseconds","minimum":100,"maximum":120000}
    }));
    add("web_search", "Search the public web with DuckDuckGo. Only send public search terms, never project data or credentials.", "query", json!({"query":{"type":"string","maxLength":400}}));
    let actions = json!({"type":"array","items":{"type":"object"},"maxItems":16});
    if Path::new("/opt/google/chrome/chrome").is_file() {
        let mut browser_actions = actions.clone();
        browser_actions["maxItems"] = json!(12);
        add("chrome", "Inspect a page with a fresh headless Chrome. Use a project relative HTML path offline or public HTTPS without local files. Up to 12 actions: {type:'click',selector}, {type:'type',selector,text} or {type:'wait',ms}. Use CSS selectors.", "url", json!({"url":{"type":"string"},"actions":browser_actions}));
    }
    if Path::new("/usr/bin/Xvfb").is_file() {
        add("computer_use", "Launch a project GUI command on a fresh private 1024x768 desktop. Actions: {type:'click',x,y}, {type:'type',text} (ASCII), {type:'key',key:'ctrl+s'} or {type:'wait',ms}. Wait for startup before input. Returns window info and a screenshot to vision models.", "command", json!({"command":command,"actions":actions}));
    }
    #[cfg(not(target_os = "linux"))]
    adapt(&mut tools);
    tools
}

pub(super) fn online(name: &str, args: &Value) -> bool {
    name == "web_search"
        || (name == "chrome"
            && args["url"]
                .as_str()
                .is_some_and(|s| s.starts_with("https://")))
}

pub(super) fn git_read(name: &str, args: &Value) -> bool {
    name == "bash" && matches!(args["command"].as_str(), Some("git status" | "git diff"))
}

fn clean(s: &str) -> bool {
    !s.chars().any(|c| (c.is_control() && c != '\n') || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{200b}'..='\u{200f}' | '\u{feff}'))
}

fn relative(s: &str) -> bool {
    s.len() <= 900
        && !s.contains(['\\', ':', '\n'])
        && s.split('/').all(|part| !part.is_empty() && part != "..")
}

pub(super) fn validate(name: &str, args: &Value) -> Result<(), String> {
    let fields = args.as_object().ok_or(INVALID)?;
    let keys: &[&str] = match name {
        "bash" => &["command", "workdir", "timeout"],
        "computer_use" => &["command", "actions"],
        "web_search" => &["query"],
        "chrome" => &["url", "actions"],
        _ => return Err(INVALID.into()),
    };
    let input = args[keys[0]].as_str().ok_or(INVALID)?;
    if fields.keys().any(|key| !keys.contains(&key.as_str()))
        || input.trim().is_empty()
        || !clean(input)
        || input.len() > 8192
        || args
            .get("workdir")
            .is_some_and(|v| !v.as_str().is_some_and(|s| clean(s) && relative(s)))
        || args
            .get("timeout")
            .is_some_and(|v| !v.as_u64().is_some_and(|n| (100..=120000).contains(&n)))
        || args.get("actions").is_some_and(|v| {
            !v.as_array().is_some_and(|a| {
                a.len() <= 16 && a.iter().all(|v| v.is_object() && clean(&v.to_string()))
            })
        })
    {
        return Err(INVALID.into());
    }
    if keys[0] == "command"
        && input
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
            .any(|word| word == "sudo")
    {
        return Err("sudo is not allowed in project commands.".into());
    }
    if name == "web_search" && (input.chars().count() > 400 || input.contains('\n')) {
        return Err(INVALID.into());
    }
    if name == "chrome" {
        if online(name, args) {
            let url = reqwest::Url::parse(input).map_err(|_| INVALID)?;
            if input.contains(['\\', '\n'])
                || !url.username().is_empty()
                || url.password().is_some()
                || url.port().is_some()
                || url.domain().is_none()
            {
                return Err(INVALID.into());
            }
        } else if !relative(input) {
            return Err(INVALID.into());
        }
    }
    Ok(())
}

// Never promote patterns, shell prefixes, or requests containing git to a
// blanket allowance. Scripts can change between runs even for an exact match.
fn remember_key(name: &str, args: &Value) -> Option<[u8; 32]> {
    let command = args["command"].as_str()?;
    (name == "bash" && !git_read(name, args) && !command.contains("git"))
        .then(|| Sha256::digest(args.to_string()).into())
}

impl Turn {
    pub(super) async fn execute_project(
        &mut self,
        host: &Host,
        window: &WebviewWindow,
        workspace: &mut Workspace,
        call: Call,
    ) -> Reply {
        let name = self.tools[call.tool].name.clone();
        let api = workspace.client.as_ref().ok_or(STALE)?;
        if !enabled(api, &self.input, workspace.project_id())
            || (api.key().len() >= 8 && call.args.to_string().contains(api.key()))
        {
            return Err(STALE.into());
        }
        let folder = workspace.local_folder().ok_or(STALE)?.clone();
        let project = folder.info();
        let remember = remember_key(&name, &call.args);
        let automatic = git_read(&name, &call.args)
            || remember.is_some_and(|id| api.file_consent.commands.contains(&id));
        let mut step =
            json!({"name":name,"target":"project tools","outcome":"Running","automatic":automatic});
        let choice = if automatic {
            Decision::Once
        } else {
            host.review(window,json!({"scope":"execution","project":project["name"],"name":name,"arguments":call.args,
                "online":online(&name,&call.args),"remember":remember.is_some() && api.file_consent.commands.len()<64})).await?
        };
        if choice == Decision::Deny {
            step["outcome"] = json!("Declined");
            notify(window, json!({"step":step}))?;
            self.activity.push(step);
            return Ok(
                json!({"terminal":{"text":"Project action declined. No further tools ran."}}),
            );
        }
        if api.managed() {
            self.revalidate(workspace, window).await?;
        }
        let api = workspace.client.as_ref().ok_or(STALE)?;
        if !enabled(api, &self.input, workspace.project_id()) {
            return Err(STALE.into());
        }
        let images = api
            .chat_model(
                self.input["model"].as_str().ok_or(STALE)?,
                &self.input["reasoningEffort"],
            )?
            .images;
        if choice == Decision::Remember {
            let commands = &mut workspace
                .client
                .as_mut()
                .ok_or(STALE)?
                .file_consent
                .commands;
            if commands.len() >= 64 {
                return Err(STALE.into());
            }
            commands.insert(remember.ok_or(INVALID)?);
        }
        notify(window, json!({"step":step}))?;
        if matches!(name.as_str(), "bash" | "computer_use") && !git_read(&name, &call.args) {
            self.versions.clear();
            workspace.undo = None;
        }
        let result = run(&folder, &name, &call.args, images).await;
        let key = workspace.client.as_ref().ok_or(STALE)?.key();
        let reply = result.and_then(|reply| {
            if key.len() >= 8 && reply["output"].as_str().is_some_and(|s| s.contains(key)) {
                return Err(INVALID.into());
            }
            Ok(reply)
        });
        step["outcome"] = json!(if reply.as_ref().is_ok_and(|v| v["failed"] != true) {
            "Completed"
        } else {
            "Failed"
        });
        notify(window, json!({"step":step}))?;
        self.activity.push(step);
        reply
    }
}

#[cfg(target_os = "linux")]
use super::sandbox::run;

// The search asks DuckDuckGo from the app. It touches no file and starts no
// program, so it needs no sandbox. A command is another matter.
#[cfg(not(target_os = "linux"))]
async fn run(folder: &super::Folder, name: &str, args: &Value, _images: bool) -> Reply {
    match name {
        "web_search" => Ok(super::websearch::run(args).await),
        #[cfg(target_os = "macos")]
        "bash" => super::seatbelt::run(folder, args).await,
        _ => {
            let _ = folder;
            Err("Project commands are not available on this system.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_approvals_never_expand_to_scripts_or_other_directories() {
        let command = json!({"command":"node test.js"});
        let key = remember_key("bash", &command).unwrap();
        assert_ne!(
            Some(key),
            remember_key("bash", &json!({"command":"node test.js", "workdir":"src"}))
        );
        for name in ["web_search", "chrome", "computer_use"] {
            assert_eq!(remember_key(name, &command), None);
        }
        assert!(git_read("bash", &json!({"command":"git status"})));
        for text in [
            "git status; pwd",
            "git diff > report",
            "git push",
            "git status\nls",
        ] {
            assert!(!git_read("bash", &json!({"command":text})));
            assert!(remember_key("bash", &json!({"command":text})).is_none());
        }
        for args in [
            json!({"command":"sudo pwd"}),
            json!({"command":"pwd", "network":true}),
            json!({"command":"pwd", "workdir":"../x"}),
            json!({"command":"pwd", "workdir":"/tmp"}),
            json!({"command":"pwd", "timeout":120001}),
            json!({"command":"pwd\u{202e}"}),
        ] {
            assert!(validate("bash", &args).is_err());
        }
        assert!(validate("chrome", &json!({"url":"file:///etc/passwd"})).is_err());
        assert!(validate("chrome", &json!({"url":"https://user:pass@example.org"})).is_err());
        assert!(validate("chrome", &json!({"url":"app/index.html"})).is_ok());
        assert!(!online("bash", &json!({"url":"https://example.org"})));
        assert!(!online("chrome", &json!({"url":"index.html"})));
        assert!(online("web_search", &json!({"query":"hello"})));
    }

    #[test]
    fn execution_requires_explicit_current_project_and_agent_mode() {
        let mut client = Client::new(&json!({"provider":"custom", "address":"http://127.0.0.1:8888/v1", "key":"", "model":"fixture"})).unwrap();
        client.view["projectTools"] = json!(true);
        client.file_consent.project = "local".into();
        client.file_consent.model = "fixture".into();
        client.file_consent.local_write = true;
        let mut input =
            json!({"project":"local", "mode":"agent", "model":"fixture", "editorClean":true});
        assert!(!enabled(&client, &input, Some("local")));
        client.file_consent.execution = true;
        assert!(enabled(&client, &input, Some("local")));
        assert!(!enabled(&client, &input, Some("other")));
        for (field, value) in [
            ("mode", json!("plan")),
            ("mode", json!("chat")),
            ("editorClean", json!(false)),
            ("model", json!("other")),
        ] {
            let original = input[field].take();
            input[field] = value;
            assert!(!enabled(&client, &input, Some("local")));
            input[field] = original;
        }
        client.set_file_consent(Default::default());
        assert!(!enabled(&client, &input, Some("local")));
    }
}
