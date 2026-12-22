use super::{notify, Client, Target, Tool, WebviewWindow, INVALID, MIB, STALE};
use crate::client::reviewed_lookup;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use uuid::Uuid;

const SEARCH: &str = "find_company_tools";
const PAGE_SIZE: usize = 16;
const PAGE_BYTES: usize = 64 * 1024;
const CATALOG_LIMIT: usize = 2048;
const TOO_LARGE: &str = "The company tool catalog exceeds the discovery limit.";

fn selector(api: &Client) -> Tool {
    Tool {
        alias: SEARCH.into(),
        target: Target::Search,
        lookup: false,
        name: SEARCH.into(),
        description: "Find and enable company tools for one assigned service. Use a short keyword or exact tool name, or omit query to browse. Call alone. This replaces the previous selection; use only newly listed functions. Does not perform an action.".into(),
        schema: json!({"type":"object","additionalProperties":false,"required":["service"],
            "properties":{
                "service":{"type":"string","enum":api.services().collect::<Vec<_>>()},
                "query":{"type":"string","maxLength":128},
                "offset":{"type":"integer","minimum":0,"maximum":CATALOG_LIMIT,"description":"Use nextOffset from a previous search with the same query."}
            }}),
    }
}

// The native client has no connector login, command or local file transport.
// Never turn an upstream config field into a model-supplied capability.
fn reserved(key: &str) -> bool {
    matches!(
        key.to_ascii_lowercase().replace(['_', '-'], "").as_str(),
        "proto"
            | "constructor"
            | "prototype"
            | "authorization"
            | "apikey"
            | "accesstoken"
            | "refreshtoken"
            | "password"
            | "credential"
            | "command"
            | "shell"
            | "path"
            | "localpath"
            | "filepath"
            | "contentfile"
            | "cwd"
    )
}

pub(super) fn check_arguments(args: &Value, schema: &Value) -> Result<(), String> {
    if !args.is_object() || unsafe_values(args) || !declared_fields(args, schema) {
        return Err(INVALID.into());
    }
    Ok(())
}

// Check field names before showing the approval, including nested entries
// such as GitLab's files[].repo_file_path. Full validation stays at the Gateway.
fn declared_fields(value: &Value, schema: &Value) -> bool {
    match value {
        Value::Object(fields) => {
            fields
                .iter()
                .all(|(key, item)| match schema["properties"].get(key) {
                    Some(field) => declared_fields(item, field),
                    None => schema["additionalProperties"] != false,
                })
                && schema["required"].as_array().is_none_or(|names| {
                    names
                        .iter()
                        .all(|n| n.as_str().is_some_and(|k| fields.contains_key(k)))
                })
        }
        Value::Array(items) if schema["items"].is_object() => items
            .iter()
            .all(|item| declared_fields(item, &schema["items"])),
        _ => true,
    }
}

fn unsafe_values(value: &Value) -> bool {
    match value {
        Value::Object(fields) => fields.iter().any(|(k, v)| reserved(k) || unsafe_values(v)),
        Value::Array(items) => items.iter().any(unsafe_values),
        Value::String(s) => s
            .trim_start()
            .get(..5)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("file:")),
        _ => false,
    }
}

fn definition(service: &str, entry: &Value, key: &str) -> Option<Tool> {
    let name = entry["name"].as_str()?;
    let schema = &entry["inputSchema"];
    if !(1..=128).contains(&name.len())
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
        || matches!(
            name,
            "bash"
                | "shell"
                | "exec"
                | "run_command"
                | "read_file"
                | "write_file"
                | "edit_file"
                | "create_file"
        )
        || schema["type"] != "object"
        || schema.get("properties").is_some_and(|p| !p.is_object())
        || unsafe_values(schema)
        || entry.to_string().contains(key)
    {
        return None;
    }
    let description = entry["description"].as_str().unwrap_or_default();
    Some(Tool {
        alias: String::new(),
        target: Target::Remote(service.into()),
        lookup: entry["_meta"]["flatclaw/automatic"] == true && reviewed_lookup(service, name),
        name: name.into(),
        description: format!("{service}: {name}. {description}"),
        schema: schema.clone(),
    })
}

