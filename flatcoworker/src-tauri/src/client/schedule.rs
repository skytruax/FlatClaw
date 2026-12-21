use super::{encode, Client, Method, Value, BAD_REPLY, CONTENT_TYPE};

fn job_id(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id != "status"
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}

// Scheduled run IDs contain ':' and '.', unlike the job ID. Keep the entire
// identifier in one path segment without accepting escapes or dot segments.
fn run_id(id: &str) -> bool {
    (1..=2048).contains(&id.len())
        && !id.starts_with(['.', ':'])
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.:".contains(&b))
}

impl Client {
    // Only the user-facing scheduler operations are reachable. No raw RPC,
    // agent selector, alternate host or project path crosses this boundary.
    pub async fn schedule(&self, op: &str, id: &Value, data: &Value) -> Result<Value, String> {
        if !self.managed() {
            return Err("Connect to FlatClaw Gateway to schedule tasks.".into());
        }
        let mut path = String::from("/scheduled-tasks");
        if matches!(op, "list" | "create") {
            if !id.is_null() {
                return Err(BAD_REPLY.into());
            }
        } else {
            let job = id.as_str().filter(|id| job_id(id)).ok_or(BAD_REPLY)?;
            path.push('/');
            path.push_str(job);
        }
        let method = match op {
            "list" => Method::GET,
            "create" => Method::POST,
            "edit" => Method::PATCH,
            "delete" => Method::DELETE,
            "run" => {
                path.push_str("/run");
                Method::POST
            }
            "runs" => {
                path.push_str("/runs");
                Method::GET
            }
            "history" => {
                let run = data.as_str().filter(|s| run_id(s)).ok_or(BAD_REPLY)?;
                path.push_str("/runs/");
                path.push_str(run);
                Method::GET
            }
            _ => return Err(BAD_REPLY.into()),
        };
        self.check_text(&path)?;
        let body = if matches!(op, "create" | "edit") {
            let fields = data.as_object().ok_or(BAD_REPLY)?;
            if fields.keys().any(|k| {
                !matches!(
                    k.as_str(),
                    "name"
                        | "instruction"
                        | "description"
                        | "enabled"
                        | "frequency"
                        | "timezone"
                        | "thinking"
                        | "announce"
                )
            }) {
                return Err(BAD_REPLY.into());
            }
            self.check_text(&data.to_string())?;
            Some(encode(data)?)
        } else if op != "history" && !data.is_null() {
            return Err(BAD_REPLY.into());
        } else if op == "run" {
            Some(b"{}".to_vec())
        } else {
            None
        };
        let response = self
            .send(method, &path, 90, |req| match body {
                Some(bytes) => req.header(CONTENT_TYPE, "application/json").body(bytes),
                None => req,
            })
            .await?;
        let reply = self.read_json(response).await?;
        self.check_text(&reply.to_string())?;
        let valid = match op {
            "list" => reply["tasks"].as_array().is_some_and(|tasks| {
                tasks.iter().all(|task| {
                    task["id"].as_str().is_some_and(job_id)
                        && task["name"].is_string()
                        && task["schedule"].is_object()
                        && task["enabled"].is_boolean()
                })
            }),
            "runs" => reply["runs"].is_array(),
            "history" => {
                &reply["runId"] == data
                    && reply["messages"].as_array().is_some_and(|messages| {
                        messages.iter().all(|message| {
                            matches!(message["role"].as_str(), Some("user" | "assistant"))
                                && message["text"].is_string()
                        })
                    })
            }
            "delete" => reply["removed"] == true,
            "run" => reply["ok"] == true,
            "edit" => &reply["task"]["id"] == id,
            _ => reply["task"]["id"].as_str().is_some_and(job_id),
        };
        if !valid {
            return Err(BAD_REPLY.into());
        }
        Ok(reply)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scheduler_path_segments() {
        assert!(job_id("job-1"));
        assert!(run_id("cron:job-1:1797872598493:cron-slot-v1.a_b-c"));
        assert!(run_id("cron-request.abcd"));
        for bad in [
            "",
            ".",
            "..",
            "x/y",
            "x%2fy",
            "x?target=y",
            "x#z",
            "x y",
            "x\\y",
        ] {
            assert!(!job_id(bad) && !run_id(bad));
        }
        assert!(!job_id("status"));
        assert!(!run_id(&"a".repeat(2049)));
    }
}
