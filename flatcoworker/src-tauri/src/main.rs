#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod changes;
mod client;
mod credentials;
mod document;
mod folder;
mod library;
mod managed;
mod turn;
mod workspace;

use serde_json::{json, Value};
use std::fs::{self, File};
use tauri::{
    ipc::{InvokeBody, Request},
    webview::NewWindowResponse,
    Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tokio::sync::{oneshot, watch, Mutex};
use workspace::Workspace;

type Reply = Result<Value, String>;

struct Host {
    _lock: File,
    session: Mutex<Workspace>,
    cancel: watch::Sender<()>,
    decision: Mutex<Option<(String, oneshot::Sender<bool>)>>,
}

fn notify(window: &WebviewWindow, data: Value) -> Result<(), String> {
    window
        .emit("coworker:change", data)
        .map_err(|_| "Could not update the desktop window.".into())
}

impl Host {
    async fn approve(&self, window: &WebviewWindow, mut details: Value) -> Result<bool, String> {
        let id = uuid::Uuid::new_v4().to_string();
        let (send, receive) = oneshot::channel();
        details["id"] = json!(id);
        *self.decision.lock().await = Some((id.clone(), send));
        notify(window, json!({"review": details}))?;
        let result = tokio::time::timeout(std::time::Duration::from_secs(180), receive).await;
        self.decision.lock().await.take();
        notify(window, json!({"reviewed":id}))?;
        Ok(matches!(result, Ok(Ok(true))))
    }
}

// Decisions and cancellation never wait behind a network request holding the session lock.
#[tauri::command]
async fn workspace(
    window: WebviewWindow,
    host: State<'_, Host>,
    action: String,
    args: Value,
    connection: Option<String>,
) -> Reply {
    match action.as_str() {
        "buildInfo" => return Ok(json!(env!("FLATCOWORKER_CORE"))),
        "quit" => {
            window
                .destroy()
                .map_err(|_| "Could not close the workspace.")?;
            return Ok(Value::Null);
        }
        "stop" => {
            host.cancel.send_replace(());
            return Ok(Value::Null);
        }
        "decide" => {
            let mut pending = host.decision.lock().await;
            if pending
                .as_ref()
                .is_some_and(|(id, _)| args[0] == id.as_str())
            {
                if let Some((_, tx)) = pending.take() {
                    tx.send(args[1] == true)
                        .map_err(|_| "This approval expired.")?;
                }
            }
            return Ok(Value::Null);
        }
        _ => (),
    }
    let mut cancel = host.cancel.subscribe();
    let mut session = host.session.lock().await;
    if !matches!(action.as_str(), "resume" | "appearance")
        && connection.as_deref()
            != session
                .client
                .as_ref()
                .and_then(|c| c.view["connection"].as_str())
    {
        return Err("This connection is no longer active.".into());
    }
    let result = if matches!(action.as_str(), "begin" | "complete" | "perform") {
        tokio::select! {
            biased;
            _ = cancel.changed() => Err("Stopped. Your draft is ready to edit.".into()),
            result = session.chat(&window, &host, &action, args) => result,
        }
    } else {
        session.command(&window, &action, args).await
    };
    if result.is_err() && matches!(action.as_str(), "begin" | "complete" | "perform") {
        session.turn = None;
        if let Some((id, _)) = host.decision.lock().await.take() {
            notify(&window, json!({"reviewed":id}))?;
        }
    }
    session.check(&window, result).await
}

#[tauri::command]
async fn upload(window: WebviewWindow, host: State<'_, Host>, request: Request<'_>) -> Reply {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Select a file.".into());
    };
    if bytes.len() > 50 * 1024 * 1024 {
        return Err("Upload a file up to 50 MB.".into());
    }
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or("Invalid file name.")
    };
    let space = header("x-space")?;
    let path = percent_encoding::percent_decode_str(header("x-file")?)
        .decode_utf8()
        .map_err(|_| "Invalid file name.")?;
    let mut session = host.session.lock().await;
    if session.active(space)?.view["connection"] != header("x-connection")?
        || session.turn.is_some()
    {
        return Err("This workspace is no longer active.".into());
    }
    let result = async {
        session.check_policy(&window, space).await?;
        session
            .active(space)?
            .upload(space, &path, bytes.clone())
            .await?;
        Ok(Value::Null)
    }
    .await;
    session.check(&window, result).await
}

fn local_page(url: &tauri::Url) -> bool {
    // Tauri omits both the slash and index.html on its custom protocol.
    matches!(
        url.as_str(),
        "tauri://localhost"
            | "tauri://localhost/"
            | "tauri://localhost/index.html"
            | "http://tauri.localhost/"
            | "http://tauri.localhost/index.html"
            | "https://tauri.localhost/"
            | "https://tauri.localhost/index.html"
    )
}

#[test]
fn local_page_accepts_only_the_embedded_entrypoint() {
    for url in [
        "tauri://localhost",
        "tauri://localhost/",
        "tauri://localhost/index.html",
        "http://tauri.localhost/",
    ] {
        assert!(local_page(&tauri::Url::parse(url).unwrap()));
    }
    for url in [
        "https://example.invalid/",
        "tauri://localhost/engine.js",
        "http://tauri.localhost:8989/",
    ] {
        assert!(!local_page(&tauri::Url::parse(url).unwrap()));
    }
}

fn main() {
    // Before GTK starts worker threads, skip scanning external audio effects that
    // the document workspace never uses. Respect explicit user overrides.
    #[cfg(target_os = "linux")]
    for key in ["LV2_PATH", "LADSPA_PATH"] {
        if std::env::var_os(key).is_none() {
            std::env::set_var(key, "/dev/null");
        }
    }
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![workspace, upload])
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            let lock = File::create(dir.join("workspace.lock"))?;
            lock.try_lock()
                .map_err(|_| "This FlatCoworker profile is already open.")?;
            app.manage(Host {
                _lock: lock,
                session: Mutex::new(Workspace::new(dir)),
                cancel: watch::channel(()).0,
                decision: Mutex::new(None),
            });
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("FlatCoworker")
                    .inner_size(1200., 820.)
                    .min_inner_size(800., 570.)
                    .disable_drag_drop_handler()
                    .on_navigation(local_page)
                    .on_new_window(|_, _| NewWindowResponse::Deny)
                    .on_download(|_, _| false)
                    .build()?;
            let view = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if notify(&view, json!({"closeRequested":true})).is_ok() {
                        api.prevent_close();
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("FlatCoworker could not start");
}
