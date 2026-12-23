use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;

fn main() {
    // Direct cargo builds must not embed stale web assets after a FlatCode upgrade.
    const PIN: &str = "../../flatcode/upstream.json";
    const MANIFEST: &str = "../out/native/core.json";
    const ENGINE: &str = "../out/native/engine.js";
    const UI: &str = "../out/native/ui.js";
    const SEATBELT: &str = "../out/native/seatbelt-base.sb";
    const REBUILD: &str = "Run npm run build:ui in flatcoworker to rebuild the shared engine";
    for file in [PIN, MANIFEST, ENGINE, UI, SEATBELT] {
        println!("cargo:rerun-if-changed={file}");
    }
    // The macOS launcher includes these rules. An older UI build does not have them.
    assert!(
        fs::metadata(SEATBELT).is_ok_and(|m| m.is_file()),
        "{REBUILD}"
    );
    let load =
        |path| serde_json::from_slice::<Value>(&fs::read(path).expect(REBUILD)).expect(REBUILD);
    let pin = load(PIN);
    let manifest = load(MANIFEST);
    let ui_hash = Sha256::digest(fs::read(UI).expect(REBUILD));
    assert_eq!(manifest["uiSha256"], format!("{ui_hash:x}"), "{REBUILD}");
    for field in ["repository", "version", "tag", "commit"] {
        assert!(
            pin[field].is_string() && pin[field] == manifest[field],
            "{REBUILD}"
        );
    }
    let hash = Sha256::digest(fs::read(ENGINE).expect(REBUILD));
    assert_eq!(manifest["sha256"], format!("{hash:x}"), "{REBUILD}");
    let commit = pin["commit"].as_str().expect(REBUILD);
    let version = pin["version"].as_str().expect(REBUILD);
    assert!(commit.len() == 40 && commit.bytes().all(|ch| ch.is_ascii_hexdigit()));
    assert!(version.bytes().all(|ch| ch.is_ascii_digit() || ch == b'.'));
    println!(
        "cargo:rustc-env=FLATCOWORKER_CORE=FlatCoworker/{}/KiloCode/{version}/{commit}/{hash:x}/UI/{ui_hash:x}",
        env!("CARGO_PKG_VERSION")
    );
    tauri_build::build();
}
