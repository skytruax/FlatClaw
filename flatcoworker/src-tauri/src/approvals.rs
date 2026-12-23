use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
mod portal;
pub use portal::Portal;

const REVIEW: &str = "approval-review";
const FAILED: &str = "Could not open the private account window. Use your Portal instead.";

pub enum Page<'a> {
    Review(Option<&'a str>),
    Tasks,
}

pub fn valid(id: &str) -> bool {
    id.strip_prefix("FC-").is_some_and(|hex| {
        hex.len() == 20
            && hex
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'A'..=b'F').contains(&c))
    })
}

fn same_origin(origin: &Url, url: &Url) -> bool {
    origin.origin() == url.origin() && url.username().is_empty() && url.password().is_none()
}

fn allowed(origin: &Url, url: &Url) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    same_origin(origin, url)
        && match url.path() {
            "/login" | "/api/auth/signin" | "/api/auth/error" => true,
            "/desktop/approvals" => url
                .query()
                .is_none_or(|q| q.strip_prefix("request=").is_some_and(valid)),
            "/me/approvals" | "/me/scheduled" => url.query().is_none(),
            _ => false,
        }
}

pub fn close(main: &WebviewWindow) -> Result<(), String> {
    if let Some(review) = main.get_webview_window(REVIEW) {
        review
            .destroy()
            .map_err(|_| "Could not close the approval window.")?;
    }
    Ok(())
}

// Older WebView2 runtimes silently ignore Wry's incognito flag. Check the
// actual profile on the UI thread before navigating away from about:blank.
#[cfg(windows)]
async fn private_profile(review: &WebviewWindow) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Settings4, ICoreWebView2_13};
    use windows_core::{Interface, BOOL};

    let (send, receive) = tokio::sync::oneshot::channel();
    review
        .with_webview(move |view| {
            // SAFETY: the controller and all COM interfaces stay on this thread.
            // Only the boolean result crosses back to the workspace command.
            let check = || -> windows_core::Result<bool> {
                unsafe {
                    let core = view
                        .controller()
                        .CoreWebView2()?
                        .cast::<ICoreWebView2_13>()?;
                    let mut private = BOOL::default();
                    core.Profile()?.IsInPrivateModeEnabled(&mut private)?;
                    if !private.as_bool() {
                        return Ok(false);
                    }
                    let settings = core.Settings()?.cast::<ICoreWebView2Settings4>()?;
                    settings.SetIsPasswordAutosaveEnabled(false)?;
                    settings.SetIsWebMessageEnabled(false)?;
                    settings.SetAreHostObjectsAllowed(false)?;
                    settings.SetAreDefaultContextMenusEnabled(false)?;
                    settings.SetAreBrowserAcceleratorKeysEnabled(false)?;
                    Ok(true)
                }
            };
            if send.send(matches!(check(), Ok(true))).is_err() {
                eprintln!("Approval window closed during setup.");
            }
        })
        .map_err(|_| FAILED)?;
    if !matches!(
        tokio::time::timeout(std::time::Duration::from_secs(10), receive).await,
        Ok(Ok(true))
    ) {
        return Err(
            "Private browsing is unavailable. Update WebView2 or use Approvals in your Portal."
                .into(),
        );
    }
    Ok(())
}