// Gateway tools/list is the authority, not the public renderer projection.
// Cursors go back only to the same fixed route, never to the model.
async fn discover(api: &Client, service: &str, initialize: bool) -> Result<Vec<Tool>, String> {
    if initialize {
        api.mcp(service,json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
            "protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"FlatCoworker","version":env!("CARGO_PKG_VERSION")}
        }})).await?;
        api.mcp(
            service,
            json!({"jsonrpc":"2.0","method":"notifications/initialized","params":{}}),
        )
        .await?;
    }
    let mut tools = Vec::new();
    let mut names = HashSet::new();
    let mut cursors = HashSet::new();
    let mut params = json!({});
    let mut bytes = 0;
    for id in 2..34 {
        let reply = api
            .mcp(
                service,
                json!({"jsonrpc":"2.0","id":id,"method":"tools/list","params":params}),
            )
            .await?;
        let result = &reply["result"];
        bytes += result.to_string().len();
        let entries = result["tools"].as_array().ok_or(INVALID)?;
        if bytes > 8 * MIB || names.len() + entries.len() > CATALOG_LIMIT {
            return Err(TOO_LARGE.into());
        }
        for entry in entries {
            if let Some(name) = entry["name"].as_str() {
                if !names.insert(name.to_owned()) {
                    return Err(INVALID.into());
                }
            }
            if let Some(tool) = definition(service, entry, api.key()) {
                tools.push(tool);
            }
        }
        let cursor = &result["nextCursor"];
        if cursor.is_null() {
            return Ok(tools);
        }
        let cursor = cursor.as_str().ok_or(INVALID)?;
        if cursor.is_empty() || cursor.len() > 1024 || !cursors.insert(cursor.to_owned()) {
            return Err(INVALID.into());
        }
        params = json!({"cursor":cursor});
    }
    Err(TOO_LARGE.into())
}

fn size(tool: &Tool) -> usize {
    tool.schema.to_string().len() + tool.description.len()
}

fn aliases(tools: &mut [Tool]) {
    // The unique prefix survives dot normalization and truncation. Never parse
    // the suffix or bind an alias from an older selection to a different route.
    let nonce = Uuid::new_v4().simple().to_string();
    for (i, tool) in tools.iter_mut().enumerate() {
        if let Target::Remote(service) = &tool.target {
            tool.alias = format!("t{i}_{}_{service}_{}", &nonce[..16], tool.name).replace('.', "_");
            tool.alias.truncate(64);
        }
    }
}

pub(super) async fn company_tools(
    api: &Client,
    window: &WebviewWindow,
) -> Result<Vec<Tool>, String> {
    // With more connections than slots, start with selection instead of
    // initializing unrelated connectors on every turn, even ordinary chat.
    if api.services().count() > PAGE_SIZE {
        return Ok(vec![selector(api)]);
    }
    let mut tools = Vec::new();
    for service in api.services() {
        match discover(api, service, true).await {
            Ok(list) => tools.extend(list),
            Err(e) if matches!(e.as_str(), "revoked" | "policy") => return Err(e),
            Err(e) => {
                notify(
                    window,
                    json!({"notice":format!("{service} is unavailable: {e}")}),
                )?;
                continue;
            }
        }
        if tools.len() > PAGE_SIZE || tools.iter().map(size).sum::<usize>() > PAGE_BYTES {
            // No need to initialize the rest: searches fetch just the chosen service.
            return Ok(vec![selector(api)]);
        }
    }
    aliases(&mut tools);
    Ok(tools)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    service: String,
    #[serde(default)]
    query: String,
    #[serde(default)]
    offset: usize,
}

