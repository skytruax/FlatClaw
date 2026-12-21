use super::{is_pdf, Reply, MIB};
use crate::workspace::save_copy;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::path::Path;

const INVALID_PDF: &str = "The Gateway returned an invalid PDF or one larger than 1 MiB.";

// The resource URI identifies this response format. Never resolve it or use it as a path.
pub(super) fn decode(result: &Value) -> Result<Vec<u8>, String> {
    let [notice, item] = result["content"].as_array().ok_or(INVALID_PDF)?.as_slice() else {
        return Err(INVALID_PDF.into());
    };
    let resource = &item["resource"];
    if result.get("isError").is_some_and(|flag| flag != false)
        || notice != &json!({"type":"text","text":"PDF prepared for local saving."})
        || item.as_object().ok_or(INVALID_PDF)?.len() != 2
        || item["type"] != "resource"
        || resource.as_object().ok_or(INVALID_PDF)?.len() != 3
        || resource["uri"] != "flatclaw://document/report.pdf"
        || resource["mimeType"] != "application/pdf"
    {
        return Err(INVALID_PDF.into());
    }
    let blob = resource["blob"].as_str().ok_or(INVALID_PDF)?;
    if blob.len() > MIB.div_ceil(3) * 4 {
        return Err(INVALID_PDF.into());
    }
    let bytes = STANDARD.decode(blob).map_err(|_| INVALID_PDF)?;
    let version = bytes.strip_prefix(b"%PDF-").ok_or(INVALID_PDF)?;
    let end = bytes.trim_ascii_end();
    if bytes.len() > MIB
        || !matches!(version, [b'1' | b'2', b'.', b'0'..=b'9', b'\r' | b'\n', ..])
        || !(end.ends_with(b"\n%%EOF") || end.ends_with(b"\r%%EOF"))
    {
        return Err(INVALID_PDF.into());
    }
    Ok(bytes)
}

pub(super) fn save(path: &Path, bytes: &[u8]) -> Reply {
    if !path.is_absolute()
        || !path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| is_pdf(name) && !name.contains(':'))
    {
        return Err("Choose a new file with a .pdf extension.".into());
    }
    save_copy(path, bytes)?;
    Ok(json!({"terminal":{"text":"PDF saved locally."}}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::test_pdf;

    fn result(bytes: &[u8]) -> Value {
        json!({"content":[
            {"type":"text","text":"PDF prepared for local saving."},
            {"type":"resource","resource":{"uri":"flatclaw://document/report.pdf",
                "mimeType":"application/pdf","blob":STANDARD.encode(bytes)}}
        ]})
    }

    #[test]
    fn only_a_successful_exact_pdf_resource_is_accepted() {
        let bytes = test_pdf(&["Example"]);
        let mut valid = result(&bytes);
        assert_eq!(decode(&valid).unwrap(), bytes);
        valid["isError"] = json!(false);
        assert_eq!(decode(&valid).unwrap(), bytes);
        for (key, value) in [
            ("/isError", json!(true)),
            ("/isError", json!("false")),
            ("/content/0/text", json!("Saved to a private path")),
            ("/content/1/type", json!("image")),
            ("/content/1/resource/uri", json!("file:///other.pdf")),
            ("/content/1/resource/mimeType", json!("text/plain")),
            ("/content/1/resource/blob", json!("not base64!")),
        ] {
            let mut bad = valid.clone();
            *bad.pointer_mut(key).unwrap() = value;
            assert_eq!(decode(&bad).unwrap_err(), INVALID_PDF);
        }
        let items = valid["content"].as_array_mut().unwrap();
        items.push(json!({"type":"text","text":"extra"}));
        assert!(decode(&valid).is_err());
        valid["content"].as_array_mut().unwrap().truncate(1);
        assert!(decode(&valid).is_err());
    }

    #[test]
    fn checks_header_eof_and_both_base64_size_bounds() {
        for data in [
            "fake\n%%EOF",
            "%PDF-unknown\n%%EOF",
            "%PDF-1.7\n",
            "%PDF-1.7\n%%EOF\nextra",
        ] {
            assert!(decode(&result(data.as_bytes())).is_err());
        }
        let mut bytes = b"%PDF-1.7\n".to_vec();
        bytes.resize(MIB - 6, b' ');
        bytes.extend_from_slice(b"\n%%EOF");
        assert_eq!(decode(&result(&bytes)).unwrap().len(), MIB);
        // One extra byte still fits in the same number of base64 characters.
        bytes.push(b'\n');
        assert!(decode(&result(&bytes)).is_err());
        bytes.extend_from_slice(b"\r\n");
        assert!(decode(&result(&bytes)).is_err());
    }

    #[test]
    fn saves_only_new_pdfs_and_returns_no_path_or_data() {
        let dir = tempfile::tempdir().unwrap();
        let bytes = test_pdf(&["Private contents"]);
        let wrong = dir.path().join("report.pdf.txt");
        assert!(save(&wrong, &bytes).is_err());
        assert!(!wrong.exists());
        let path = dir.path().join("private.PDF");
        assert_eq!(
            save(&path, &bytes).unwrap(),
            json!({"terminal":{"text":"PDF saved locally."}})
        );
        let error = save(&path, &test_pdf(&["Replacement"])).unwrap_err();
        assert!(!error.contains("private"));
        assert_eq!(std::fs::read(path).unwrap(), bytes);
    }
}
