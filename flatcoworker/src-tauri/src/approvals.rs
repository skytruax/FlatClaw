use tauri::{
    webview::NewWindowResponse, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

const REVIEW: &str = "approval-review";
const FAILED: &str = "Could not open Approvals. Use the Approvals page in your Portal.";

pub fn valid(id: &str) -> bool {
    id.strip_prefix("FC-").is_some_and(|hex| {
        hex.len() == 20
            && hex
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'A'..=b'F').contains(&c))
    })
}

fn allowed(origin: &Url, url: &Url) -> bool {
    origin.origin() == url.origin()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.path(),
            "/login" | "/api/auth/signin" | "/api/auth/error" | "/desktop/approvals"
        )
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

// A private, capability-free webview signs in as the human. Never send the
// device bearer, login cookies or request contents across the webview boundary.
pub async fn open(
    main: &WebviewWindow,
    address: &str,
    request: Option<&str>,
) -> Result<(), String> {
    let origin = Url::parse(address).map_err(|_| FAILED)?;
    let mut url = origin.join("/login?approvals=1").map_err(|_| FAILED)?;
    if let Some(id) = request {
        if !valid(id) {
            return Err("Invalid approval reference.".into());
        }
        url.query_pairs_mut().append_pair("request", id);
    }
    let review = if let Some(review) = main.get_webview_window(REVIEW) {
        review
    } else {
        let blank = Url::parse("about:blank").map_err(|_| FAILED)?;
        let builder =
            WebviewWindowBuilder::new(main.app_handle(), REVIEW, WebviewUrl::External(blank))
                .title(format!(
                    "Approvals | {}",
                    origin.origin().ascii_serialization()
                ))
                .inner_size(890., 740.)
                .min_inner_size(380., 440.)
                .visible(false)
                .incognito(true)
                .general_autofill_enabled(false)
                .disable_drag_drop_handler()
                .on_navigation(move |url| allowed(&origin, url))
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
        .navigate(url)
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