pub(super) async fn select(api: &Client, args: Value) -> Result<(Vec<Tool>, Value), String> {
    let Search {
        service,
        query,
        offset,
    } = serde_json::from_value(args).map_err(|_| INVALID)?;
    if !api.services().any(|id| id == service)
        || query.len() > 128
        || query.chars().any(char::is_control)
        || offset > CATALOG_LIMIT
    {
        return Err(INVALID.into());
    }
    let mut matches = discover(api, &service, true).await?;
    let query = query.trim().to_lowercase();
    matches.retain(|tool| {
        let text = tool.description.to_lowercase();
        query.split_whitespace().all(|word| text.contains(word))
    });
    matches.sort_by_key(|t| (!t.name.eq_ignore_ascii_case(&query), t.name.clone()));
    let count = matches.len();
    let mut page = Vec::new();
    let mut bytes = 0;
    for tool in matches.into_iter().skip(offset).take(PAGE_SIZE) {
        bytes += size(&tool);
        if bytes > PAGE_BYTES {
            if page.is_empty() {
                return Err(TOO_LARGE.into());
            }
            break;
        }
        page.push(tool);
    }
    aliases(&mut page);
    let next = offset + page.len();
    let output = json!({"service":service,"matches":count,"nextOffset":(next < count).then_some(next),
        "enabled":page.iter().map(|t| &t.alias).collect::<Vec<_>>()});
    page.push(selector(api));
    Ok((page, output))
}

