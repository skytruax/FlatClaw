use crate::{client::Client, credentials::PORTAL, workspace::blocking, Reply};
use reqwest::{header, redirect, retry};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Url, WebviewWindow};
use uuid::Uuid;
use zeroize::Zeroizing;

const MONTH: u64 = 30 * 86_400;
const EXPIRED: &str = "Sign in to Approvals again. No decision was sent.";
const MISMATCH: &str = "This Portal account does not match your connected device.";
const UNAVAILABLE: &str = "Could not verify the Portal inbox. Refresh Approvals or use the Portal.";
const CHANGED: &str = "This request changed or is no longer pending. Refresh Approvals.";
const UNKNOWN: &str = "Could not confirm your decision. Check Approvals before taking any further action. Do not resubmit it.";

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn cookie_name(origin: &str) -> &'static str {
    if origin.starts_with("https://") {
        "__Secure-authjs.session-token"
    } else {
        "authjs.session-token"
    }
}

// Neither the renderer nor the Gateway transport gets the human credential.
// The keychain entry cannot be replayed against a different origin or account.
struct Session {
    token: Zeroizing<String>,
    expires: u64,
    saved: bool,
}

impl Session {
    fn restore(data: &Value, origin: &str, account: &str, time: u64) -> Option<Self> {
        let expires = data["expires"].as_u64()?;
        let token = data["token"].as_str()?;
        if data["origin"] != origin
            || data["account"] != account
            || time == 0
            || !(time < expires && expires <= time + MONTH)
            || !(1..=4096).contains(&token.len())
            || !token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return None;
        }
        Some(Self {
            token: Zeroizing::new(token.to_owned()),
            expires,
            saved: true,
        })
    }

    async fn request(&self, api: &Client, decision: Option<Value>) -> Reply {
        if now() >= self.expires {
            return Err(EXPIRED.into());
        }
        let url = format!("{}/api/portal/approvals", api.address);
        let http = reqwest::Client::builder()
            .no_proxy()
            .redirect(redirect::Policy::none())
            .retry(retry::never())
            .build()
            .map_err(|_| UNAVAILABLE)?;
        let mut cookie = header::HeaderValue::from_str(&format!(
            "{}={}",
            cookie_name(&api.address),
            self.token.as_str()
        ))
        .map_err(|_| EXPIRED)?;
        cookie.set_sensitive(true);
        let (request, problem) = if let Some(body) = decision {
            (
                http.post(format!("{url}/resolve"))
                    .header(header::ORIGIN, &api.address)
                    .json(&body)
                    .timeout(Duration::from_secs(90)),
                UNKNOWN,
            )
        } else {
            (http.get(url).timeout(Duration::from_secs(20)), UNAVAILABLE)
        };
        let response = request
            .header(header::COOKIE, cookie)
            .send()
            .await
            .map_err(|_| problem)?;
        let status = response.status().as_u16();
        if status == 401 {
            return Err(EXPIRED.into());
        }
        let bytes = crate::client::read_body(response, 8 * 1024 * 1024)
            .await
            .map_err(|_| problem)?;
        let data: Value = serde_json::from_slice(&bytes).map_err(|_| problem)?;
        let text = data.to_string();
        if text.contains(self.token.as_str()) || text.contains(api.key()) {
            return Err(problem.into());
        }
        if status == 200 {
            return Ok(data);
        }
        match (status, data["decision"].as_str()) {
            (410, Some("expired")) | (502, Some("failed")) | (409, Some("busy")) => Ok(data),
            _ => Err(problem.into()),
        }
    }

    async fn inbox(&self, api: &Client) -> Reply {
        let data = self.request(api, None).await?;
        let id = data["targetUserId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or(UNAVAILABLE)?;
        let hash = Sha256::digest(json!([api.address, id]).to_string());
        if format!("{hash:x}") != api.portal_account().ok_or(MISMATCH)? {
            return Err(MISMATCH.into());
        }
        if !data["pending"].is_array()
            || !data["resolved"].is_array()
            || !data["agentId"].is_string()
        {
            return Err(UNAVAILABLE.into());
        }
        Ok(data)
    }
}

