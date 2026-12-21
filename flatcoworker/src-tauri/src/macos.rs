use crate::{approvals, client::FileConsent, Host};
use std::sync::atomic::Ordering;
use tauri::{menu::Menu, menu::MenuItem, Builder, Manager, Wry};

pub fn configure(builder: Builder<Wry>) -> Builder<Wry> {
    builder
        .menu(|app| {
            // The standard Quit item calls NSApp.terminate directly, skipping
            // CloseRequested. Keep the native Edit and Window menus intact.
            let menu = Menu::default(app)?;
            let items = menu.items()?;
            let application = items[0].as_submenu_unchecked();
            let last = application.items()?.len() - 1;
            application.remove_at(last)?;
            application.append(&MenuItem::with_id(
                app,
                "quit-workspace",
                "Quit FlatCoworker",
                true,
                Some("Cmd+Q"),
            )?)?;
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == "quit-workspace" {
                if let Some(main) = app.get_webview_window("main") {
                    if main.set_focus().and_then(|_| main.close()).is_err() {
                        eprintln!("Could not request workspace closure.");
                    }
                }
            }
        })
        .on_web_content_process_terminate(|view| {
            let Some(main) = view.get_webview_window("main") else {
                return;
            };
            if let Err(error) = approvals::close(&main) {
                eprintln!("{error}");
            }
            if view.label() != "main" {
                return; // Never replay an interrupted approval page.
            }
            let host = main.state::<Host>();
            host.listening.store(false, Ordering::Release);
            host.cancel.send_replace(());
            // The renderer lost its turn ID and cannot send its usual abort.
            tauri::async_runtime::spawn(async move {
                let host = main.state::<Host>();
                let mut session = host.session.lock().await;
                session.turn = None;
                host.decision.lock().await.take();
                if let Some(client) = &mut session.client {
                    client.set_file_consent(FileConsent::default());
                }
                drop(session);
                if main.reload().is_err() {
                    eprintln!("Could not reload the workspace after WebKit stopped.");
                }
            });
        })
}
