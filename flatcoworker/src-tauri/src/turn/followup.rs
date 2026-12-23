use super::{jira_confirmation, notify, string, WebviewWindow, Workspace, INVALID, STALE};
use serde_json::{json, Value};
use std::collections::HashSet;

fn status_question(question: &str) -> bool {
    let text = question
        .to_ascii_lowercase()
        .replace(['\'', '\u{2019}'], "");
    let words: Vec<_> = text
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect();
    let has = |options: &str| options.split_whitespace().any(|s| words.contains(&s));
    let text = words.join(" ");
    let text = text.strip_prefix("please ").unwrap_or(&text);
    let text = text.strip_suffix(" please").unwrap_or(text);
    if has("approved denied rejected")
        || text.contains("signed off")
        || text.contains("clicked approve")
        || text.contains("hit approve")
        || text.contains("gave approval")
        || text.contains("accepted it")
    {
        return true;
    }
    if matches!(
        text,
        "done"
            | "approve"
            | "deny"
            | "approved it"
            | "approve it"
            | "proceed"
            | "continue"
            | "continue now"
            | "go ahead"
            | "try again"
            | "check again"
            | "check now"
            | "any update"
            | "any updates"
            | "what happened"
            | "whats next"
            | "now what"
            | "status"
            | "update"
            | "link"
            | "ticket"
            | "issue"
            | "url"
            | "id"
            | "key"
    ) {
        return true;
    }
    let target = has("it that this they request action change approval ticket issue jira");
    if (target || has("you"))
        && has("did has have was were is are check verify confirm")
        && (has("through work worked run ran happen succeed succeeded fail failed finish finished complete completed execute executed submit submitted create created open opened filed posted send sent updated saved done pending successful yet")
            || text.contains("do it") || text.contains("in jira"))
    {
        return true;
    }
    if has("create file open draft submit make add") && has("ticket issue request") {
        return false;
    }
    if target
        && (has("status outcome result decision receipt confirmation link url key id number")
            || [
                "what happened",
                "where is",
                "check on",
                "go through",
                "any update",
            ]
            .iter()
            .any(|s| text.contains(s)))
    {
        return true;
    }
    let mut end = text.split_whitespace().rev();
    match end.next() {
        Some("status" | "outcome" | "result" | "decision" | "receipt" | "confirmation") => {
            matches!(end.next(), Some("the" | "its" | "current" | "latest"))
        }
        Some("approval" | "ticket" | "issue" | "link" | "url" | "id" | "key" | "number") => {
            has("what whats where wheres which show give send share get find provide check any confirm see have need want")
        }
        _ => false,
    }
}

// A model message mentioning an FC ID isn't a receipt. Only native activity
// in the chosen conversation can identify an earlier service write.
fn write(turn: &Value) -> Option<&Value> {
    turn["activity"].as_array()?.last().filter(|step| {
        step["service"] == true
            && (step["approvalId"].is_string()
                || step["automaticWrite"] == true
                || step["legacyHold"] == true)
    })
}

fn status<'a>(inbox: &'a Value, id: &str, service: &str, tool: &str) -> (&'static str, &'a str) {
    const UNKNOWN: (&str, &str) = (
        "Unconfirmed",
        "I couldn't verify this request. Check Approvals and the service. Do not submit it again.",
    );
    let mut found = None;
    for group in ["pending", "resolved"] {
        let Some(items) = inbox[group].as_array() else {
            return UNKNOWN;
        };
        for row in items.iter().filter(|row| row["reference"] == id) {
            if row["source"] != "gateway" || row["service"] != service || found.is_some() {
                return UNKNOWN;
            }
            found = Some(match (group, row["decision"].as_str()) {
                ("pending", None) => ("Awaiting human approval", "Pending human approval. Review the original request in Approvals. Do not resubmit it."),
                ("resolved", Some("approved")) => ("Approved", "Approved, but execution is not confirmed. Do not resubmit it."),
                ("resolved", Some("done")) => {
                    let receipt = row["executionSummary"].as_str().filter(|s| service == "jira" && matches!(tool,"create_issue" | "jira_create_issue") && jira_confirmation(s));
                    ("Completed", receipt.unwrap_or("The Gateway confirmed completion. No further details or link were provided."))
                }
                ("resolved", Some("denied")) => ("Denied", "Denied. The action was not performed."),
                ("resolved", Some("expired")) => ("Expired", "Expired without approval. The action was not performed."),
                ("resolved", Some("failed")) => ("Failed", row["reason"].as_str().filter(|_| service == "jira").unwrap_or("The Gateway reported a failure. Completion is unconfirmed. Check the service before taking any further action.")),
                _ => UNKNOWN,
            });
        }
    }
    found.unwrap_or(("Unconfirmed", "Not found in recent approvals. The outcome is unconfirmed. Check the service before taking any further action."))
}