pub(super) async fn revalidate(api: &Client, service: &str, tool: &Tool) -> Result<(), String> {
    // A provider can remove or redefine a tool without changing the service ID.
    if !discover(api, service, false).await?.iter().any(|current| {
        current.name == tool.name
            && current.lookup == tool.lookup
            && current.schema == tool.schema
            && current.description == tool.description
    }) {
        return Err(STALE.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::turn::Turn;

    fn entry(name: &str) -> Value {
        json!({"name":name,"inputSchema":{"type":"object","properties":{},"additionalProperties":false}})
    }

    #[test]
    fn auto_approval_requires_the_exact_service_operation_and_gateway_tag() {
        for (service, name, eligible) in [
            ("fireflies", "get_transcript", true),
            ("fireflies", "fireflies_get_transcript", true),
            ("fireflies", "fireflies_get_transcripts", true),
            ("fireflies", "fireflies_share_meeting", false),
            ("fireflies", "fred_session_interact", false),
            ("fireflies", "get_transcript_new", false),
            ("other", "get_transcript", false),
            ("slack", "slack_search_public", true),
            ("slack", "slack_search_public_and_private", false),
            ("slack", "search_messages", false),
            ("slack", "slack_send_message", false),
            ("figma", "get_comments", true),
            ("figma", "post_comment", false),
            ("google", "calendar_events", true),
            ("google", "gmail_send", false),
            ("jira", "confluence_get_page", true),
            ("jira", "jira_update_issue", false),
            ("jira", "get_transcript", false),
            ("gitlab", "get_file_contents", false),
            ("gitlab", "push_files", false),
            ("notion", "API-post-search", false),
            ("todoist", "add-tasks", false),
            ("supabase", "execute_sql", false),
            ("microsoft365", "list_files", false),
            ("box", "search_files", false),
            ("essentials", "run_python", true),
            ("essentials", "create_pdf", false),
        ] {
            let mut item = entry(name);
            item["annotations"] = json!({"readOnlyHint":true});
            for tag in [Value::Null, json!(false), json!("true"), json!(true)] {
                item["_meta"] = json!({"flatclaw/automatic":tag});
                let tool = definition(service, &item, "mock-key").unwrap();
                assert_eq!(tool.lookup, eligible && tag == true, "{service}/{name}");
            }
        }
    }

    #[test]
    fn gitlab_repository_fields_remain_remote_and_closed_at_each_level() {
        let file = json!({"type":"object","additionalProperties":false,
            "properties":{"repo_file_path":{"type":"string"},"content":{"type":"string"}},
            "required":["repo_file_path"]});
        let mut item = entry("push_files");
        item["inputSchema"]["properties"]["files"] = json!({"type":"array","items":file});
        let tool = definition("gitlab", &item, "mock-key").unwrap();
        let valid = json!({"repo_file_path":"docs/notes.md","content":"example"});
        assert!(check_arguments(&json!({"files":[valid]}), &tool.schema).is_ok());
        for invalid in [
            json!({"content":"missing destination"}),
            json!({"repo_path":"wrong alias"}),
            json!({"repo_file_path":"notes.md","extra":true}),
            json!({"repo_file_path":" file:///host.txt"}),
        ] {
            assert!(check_arguments(&json!({"files":[valid, invalid]}), &tool.schema).is_err());
        }
        for key in ["path", "file_path", "filePath", "localPath", "command"] {
            let mut unsafe_item = item.clone();
            unsafe_item["inputSchema"]["properties"]["files"]["items"]["properties"][key] =
                json!({"type":"string"});
            assert!(definition("gitlab", &unsafe_item, "mock-key").is_none());
            assert!(check_arguments(&json!({"files":[{key:"x"}]}), &json!({})).is_err());
        }
    }

    #[test]
    fn truncation_normalization_and_reselection_cannot_rebind_aliases() {
        let prefix = "x".repeat(100);
        let names = [format!("{prefix}.read"), format!("{prefix}_read")];
        let mut tools: Vec<_> = names
            .iter()
            .map(|name| definition("jira", &entry(name), "mock-key").unwrap())
            .collect();
        aliases(&mut tools);
        assert_ne!(tools[0].alias, tools[1].alias);
        let old = tools[1].alias.clone();
        aliases(&mut tools);
        let call =
            |id: &str, alias: &str| json!({"id":id,"function":{"name":alias,"arguments":"{}"}});
        let fresh = call("action", &tools[1].alias);
        let mut turn = Turn::new(json!({}), String::new(), tools, Uuid::nil());
        assert!(turn.enqueue(&[call("prior", &old)], true).is_err());
        turn.enqueue(&[fresh], true).unwrap();
        let chosen = &turn.tools[turn.pending[0].tool];
        assert_eq!(chosen.alias.len(), 64);
        assert_eq!(chosen.name, names[1]);
        assert!(matches!(&chosen.target, Target::Remote(id) if id == "jira"));
    }

    #[test]
    fn selector_is_not_an_action_or_a_parallel_dispatch_capability() {
        let api = Client::new(&json!({"provider":"flatclaw","address":"example.invalid",
            "key":format!("flatcode_0123456789_{}", "a".repeat(43))}))
        .unwrap();
        let action = definition("jira", &entry("lookup"), api.key()).unwrap();
        let mut tools = vec![action, selector(&api)];
        aliases(&mut tools);
        let name = tools[0].alias.clone();
        let mut turn = Turn::new(json!({}), String::new(), tools, api.policy_id);
        let search =
            |i: usize| json!({"id":format!("s{i}"),"function":{"name":SEARCH,"arguments":"{}"}});
        let action =
            |i: usize| json!({"id":format!("a{i}"),"function":{"name":name,"arguments":"{}"}});
        for i in 0..12 {
            turn.enqueue(&[search(i)], true).unwrap();
            turn.pending.clear();
        }
        for i in 0..6 {
            turn.enqueue(&[action(i)], true).unwrap();
            turn.pending.clear();
        }
        assert!(turn.enqueue(&[action(6)], true).is_err());
        assert!(turn.enqueue(&[search(12)], true).is_err());
        let mut turn = Turn::new(json!({}), String::new(), turn.tools, api.policy_id);
        assert!(turn.enqueue(&[action(0), search(0)], true).is_err());
        assert!(turn.pending.is_empty());
        assert!(turn.enqueue(&[search(1)], false).is_err());
    }
}