// A private, capability-free webview signs in as the human. Only the native
// host can read its HttpOnly session. Older Portal views work independently.
pub async fn open(
    main: &WebviewWindow,
    client: &crate::client::Client,
    page: Page<'_>,
    login: Option<uuid::Uuid>,
) -> Result<(), String> {
    let origin = Url::parse(&client.address).map_err(|_| FAILED)?;
    let account = client.portal_account().ok_or(
        "This Gateway cannot verify your Portal account. Open the Portal in your browser instead.",
    )?;
    let target = match page {
        Page::Review(_) => "/login?approvals=1",
        Page::Tasks => "/me/scheduled",
    };
    let title = if matches!(page, Page::Tasks) {
        "Scheduled tasks"
    } else {
        "Approvals"
    };
    let title = format!("{title} | {}", origin.origin().ascii_serialization());
    let mut url = origin.join(target).map_err(|_| FAILED)?;
    if let Page::Review(Some(id)) = page {
        if !valid(id) {
            return Err("Invalid approval reference.".into());
        }
        url.query_pairs_mut().append_pair("request", id);
    }
    let review = if let Some(review) = main.get_webview_window(REVIEW) {
        review
    } else {
        // A fresh private profile per connection. Older Portal versions send
        // successful logins to the home page instead of accepting a return URL.
        let tasks = AtomicBool::new(matches!(page, Page::Tasks));
        let app = main.app_handle().clone();
        let owner = main.clone();
        let site = origin.clone();
        let blank = Url::parse("about:blank").map_err(|_| FAILED)?;
        let guard = include_str!("portal-session.js").replace("__ACCOUNT__", account);
        let builder = WebviewWindowBuilder::new(
            main.app_handle(),
            REVIEW,
            WebviewUrl::External(blank),
        )
        .title(&title)
        .initialization_script(guard)
        .inner_size(890., 740.)
        .min_inner_size(380., 440.)
        .visible(false)
        .incognito(true)
        .general_autofill_enabled(false)
        .disable_drag_drop_handler()
        .on_page_load(move |view, event| {
            let Some(login) = login else { return; };
            if event.event() != PageLoadEvent::Finished || !same_origin(&site, event.url())
                || !matches!(event.url().path(), "/desktop/approvals" | "/me/approvals") { return; }
            let main = owner.clone();
            tauri::async_runtime::spawn(async move {
                let host = main.state::<crate::Host>();
                let mut workspace = host.session.lock().await;
                if workspace.portal.login != Some(login) { return; }
                let result = workspace.finish_login(view.clone()).await;
                let problem = match result {
                    Ok(()) => {
                        workspace.portal.login = None;
                        view.destroy().err().map(|_| "Signed in. Close the Portal window.".to_owned())
                    }
                    Err(message) => Some(message),
                };
                let connection = workspace.client.as_ref().map(|c| &c.view["connection"]);
                if crate::notify(&main, serde_json::json!({"portalChanged":true,"connection":connection,"problem":problem})).is_err() {
                    eprintln!("Could not refresh Approvals after sign-in.");
                }
            });
        })
        .on_navigation(move |url| {
            if same_origin(&origin, url) && url.path() == "/desktop/approvals/close" {
                if let Some(window) = app.get_webview_window(REVIEW) {
                    tauri::async_runtime::spawn(async move {
                        if window.destroy().is_err() { eprintln!("Could not close the Portal window."); }
                    });
                }
                return false;
            }
            if allowed(&origin, url) {
                match url.path() {
                    "/me/scheduled" => tasks.store(true, Ordering::Relaxed),
                    "/login" if url.query_pairs().any(|(k, v)| k == "approvals" && v == "1") => {
                        tasks.store(false, Ordering::Relaxed)
                    }
                    "/me/approvals" | "/desktop/approvals" => tasks.store(false, Ordering::Relaxed),
                    _ => (),
                }
                return true;
            }
            // Never let the embedded sign-in land on a dashboard or admin page.
            if same_origin(&origin, url)
                && matches!(url.path(), "/" | "/me/flatcrates" | "/admin/users")
            {
                let mut destination = origin.clone();
                destination.set_path(if tasks.load(Ordering::Relaxed) {
                    "/me/scheduled"
                } else {
                    "/me/approvals"
                });
                if let Some(window) = app.get_webview_window(REVIEW) {
                    tauri::async_runtime::spawn(async move {
                        if window.navigate(destination).is_err() {
                            eprintln!("{FAILED}");
                        }
                    });
                }
            }
            false
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false);
        #[cfg(target_os = "macos")]
        let builder = builder.allow_link_preview(false);
        builder.build().map_err(|_| FAILED)?
    };
    #[cfg(windows)]
    if let Err(error) = private_profile(&review).await {
        close(main)?;
        return Err(error);
    }
    if review
        .set_title(&title)
        .and_then(|_| review.navigate(url))
        .and_then(|_| review.show())
        .and_then(|_| review.unminimize())
        .and_then(|_| review.set_focus())
        .is_err()
    {
        close(main)?;
        return Err(FAILED.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn review_is_bound_to_the_gateway_and_never_an_action_url() {
        let origin = Url::parse("https://portal.example").unwrap();
        assert!(valid("FC-1234567890ABCDEF1234"));
        for id in [
            "",
            "FC-ABC",
            "FC-1234567890abcdef1234",
            "FC-1234567890ABCDEF1234&decision=approved",
        ] {
            assert!(!valid(id));
        }
        for path in [
            "/login?approvals=1",
            "/desktop/approvals?request=FC-1234567890ABCDEF1234",
            "/me/approvals",
            "/me/scheduled",
        ] {
            assert!(allowed(&origin, &origin.join(path).unwrap()));
        }
        for path in [
            "http://portal.example/login",
            "//other.example/login",
            "//portal.example:444/login",
            "//a@portal.example/login",
            "/api/portal/approvals/resolve",
            "/api/flatcode/v1/scheduled-tasks",
            "/me/approvals?agent=somebody",
            "/desktop/approvals?agent=somebody",
            "/desktop/approvals?request=FC-1234567890ABCDEF1234&decision=approved",
            "/me/scheduled?agent=somebody",
            "https://tauri.localhost/login",
            "http://ipc.localhost/workspace",
            "ipc://localhost/upload",
            "/admin",
            "tauri://localhost/",
        ] {
            assert!(!allowed(&origin, &origin.join(path).unwrap()));
        }
    }
}
