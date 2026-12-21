use keyring::{Entry, Error};
use serde_json::Value;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::Mutex;
use tempfile::NamedTempFile;
use uuid::{Uuid, Variant};
use zeroize::Zeroizing;

const MARKER: &str = "remember-v1";
const INVALID: &str = "Invalid saved connection. Forget it and sign in again.";
const LOAD: &str =
    "Could not open the saved connection. Unlock your system keychain or forget the connection.";
const SAVE: &str = "Could not save the connection securely in your system keychain.";
const CLEAR: &str =
    "Could not forget the connection. Check your system keychain for FlatCoworker or revoke the key.";
const LIMIT: usize = 18 * 1024; // Includes JSON escaping of the address and key.

// Serialize changes to the marker and the single per-user keyring entry.
static ACCESS: Mutex<()> = Mutex::new(());

fn with_entry<T>(op: impl FnOnce(&Entry) -> keyring::Result<T>) -> keyring::Result<T> {
    // Neither keyring metadata nor the choice of entry depends on any login or file content.
    #[cfg(not(test))]
    {
        op(&Entry::new("org.flatclaw.flatcoworker", "connection-v1")?)
    }
    #[cfg(test)]
    {
        tests::MOCK.with(op)
    }
}

// Accept only the storage schema. Client::new still enforces provider and endpoint policy.
fn validate(login: &Value) -> Result<(), String> {
    let fields = login.as_object().ok_or(INVALID)?;
    let text = |name: &str, max: usize| {
        fields
            .get(name)
            .and_then(Value::as_str)
            .filter(|s| s.len() <= max && !s.chars().any(char::is_control))
            .ok_or(INVALID)
    };
    let provider = text("provider", 16)?;
    let address = text("address", 4096)?;
    let key = text("key", 4096)?;
    let model = text("model", 200)?;
    let device = fields.contains_key("device");
    if fields.len() != 4 + usize::from(device)
        || !matches!(provider, "flatclaw" | "openai" | "synthetic" | "custom")
        || (matches!(provider, "flatclaw" | "custom") && address.trim().is_empty())
        || (provider != "custom" && key.trim().is_empty())
        || (provider != "flatclaw" && model.trim().is_empty())
        || (device && text("device", 80)?.trim().is_empty())
    {
        return Err(INVALID.into());
    }
    Ok(())
}

fn remove_marker(dir: &Path) -> Result<bool, String> {
    match fs::remove_file(dir.join(MARKER)) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(CLEAR.into()),
    }
}

fn delete_secret() -> Result<(), String> {
    match with_entry(Entry::delete_credential) {
        // The macOS backend discards the status from SecKeychainItemDelete.
        #[cfg(target_os = "macos")]
        Ok(()) => match with_entry(Entry::get_secret).map(Zeroizing::new) {
            Err(Error::NoEntry) => Ok(()),
            _ => Err(CLEAR.into()),
        },
        #[cfg(not(target_os = "macos"))]
        Ok(()) => Ok(()),
        Err(Error::NoEntry) => Ok(()),
        Err(_) => Err(CLEAR.into()),
    }
}

fn forget(dir: &Path) -> Result<(), String> {
    // Revoke opt-in first. If the marker is stuck, still try to prevent a stale restore.
    let removed = remove_marker(dir);
    if matches!(removed, Ok(true))
        || (removed.is_err() && fs::symlink_metadata(dir.join(MARKER)).is_ok_and(|m| m.is_file()))
    {
        delete_secret()?;
    }
    removed.map(|_| ())
}

pub fn load(dir: &Path) -> Result<Option<Value>, String> {
    let _guard = ACCESS.lock().map_err(|_| LOAD)?;
    let path = dir.join(MARKER);
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(LOAD.into()),
        Ok(meta) if !meta.is_file() || meta.len() != 36 => return Err(INVALID.into()),
        Ok(_) => {}
    }
    let mut marker = String::new();
    File::open(path)
        .map_err(|_| LOAD)?
        .take(37)
        .read_to_string(&mut marker)
        .map_err(|_| INVALID)?;
    let id = Uuid::try_parse(&marker).map_err(|_| INVALID)?;
    if id.get_version_num() != 4 || id.get_variant() != Variant::RFC4122 || id.to_string() != marker
    {
        return Err(INVALID.into());
    }

    let secret = match with_entry(Entry::get_secret) {
        Ok(bytes) => Zeroizing::new(bytes),
        Err(Error::NoEntry) => {
            remove_marker(dir)?;
            return Ok(None);
        }
        Err(_) => return Err(LOAD.into()),
    };
    if secret.len() > LIMIT {
        return Err(INVALID.into());
    }
    let (saved_id, login): (&str, Value) = serde_json::from_slice(&secret).map_err(|_| INVALID)?;
    if saved_id != marker {
        return Err(INVALID.into());
    }
    validate(&login)?;
    Ok(Some(login))
}