#[derive(Default)]
pub struct Portal {
    session: Option<Session>,
    // One-use handles refer only to requests displayed in the current panel.
    choices: HashMap<String, (String, [u8; 32])>,
    pub login: Option<Uuid>,
}

impl Portal {
    pub async fn end(&mut self, dir: &Path) -> Result<(), String> {
        *self = Self::default();
        let dir = dir.to_owned();
        blocking(move || PORTAL.clear(&dir)).await.map_err(|_| {
            "Could not clear the saved Portal sign-in. Check your system keychain.".into()
        })
    }

    pub async fn accept(
        &mut self,
        api: &Client,
        dir: &Path,
        view: WebviewWindow,
    ) -> Result<(), String> {
        let url = Url::parse(&api.address).map_err(|_| UNAVAILABLE)?;
        let name = cookie_name(&api.address);
        let cookie = blocking(move || {
            let cookies = view.cookies_for_url(url.clone()).map_err(|_| UNAVAILABLE)?;
            cookies
                .into_iter()
                .find(|c| {
                    c.name() == name
                        && c.http_only() == Some(true)
                        && (url.scheme() != "https" || c.secure() == Some(true))
                        && c.path() == Some("/")
                        && c.domain() == url.host_str()
                })
                .ok_or_else(|| UNAVAILABLE.into())
        })
        .await?;
        let account = api.portal_account().ok_or(MISMATCH)?;
        let time = now();
        let expires = cookie
            .expires_datetime()
            .and_then(|d| u64::try_from(d.unix_timestamp()).ok())
            .ok_or(EXPIRED)?
            .min(time + MONTH);
        let data = json!({"origin":api.address,"account":account,"token":cookie.value(),"expires":expires});
        let mut session = Session::restore(&data, &api.address, account, time).ok_or(EXPIRED)?;
        session.inbox(api).await?;
        let dir = dir.to_owned();
        session.saved = blocking(move || PORTAL.save(&dir, &data)).await.is_ok();
        self.choices.clear();
        self.session = Some(session);
        Ok(())
    }

    pub async fn panel(&mut self, api: &Client, dir: &Path, mut device: Value) -> Reply {
        self.choices.clear();
        let Some(account) = api.portal_account() else {
            return Ok(device);
        };
        if self.session.is_none() {
            let path = dir.to_owned();
            match blocking(move || PORTAL.load(&path)).await {
                Ok(Some(data)) => {
                    self.session = Session::restore(&data, &api.address, account, now());
                    if self.session.is_none() {
                        self.end(dir).await?;
                    }
                }
                Ok(None) => (),
                Err(_) => {
                    device["warning"] = json!(
                    "Unlock the system keychain to restore your Portal sign-in, or sign in again."
                )
                }
            }
        }
        let Some(session) = &self.session else {
            return Ok(device);
        };
        let inbox = match session.inbox(api).await {
            Ok(inbox) => inbox,
            Err(problem) => {
                if matches!(problem.as_str(), EXPIRED | MISMATCH) {
                    self.end(dir).await?;
                }
                device["warning"] = json!(problem);
                return Ok(device);
            }
        };
        let items = inbox["pending"].as_array().ok_or(UNAVAILABLE)?;
        let mut rows = Vec::new();
        for item in items.iter().take(50) {
            let id = item["toolCallId"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 1024)
                .ok_or(UNAVAILABLE)?;
            let managed = item["origin"] == "flatcode";
            if managed != super::valid(id)
                || items.iter().filter(|p| p["toolCallId"] == id).count() != 1
            {
                return Err(CHANGED.into());
            }
            let handle = Uuid::new_v4().to_string();
            self.choices
                .insert(handle.clone(), (id.to_owned(), proposal(&inbox, item)));
            // Review text is confined to this dialog. No agent IDs, session keys,
            // raw API responses or approved snapshots go through the chat loop.
            let mut row = json!({"handle":handle, "source":if managed {"gateway"} else {"agent"},
                "service":item["service"].as_str().unwrap_or("other"), "at":item["composedAt"].as_u64().ok_or(UNAVAILABLE)?,
                "title":item["title"].as_str(), "tool":item["toolName"].as_str(), "requester":item["requestedByName"].as_str(),
                "reasons":item["reasons"].as_array().map(|v| v.iter().filter_map(Value::as_str).collect::<Vec<_>>())});
            if managed {
                row["reference"] = json!(id);
            }
            if !item["composedRequest"].is_null() {
                row["details"] = json!(serde_json::to_string_pretty(&item["composedRequest"])
                    .map_err(|_| UNAVAILABLE)?);
            }
            rows.push(row);
        }
        device["pending"] = json!(rows);
        device["signedIn"] = json!(true);
        device["savedUntil"] = json!(session.saved.then_some(session.expires * 1000));
        device["truncated"] = json!(items.len() > 50 || device["truncated"] == true);
        device["incomplete"] = json!(inbox["incomplete"] == true || device["incomplete"] == true);
        Ok(device)
    }

