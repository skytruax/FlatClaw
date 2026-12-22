#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod approvals;
mod changes;
mod client;
mod credentials;
mod document;
mod folder;
mod library;
mod links;
mod managed;
mod turn;
#[cfg(windows)]
mod windows_paths;
mod workspace;

use serde_json::{json, Value};
use std::fs::{self, File};
use std::sync::atomic::{AtomicBool, Ordering};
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
    listening: AtomicBool,
    session: Mutex<Workspace>,
    cancel: watch::Sender<()>,
    decision: Mutex<Option<(String, oneshot::Sender<Decision>)>>,
}

// Construct AppKit sheets and invoke the Windows shell on the owning UI thread.
// Only the result (or the dialog future) crosses back to the async command.
async fn on_ui<T: Send + 'static>(
    window: &WebviewWindow,
    action: impl FnOnce(WebviewWindow) -> T + Send + 'static,
) -> Result<T, String> {
    let (send, receive) = oneshot::channel();
    let owner = window.clone();
    let error = "The workspace window is unavailable.";
    window
        .run_on_main_thread(move || {
            if !send.is_closed() && send.send(action(owner)).is_err() {
                eprintln!("Workspace closed during a desktop action.");
            }
        })
        .map_err(|_| error)?;
    receive.await.map_err(|_| error.into())
}

fn notify(window: &WebviewWindow, data: Value) -> Result<(), String> {
    window
        .emit_to("main", "coworker:change", data)
        .map_err(|_| "Could not update the desktop window.".into())
}

#[derive(PartialEq)]
enum Decision {
    Deny,
    Once,
    Remember,
}

impl Host {
    async fn approve(&self, window: &WebviewWindow, details: Value) -> Result<bool, String> {
        Ok(self.review(window, details).await? == Decision::Once)
    }

    async fn review(&self, window: &WebviewWindow, mut details: Value) -> Result<Decision, String> {
        let id = uuid::Uuid::new_v4().to_string();
        let (send, receive) = oneshot::channel();
        details["id"] = json!(id);
        *self.decision.lock().await = Some((id.clone(), send));
        notify(window, json!({"review": details}))?;
        let result = tokio::time::timeout(std::time::Duration::from_secs(180), receive).await;
        self.decision.lock().await.take();
        notify(window, json!({"reviewed":id}))?;
        Ok(result.ok().and_then(Result::ok).unwrap_or(Decision::Deny))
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
    if window.label() != "main" {
        return Err("Unavailable outside the desktop workspace.".into());
    }
    match action.as_str() {
        "buildInfo" => return Ok(json!(env!("FLATCOWORKER_CORE"))),
        "listening" => {
            host.listening.store(true, Ordering::Release);
            return Ok(Value::Null);
        }
        "openLink" => {
            let href = args[0].as_str().ok_or("Invalid link.")?.to_owned();
            on_ui(&window, move |_| links::open(&href)).await??;
            return Ok(Value::Null);
        }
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
                    let choice = if args[1] == true {
                        Decision::Once
                    } else if args[1] == "remember" {
                        Decision::Remember
                    } else {
                        Decision::Deny
                    };
                    tx.send(choice).map_err(|_| "This approval expired.")?;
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
    if window.label() != "main" {
        return Err("Unavailable outside the desktop workspace.".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("File transfer is unavailable. Restart FlatCoworker or use the Portal.".into());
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
    if header("x-bytes")?.parse::<usize>() != Ok(bytes.len()) {
        return Err("Incomplete file transfer. Nothing was uploaded.".into());
    }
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
        // A team save may sit in a confirmation dialog while its grant changes.
        let destination = session.managed.write_destination(space).map(str::to_owned);
        session.check_policy(&window, space).await?;
        if destination.as_deref() != session.managed.write_destination(space) {
            return Err("Shared write access changed. Refresh your projects and try again.".into());
        }
        if request.headers().contains_key("x-render-pdf") {
            let text = std::str::from_utf8(bytes).map_err(|_| "Expected PDF source text.")?;
            return session.upload_team_pdf(&window, space, &path, text).await;
        }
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
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = macos::configure(builder);
    builder
        .invoke_handler(tauri::generate_handler![workspace, upload])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if !objc2::available!(macos = 13.0) {
                return Err("FlatCoworker requires macOS 13 or newer.".into());
            }
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            let lock = File::create(dir.join("workspace.lock"))?;
            lock.try_lock()
                .map_err(|_| "This FlatCoworker profile is already open.")?;
            app.manage(Host {
                _lock: lock,
                listening: AtomicBool::new(false),
                session: Mutex::new(Workspace::new(dir)),
                cancel: watch::channel(()).0,
                decision: Mutex::new(None),
            });
            let builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("FlatCoworker")
                    .inner_size(1200., 820.)
                    .min_inner_size(800., 570.)
                    .disable_drag_drop_handler()
                    .on_navigation(local_page)
                    .on_new_window(|_, _| NewWindowResponse::Deny)
                    .on_download(|_, _| false);
            #[cfg(target_os = "macos")]
            let builder = builder.allow_link_preview(false);
            let window = builder.build()?;
            let view = window.clone();
            window.on_window_event(move |event| {
                if matches!(event, WindowEvent::Destroyed) {
                    if let Err(error) = approvals::close(&view) {
                        eprintln!("{error}");
                        view.app_handle().exit(1);
                    }
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if view.state::<Host>().listening.load(Ordering::Acquire)
                        && notify(&view, json!({"closeRequested":true})).is_ok()
                    {
                        api.prevent_close();
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("FlatCoworker could not start");
}

#[cfg(target_os = "macos")]
mod macos;