pub fn save(dir: &Path, login: &Value) -> Result<(), String> {
    let _guard = ACCESS.lock().map_err(|_| SAVE)?;
    if let Err(error) = validate(login) {
        forget(dir)?;
        return Err(error);
    }
    let id = Uuid::new_v4().to_string();
    let mut secret = Zeroizing::new(Vec::with_capacity(LIMIT));
    serde_json::to_writer(&mut *secret, &(&id, login)).map_err(|_| SAVE)?;
    // Credential Manager limits the entire blob, including the escaped JSON and ID.
    #[cfg(windows)]
    if secret.len() > 2560 {
        return Err("This connection is too large for Windows Credential Manager. Your previous saved connection is unchanged.".into());
    }
    forget(dir)?;

    // Stage only a fresh generation ID. Publish it last, never a partial opt-in.
    fs::create_dir_all(dir).map_err(|_| SAVE)?;
    let mut marker = NamedTempFile::new_in(dir).map_err(|_| SAVE)?;
    marker.write_all(id.as_bytes()).map_err(|_| SAVE)?;
    marker.as_file().sync_all().map_err(|_| SAVE)?;
    with_entry(|entry| entry.set_secret(&secret)).map_err(|_| SAVE)?;
    if marker.persist_noclobber(dir.join(MARKER)).is_err() {
        delete_secret()?;
        return Err(SAVE.into());
    }
    Ok(())
}

pub fn clear(dir: &Path) -> Result<(), String> {
    let _guard = ACCESS.lock().map_err(|_| CLEAR)?;
    forget(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use keyring::mock::MockCredential;
    use serde_json::json;
    use tempfile::tempdir;

    // Never install a process-wide builder or construct a platform credential in tests.
    thread_local! {
        pub(super) static MOCK: Entry = Entry::new_with_credential(Box::<MockCredential>::default());
    }

    fn fail_next_operation() {
        MOCK.with(|entry| {
            entry
                .get_credential()
                .downcast_ref::<MockCredential>()
                .unwrap()
                .set_error(Error::Invalid("fixture".into(), "private detail".into()));
        });
    }

    fn login() -> Value {
        json!({"provider":"custom", "address":"https://example.invalid/v1",
               "key":"fixture-only", "model":"example-model"})
    }

    #[test]
    fn no_keyring_without_a_valid_opt_in() {
        let dir = tempdir().unwrap();
        let dir = dir.path();
        fail_next_operation();
        assert!(load(dir).unwrap().is_none());
        clear(dir).unwrap();
        assert!(save(dir, &Value::Null).is_err());
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
        for bad in [
            "{}",
            "00000000-0000-0000-0000-000000000000",
            &"x".repeat(4096),
        ] {
            fs::write(dir.join(MARKER), bad).unwrap();
            assert!(load(dir).is_err());
        }
        fs::remove_file(dir.join(MARKER)).unwrap();
        fs::create_dir(dir.join(MARKER)).unwrap();
        assert_eq!(load(dir).unwrap_err(), INVALID);
        assert_eq!(clear(dir).unwrap_err(), CLEAR);
        // The injected error is still pending.
        assert!(matches!(
            MOCK.with(Entry::get_secret),
            Err(Error::Invalid(..))
        ));
    }

    #[test]
    fn only_the_current_generation_can_restore_the_complete_login() {
        let dir = tempdir().unwrap();
        let dir = dir.path();
        let path = dir.join(MARKER);
        let account = json!({"provider":"flatclaw", "address":"https://example.invalid",
                             "key":"fixture-only", "model":"", "device":"fixture-device"});
        save(dir, &account).unwrap();
        let old = fs::read_to_string(&path).unwrap();
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
        assert_eq!(Uuid::try_parse(&old).unwrap().to_string(), old);
        assert!(load(dir).unwrap().as_ref() == Some(&account));

        let mut account = login();
        account["key"] = json!(""); // A custom endpoint can be keyless.
        save(dir, &account).unwrap();
        assert!(load(dir).unwrap().as_ref() == Some(&account));
        fs::write(&path, old).unwrap();
        assert_eq!(load(dir).unwrap_err(), INVALID);
        clear(dir).unwrap();
        assert!(matches!(MOCK.with(Entry::get_secret), Err(Error::NoEntry)));
        clear(dir).unwrap();
    }

    #[test]
    fn invalid_or_missing_secrets_are_not_restored() {
        let dir = tempdir().unwrap();
        let dir = dir.path();
        save(dir, &login()).unwrap();
        let id = fs::read_to_string(dir.join(MARKER)).unwrap();
        let mut bad = login();
        bad["key"] = json!(["wrong type"]);
        let bytes = serde_json::to_vec(&(id, bad)).unwrap();
        MOCK.with(|entry| entry.set_secret(&bytes)).unwrap();
        assert_eq!(load(dir).unwrap_err(), INVALID);
        MOCK.with(Entry::delete_credential).unwrap();
        assert!(load(dir).unwrap().is_none());
        assert!(!dir.join(MARKER).exists());
    }

    #[cfg(windows)]
    #[test]
    fn oversized_credential_does_not_replace_the_saved_connection() {
        let dir = tempdir().unwrap();
        save(dir.path(), &login()).unwrap();
        let mut large = login();
        large["key"] = json!("x".repeat(2500));
        assert!(save(dir.path(), &large).is_err());
        assert_eq!(load(dir.path()).unwrap(), Some(login()));
    }

    #[test]
    fn failures_are_redacted_and_revoke_opt_in() {
        let dir = tempdir().unwrap();
        let dir = dir.path();
        fail_next_operation();
        assert_eq!(save(dir, &login()).unwrap_err(), SAVE);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
        save(dir, &login()).unwrap();
        fail_next_operation();
        assert_eq!(load(dir).unwrap_err(), LOAD);
        assert!(load(dir).unwrap().is_some()); // Unlock can be retried.
        fail_next_operation();
        assert_eq!(clear(dir).unwrap_err(), CLEAR);
        assert!(load(dir).unwrap().is_none());
        save(dir, &login()).unwrap();
        assert!(save(dir, &json!({"provider":"unknown"})).is_err());
        assert!(load(dir).unwrap().is_none());
    }
}