    pub async fn decide(&mut self, api: &Client, handle: &str, decision: &str) -> Reply {
        if !matches!(decision, "approved" | "denied") {
            return Err(CHANGED.into());
        }
        let (id, digest) = self.choices.remove(handle).ok_or(CHANGED)?;
        let session = self.session.as_ref().ok_or(EXPIRED)?;
        // Check that the device still belongs to this account, then use only
        // the independent human session for the reviewed request and decision.
        api.approval_list().await?;
        let inbox = session.inbox(api).await?;
        let mut matches = inbox["pending"]
            .as_array()
            .ok_or(CHANGED)?
            .iter()
            .filter(|i| i["toolCallId"] == id);
        let item = matches.next().ok_or(CHANGED)?;
        if matches.next().is_some() || proposal(&inbox, item) != digest {
            return Err(CHANGED.into());
        }
        let result = session
            .request(api, Some(json!({"toolCallId":id,"decision":decision})))
            .await?;
        let outcome = match result["decision"].as_str() {
            Some(s @ ("failed" | "expired" | "busy")) => s,
            Some(s @ ("approved" | "denied" | "done")) if result["ok"] == true => s,
            _ => return Err(UNKNOWN.into()),
        };
        let mut reply =
            json!({"decision":outcome, "alreadyResolved":result["alreadyResolved"] == true});
        if outcome == "failed" && item["service"] == "jira" {
            if let Some(reason) = crate::turn::jira_rejection(&result["rejection"]) {
                reply["reason"] = json!(reason);
            }
        }
        if outcome == "done" && item["kind"] == "flatcrate.tool" {
            if let Some(output) = result["output"].as_str().filter(|s| s.len() <= 128_000) {
                reply["output"] = json!(output);
            }
        }
        if outcome == "done" && item["service"] == "jira" {
            if let Some(receipt) = result["executionSummary"]
                .as_str()
                .filter(|s| crate::turn::jira_confirmation(s))
            {
                reply["executionSummary"] = json!(receipt);
            }
        }
        Ok(reply)
    }
}

fn proposal(inbox: &Value, item: &Value) -> [u8; 32] {
    Sha256::digest(json!([inbox["agentId"], item]).to_string()).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_only_the_matching_unexpired_human_session() {
        let origin = "https://portal.example";
        let mut data =
            json!({"origin":origin,"account":"first","token":"fixture.token","expires":10+MONTH});
        assert!(Session::restore(&data, origin, "first", 10).is_some());
        assert!(Session::restore(&data, origin, "other", 10).is_none());
        assert!(Session::restore(&data, "https://other.example", "first", 10).is_none());
        assert!(Session::restore(&data, origin, "first", 10 + MONTH).is_none());
        assert!(Session::restore(&data, origin, "first", 9).is_none());
        data["token"] = json!("fake; other=value");
        assert!(Session::restore(&data, origin, "first", 11).is_none());
    }
}
