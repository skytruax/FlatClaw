use crate::{workspace::string, Reply};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use uuid::Uuid;

const UNASSIGNED: &str = "Workspace no longer assigned. Refresh your workspaces.";

// Connection-local only. No personal library, disk serialization, tool payloads or file bodies.
#[derive(Default)]
pub struct ManagedSessions {
    // A writable destination needs an explicit grant from the Gateway. A
    // legacy listing without a file mode is never enough for a model write.
    assigned: HashMap<String, Option<String>>,
    items: VecDeque<Conversation>,
}

struct Conversation {
    id: String,
    space: String,
    turns: Vec<Value>,
}

impl ManagedSessions {
    pub fn write_destination(&self, space: &str) -> Option<&str> {
        self.assigned.get(space)?.as_deref()
    }

    pub fn remove(&mut self, space: &str) {
        self.assigned.remove(space);
        self.items.retain(|item| item.space != space);
    }

    pub fn assign(&mut self, spaces: &Value) -> Vec<String> {
        let next: HashMap<_, _> = spaces
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| {
                let name = s["name"]
                    .as_str()
                    .filter(|_| s["kind"] == "flatcrate" && s["files"] == "write");
                Some((s["id"].as_str()?.to_owned(), name.map(str::to_owned)))
            })
            .collect();
        let removed = self
            .assigned
            .keys()
            .filter(|k| !next.contains_key(*k))
            .cloned()
            .collect();
        self.assigned = next;
        self.items
            .retain(|item| self.assigned.contains_key(&item.space));
        removed
    }

    fn index(&self, space: &str, id: &Value) -> Result<Option<usize>, String> {
        if !self.assigned.contains_key(space) {
            return Err(UNASSIGNED.into());
        }
        if id.is_null() {
            return Ok(None);
        }
        self.items
            .iter()
            .position(|item| item.space == space && item.id == *id)
            .map(Some)
            .ok_or_else(|| "This session is not available in this workspace.".into())
    }

    pub fn turns(&self, space: &str, id: &Value) -> Result<&[Value], String> {
        Ok(match self.index(space, id)? {
            Some(i) => &self.items[i].turns,
            None => &[],
        })
    }

    pub fn turns_mut(&mut self, space: &str, id: &Value) -> Result<&mut [Value], String> {
        Ok(match self.index(space, id)? {
            Some(i) => &mut self.items[i].turns,
            None => &mut [],
        })
    }

    pub fn list(&self, space: &str, query: &str) -> Reply {
        self.index(space, &Value::Null)?;
        let term = query.trim().to_lowercase();
        let mut items = Vec::new();
        for item in self.items.iter().filter(|item| item.space == space) {
            if !term.is_empty()
                && !item.turns.iter().any(|t| {
                    ["question", "answer"].iter().any(|field| {
                        t[*field]
                            .as_str()
                            .is_some_and(|s| s.to_lowercase().contains(&term))
                    })
                })
            {
                continue;
            }
            let first = string(&item.turns[0]["question"])?;
            let name: String = first
                .lines()
                .next()
                .unwrap_or_default()
                .chars()
                .take(90)
                .collect();
            items.push(
                json!({"id": item.id, "name": name, "total": item.turns.len(), "projectId":space}),
            );
        }
        Ok(json!({"items": items}))
    }

    pub fn record(&mut self, input: &Value, answer: &str, activity: &[Value]) -> Reply {
        let space = string(&input["space"])?;
        let mut item = match self.index(space, &input["sessionId"])? {
            Some(i) => self.items.remove(i).expect("selected conversation"),
            None => Conversation {
                id: Uuid::new_v4().to_string(),
                space: space.into(),
                turns: vec![],
            },
        };
        let time = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let turn = json!({"question":input["text"], "answer":answer,
            "model":input["model"], "files":input["paths"], "time":time, "activity":activity});
        item.turns.push(turn);
        let id = json!(item.id);
        self.items.push_front(item);
        Ok(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::context;

    #[test]
    fn sessions_are_bound_to_assignments_and_forgotten_on_removal() {
        let mut sessions = ManagedSessions::default();
        let both = json!([{"id":"team"}, {"id":"personal"}]);
        sessions.assign(&both);
        let mut input =
            json!({"space":"team", "text":"Budget", "model":"test", "paths":["bids.csv"]});
        let id = sessions.record(&input, "First reply", &[]).unwrap();
        assert!(sessions.turns("personal", &id).is_err());
        assert_eq!(sessions.list("personal", "").unwrap()["items"], json!([]));
        input["sessionId"] = id.clone();
        input["space"] = json!("personal");
        assert!(sessions.record(&input, "Wrong scope", &[]).is_err());
        assert_eq!(
            sessions.list("team", "REPLY").unwrap()["items"][0]["id"],
            id
        );
        assert_eq!(sessions.assign(&json!([{"id":"personal"}])), ["team"]);
        assert_eq!(sessions.turns("team", &id).unwrap_err(), UNASSIGNED);
        sessions.assign(&both);
        assert!(sessions.turns("team", &id).is_err());
        assert!(sessions.list("team", "").unwrap()["items"]
            .as_array()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn restored_context_contains_only_twenty_pairs_from_the_selected_conversation() {
        let mut sessions = ManagedSessions::default();
        sessions.assign(&json!([{"id":"team"}]));
        let mut input = json!({"space":"team", "text":"Initial", "model":"test", "paths":["bids.csv"], "local":"private data"});
        let id = sessions.record(&input, "Initial reply", &[]).unwrap();
        let other = sessions.record(&input, "Another chat", &[]).unwrap();
        assert_ne!(id, other);
        input["sessionId"] = id.clone();
        for n in 1..=21 {
            input["text"] = json!(format!("Question {n}"));
            assert_eq!(sessions.record(&input, "Reply", &[]).unwrap(), id);
        }
        let turns = sessions.turns("team", &id).unwrap();
        assert_eq!(turns.len(), 22);
        assert!(turns[0].get("local").is_none());
        let history = context(turns);
        assert_eq!(history.len(), 20);
        assert_eq!(
            history[0],
            json!({"question":"Question 2", "answer":"Reply"})
        );
        assert_eq!(sessions.turns("team", &other).unwrap().len(), 1);
    }
}