impl Workspace {
    pub(super) async fn sync_approval_history(
        &mut self,
        window: &WebviewWindow,
        input: &Value,
    ) -> Result<Option<Value>, String> {
        let space = string(&input["space"])?;
        let session = &input["sessionId"];
        let turns = self.managed.turns(space, session)?;
        let question = string(&input["text"])?;
        let upper = question.to_ascii_uppercase();
        let mut refs: HashSet<_> = upper
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
            .filter(|s| crate::approvals::valid(s))
            .collect();
        let specific = !refs.is_empty();
        let mut actions = turns.iter().filter_map(write).peekable();
        if !specific && actions.peek().is_none() {
            return Ok(None);
        }
        let api = self.active(space)?;
        let model = api.chat_model(string(&input["model"])?, &input["reasoningEffort"])?;
        if input["source"] != json!(model.source)
            || question.trim().is_empty()
            || question.encode_utf16().count() > 24000
            || question.contains(api.key())
        {
            return Err(INVALID.into());
        }
        let check = specific || status_question(question);
        let inbox = if actions.any(|step| step["approvalId"].is_string()) {
            match api.approval_list().await {
                Ok(data) => data,
                Err(e) if matches!(e.as_str(), "revoked" | "policy" | STALE) => return Err(e),
                Err(_) => Value::Null, // Missing connectivity is not a decision.
            }
        } else {
            Value::Null
        };
        let mut answers = Vec::new();
        let mut updates = Vec::new();
        for turn in self.managed.turns_mut(space, session)? {
            let Some(step) = write(turn) else { continue };
            let service = string(&step["target"])?;
            let tool = string(&step["name"])?;
            if let Some(id) = step["approvalId"].as_str() {
                let (outcome, summary) = status(&inbox, id, service, tool);
                let text = format!("{service}: {tool} ({id}). {summary}");
                if check && (!specific || refs.remove(id)) {
                    answers.push(text.clone());
                }
                if turn["answer"] != text {
                    updates.push(json!({"id":id,"outcome":outcome,"text":text}));
                    turn["answer"] = json!(text);
                    let last = turn["activity"]
                        .as_array_mut()
                        .and_then(|a| a.last_mut())
                        .ok_or(INVALID)?;
                    last["outcome"] = json!(outcome);
                }
            } else if check && !specific {
                answers.push(format!("{service}: {tool}. {}", string(&turn["answer"])?));
            }
        }
        if !updates.is_empty() {
            notify(
                window,
                json!({"approvalUpdates":updates,"sessionId":session,"space":space}),
            )?;
        }
        if !check {
            return Ok(None);
        }
        if !refs.is_empty() {
            answers.push(
                "I couldn't match that reference to a request in this chat. Check Approvals."
                    .to_owned(),
            );
        }
        let answer = answers.join("\n\n");
        let mut status_input = input.clone();
        status_input["paths"] = json!([]);
        let id = self.managed.record(&status_input, &answer, &[])?;
        let turn = self
            .managed
            .turns_mut(space, &id)?
            .last_mut()
            .ok_or(STALE)?;
        turn["statusOnly"] = json!(true);
        Ok(Some(
            json!({"statusReply":{"sessionId":id,"text":answer,"toolRequests":0}}),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::{status, status_question};
    use serde_json::json;

    #[test]
    fn distinguish_status_checks_from_distinct_instructions() {
        for prompt in [
            "I approved it",
            "Did it go through?",
            "Please check again",
            "What is the status?",
            "What's the ticket/link?",
            "Send me the link",
            "Did you do it?",
            "Any updates?",
            "Did you create the issue?",
        ] {
            assert!(status_question(prompt), "{prompt}");
        }
        for prompt in [
            "Open a separate Jira ticket",
            "What is the project status?",
            "What's the status of my deployment?",
            "Find issue FC-214",
            "Create a new Jira issue",
            "Summarize the meeting",
        ] {
            assert!(!status_question(prompt), "{prompt}");
        }
    }

    #[test]
    fn conflicting_records_do_not_confirm_a_write() {
        let id = "FC-0123456789ABCDEF0123";
        let row = json!({"reference":id,"service":"jira","source":"gateway","decision":"done"});
        let inbox = json!({"pending":[],"resolved":[row]});
        assert_eq!(status(&inbox, id, "google", "docs_create").0, "Unconfirmed");
        let conflict = json!({"pending":[row],"resolved":[row]});
        assert_eq!(
            status(&conflict, id, "jira", "create_issue").0,
            "Unconfirmed"
        );
    }
}
