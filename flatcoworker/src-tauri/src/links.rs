use tauri::Url;

// The main window sends the resolved anchor href. Reject URL fixups, credentials
// and internal WebView origins before handing that exact address to the OS.
fn web_url(raw: &str) -> Option<Url> {
    if raw.len() > 8192 || raw.contains(['"', '\\']) {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "https" | "http")
        || url.as_str() != raw
        || !url.username().is_empty()
        || url.password().is_some()
        || matches!(
            url.host_str()?.trim_end_matches('.'),
            "tauri.localhost" | "ipc.localhost"
        )
    {
        return None;
    }
    Some(url)
}

pub fn open(raw: &str) -> Result<(), &'static str> {
    let url = web_url(raw).ok_or("Only valid HTTP and HTTPS links can open in your browser.")?;
    if launch(url.as_str()) {
        Ok(())
    } else {
        Err("Could not open the link. Check your default browser settings.")
    }
}

#[cfg(target_os = "linux")]
fn launch(url: &str) -> bool {
    gio::AppInfo::launch_default_for_uri(url, None::<&gio::AppLaunchContext>).is_ok()
}

#[cfg(target_os = "macos")]
fn launch(url: &str) -> bool {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSString, NSURL};
    NSURL::URLWithString(&NSString::from_str(url))
        .is_some_and(|url| NSWorkspace::sharedWorkspace().openURL(&url))
}

#[cfg(windows)]
fn launch(url: &str) -> bool {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let wide: Vec<u16> = url.encode_utf16().chain([0]).collect();
    // SAFETY: both strings are NUL-terminated and live through the call. The URL
    // is the target of the default handler, never a command or argument string.
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            windows_sys::core::w!("open"),
            wide.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    result as isize > 32
}

#[test]
fn only_canonical_web_links_can_reach_the_system_handler() {
    for raw in [
        "https://meet.example/view/test?t=42.5&lang=en#notes",
        "http://docs.example:8080/one%20two",
    ] {
        assert_eq!(web_url(raw).unwrap().as_str(), raw);
    }
    for raw in [
        "javascript:alert(1)",
        "file:///tmp/doc.pdf",
        "data:text/plain,hello",
        "tauri://localhost/",
        "https://tauri.localhost/",
        "http://ipc.localhost/workspace",
        "https://example.org:password@other.example/",
        "https://user@example.org/",
        "//example.org/path",
        "https:///example.org/",
        "https://example.org/\n",
        "https://example.org/\\other",
        &format!("https://example.org/{}", "a".repeat(8192)),
    ] {
        assert!(web_url(raw).is_none());
    }
}
