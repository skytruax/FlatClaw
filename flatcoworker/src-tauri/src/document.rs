pub const PDF_LIMIT: usize = 16 * 1024 * 1024;
pub(super) const TOO_LARGE: &str = "Choose a PDF up to 16 MiB.";

pub fn is_pdf(path: &str) -> bool {
    path.rsplit_once('.').is_some_and(|(stem, ext)| {
        !stem.is_empty() && !stem.ends_with('/') && ext.eq_ignore_ascii_case("pdf")
    })
}

#[cfg(windows)]
mod windows;

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub fn pdf_text(_bytes: &[u8]) -> Result<String, String> {
    Err("Local PDF reading requires Poppler on Linux, macOS or Windows.".into())
}

#[cfg(all(test, not(any(target_os = "linux", target_os = "macos", windows))))]
pub(super) fn pdf_reader_available() -> bool {
    false
}

#[cfg(all(test, any(target_os = "linux", target_os = "macos", windows)))]
pub(super) use reader::pdf_reader_available;
#[cfg(any(target_os = "linux", target_os = "macos", windows))]
pub use reader::pdf_text;

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
mod reader {
    #[cfg(windows)]
    use super::windows::{launch, program, MISSING, OUTPUT_LIMIT_STATUS};
    use super::{PDF_LIMIT, TOO_LARGE};
    use std::io::{self, Read};
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    #[cfg(unix)]
    use std::os::unix::process::{CommandExt, ExitStatusExt};
    #[cfg(unix)]
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command, ExitStatus, Output};
    use std::time::{Duration, Instant};

    pub(super) const TEXT_LIMIT: usize = 64_000;
    pub(super) const TIMEOUT: Duration = Duration::from_secs(5);
    const TRUNCATED: &str = "\n\n[PDF text truncated]";
    const MALFORMED: &str = "This PDF is malformed or damaged. Try exporting it again.";
    #[cfg(target_os = "linux")]
    const MISSING: &str =
        "Local PDF reading requires Poppler (poppler-utils) at /usr/bin/pdftotext.";
    #[cfg(target_os = "macos")]
    const MISSING: &str = "Local PDF reading requires Poppler (`brew install poppler`). \
        Expected /opt/homebrew/bin/pdftotext or /usr/local/bin/pdftotext.";
    const FAILED: &str = "Could not run the local PDF reader safely.";

    #[cfg(target_os = "linux")]
    fn program() -> io::Result<PathBuf> {
        let path = Path::new("/usr/bin/pdftotext");
        let file = path.metadata()?;
        if !file.is_file() || file.mode() & 0o111 == 0 {
            return Err(io::ErrorKind::NotFound.into());
        }
        Ok(path.to_owned())
    }

    #[cfg(target_os = "macos")]
    fn program() -> io::Result<PathBuf> {
        for prefix in [Path::new("/opt/homebrew"), Path::new("/usr/local")] {
            let path = prefix.join("bin/pdftotext");
            let target = match path.canonicalize() {
                Ok(target) => target,
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            // Homebrew links bin/pdftotext into Cellar/poppler/<version>/bin.
            // Never execute a link into a project, download or other prefix.
            let cellar = prefix.join("Cellar/poppler");
            if target != path
                && !target
                    .strip_prefix(cellar)
                    .is_ok_and(|p| p.components().count() == 3 && p.ends_with("bin/pdftotext"))
            {
                continue;
            }
            let file = target.metadata()?;
            if !file.is_file() || file.mode() & 0o111 == 0 {
                continue;
            }
            // SAFETY: geteuid takes no arguments and cannot fail.
            let user = unsafe { libc::geteuid() };
            for entry in target.ancestors() {
                let info = entry.symlink_metadata()?;
                if info.is_symlink()
                    || (info.uid() != 0 && info.uid() != user)
                    || info.mode() & 0o002 != 0
                    || (info.mode() & 0o020 != 0 && !matches!(info.gid(), 0 | 80))
                // wheel, admin
                {
                    return Err(io::ErrorKind::NotFound.into());
                }
            }
            return Ok(target);
        }
        Err(io::ErrorKind::NotFound.into())
    }

    // Probe installation only. If an installed helper cannot actually run,
    // extraction tests should fail rather than silently taking the missing path.
    #[cfg(test)]
    pub(crate) fn pdf_reader_available() -> bool {
        match program() {
            Ok(_) => true,
            Err(e) if e.kind() == io::ErrorKind::NotFound => false,
            Err(e) => panic!("Could not inspect the local Poppler installation: {e}"),
        }
    }

    pub(super) fn capture(stream: impl Read) -> io::Result<Vec<u8>> {
        let mut bytes = Vec::new();
        stream.take(TEXT_LIMIT as u64 + 1).read_to_end(&mut bytes)?;
        Ok(bytes)
    }

    fn run(bytes: &[u8]) -> io::Result<Output> {
        let mut command = Command::new(program()?);
        command
            .args(["-enc", "UTF-8", "-eol", "unix", "-", "-"])
            .env_clear()
            .env("LC_ALL", "C");
        launch(command, bytes)
    }

    #[cfg(unix)]
    fn launch(mut command: Command, bytes: &[u8]) -> io::Result<Output> {
        use std::fs::Permissions;
        use std::io::{Seek, Write};
        use std::os::unix::fs::PermissionsExt;

        // Never pass a workspace path, inherit TMPDIR, or block writing to a child
        // that stopped reading. All three streams are anonymous, seekable files.
        let scratch = tempfile::Builder::new()
            .prefix(".flatcoworker-pdf-")
            .permissions(Permissions::from_mode(0o700))
            .tempdir_in("/tmp")?;
        let mut input = tempfile::tempfile_in(scratch.path())?;
        input.write_all(bytes)?;
        input.rewind()?;
        let mut stdout = tempfile::tempfile_in(scratch.path())?;
        let mut stderr = tempfile::tempfile_in(scratch.path())?;
        command
            .env("HOME", scratch.path())
            .env("TMPDIR", scratch.path())
            .current_dir(scratch.path())
            .stdin(input)
            .stdout(stdout.try_clone()?)
            .stderr(stderr.try_clone()?);

        #[cfg(target_os = "macos")]
        // SAFETY: getdtablesize takes no arguments; query before fork.
        let max_fd = unsafe { libc::getdtablesize() };

        // SAFETY: only child-side syscalls and stack data between fork and
        // exec. CLOEXEC leaves the spawn error pipe usable until exec succeeds.
        unsafe {
            command.pre_exec(move || {
                #[cfg(target_os = "linux")]
                if libc::syscall(
                    libc::SYS_close_range,
                    3u32,
                    u32::MAX,
                    libc::CLOSE_RANGE_CLOEXEC,
                ) < 0
                {
                    return Err(io::Error::last_os_error());
                }
                #[cfg(target_os = "macos")]
                {
                    if max_fd < 3 {
                        return Err(io::ErrorKind::Other.into());
                    }
                    for fd in 3..max_fd {
                        if libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) < 0 {
                            let error = io::Error::last_os_error();
                            if error.raw_os_error() != Some(libc::EBADF) {
                                return Err(error);
                            }
                        }
                    }
                }
                // Bound both streams at write time, even between polls. Limit
                // CPU and disable file core dumps. Darwin's RLIMIT_AS aliases
                // RLIMIT_RSS, not an enforced virtual address space limit.
                for (resource, cap) in [
                    (libc::RLIMIT_FSIZE, (TEXT_LIMIT + 1) as libc::rlim_t),
                    (libc::RLIMIT_CPU, TIMEOUT.as_secs() as libc::rlim_t + 1),
                    #[cfg(target_os = "linux")]
                    (libc::RLIMIT_AS, 512 * 1024 * 1024),
                    (libc::RLIMIT_CORE, 0),
                ] {
                    let mut limit = libc::rlimit {
                        rlim_cur: 0,
                        rlim_max: 0,
                    };
                    if libc::getrlimit(resource, &mut limit) < 0 {
                        return Err(io::Error::last_os_error());
                    }
                    limit.rlim_cur = limit.rlim_cur.min(cap);
                    limit.rlim_max = limit.rlim_cur;
                    if libc::setrlimit(resource, &limit) < 0 {
                        return Err(io::Error::last_os_error());
                    }
                }
                Ok(())
            });
        }

        let until = Instant::now() + TIMEOUT;
        let mut child = command.spawn()?;
        let status = wait(&mut child, until)?;
        scratch.close()?;
        stdout.rewind()?;
        stderr.rewind()?;
        Ok(Output {
            status,
            stdout: capture(stdout)?,
            stderr: capture(stderr)?,
        })
    }

    pub(super) fn wait(child: &mut Child, until: Instant) -> io::Result<ExitStatus> {
        loop {
            match child.try_wait() {
                Ok(Some(status)) => return Ok(status),
                Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(5)),
                result => {
                    let killed = child.kill();
                    child.wait()?;
                    killed?;
                    return Err(result.err().unwrap_or(io::ErrorKind::TimedOut.into()));
                }
            }
        }
    }

    fn extract(output: io::Result<Output>) -> Result<String, String> {
        let output = output.map_err(|e| match e.kind() {
            io::ErrorKind::NotFound => MISSING,
            io::ErrorKind::TimedOut => "Local PDF text extraction timed out. Try a smaller PDF.",
            _ => FAILED,
        })?;
        // Poppler can report a bad password as an ordinary open error. Never
        // forward diagnostics: they can include paths or document contents.
        if output.status.code() == Some(127) {
            return Err(MISSING.into());
        }
        let errors = String::from_utf8_lossy(&output.stderr);
        if output.status.code() == Some(3) || errors.contains("Incorrect password") {
            return Err("This PDF is password-protected or disallows text extraction.".into());
        }
        let mut truncated = output.stdout.len() > TEXT_LIMIT;
        #[cfg(unix)]
        let hit_limit = truncated && output.status.signal() == Some(libc::SIGXFSZ);
        #[cfg(windows)]
        let hit_limit = truncated && output.status.code() == Some(OUTPUT_LIMIT_STATUS as i32);
        #[cfg(unix)]
        if output.status.signal().is_some() && !hit_limit {
            return Err("This PDF is damaged or too complex to extract safely.".into());
        }
        if (!output.status.success() && !hit_limit)
            || output.stderr.len() > TEXT_LIMIT
            || errors.contains("Syntax Error")
        {
            return Err(MALFORMED.into());
        }

        // The byte limit can interrupt a UTF-8 sequence. A final form feed is
        // normal; skip empty pages without renumbering the following ones.
        let raw = match std::str::from_utf8(&output.stdout) {
            Ok(text) => text,
            Err(e) if truncated && e.error_len().is_none() => {
                std::str::from_utf8(&output.stdout[..e.valid_up_to()]).map_err(|_| MALFORMED)?
            }
            Err(_) => return Err(MALFORMED.into()),
        };
        let mut text = String::new();
        for (index, page) in raw.split('\x0c').enumerate() {
            let page =
                page.trim_matches(|c: char| c.is_whitespace() || c.is_control() || c == '\u{feff}');
            let Some(first) = page.chars().next() else {
                continue;
            };
            let separator = if text.is_empty() { "" } else { "\n\n" };
            let label = format!("{separator}[Page {}]\n", index + 1);
            // Never cut a page label or leave one without any page content.
            if text.len() + label.len() + first.len_utf8() > TEXT_LIMIT - TRUNCATED.len() {
                truncated = true;
                break;
            }
            text.push_str(&label);
            text.push_str(page);
            if text.len() > TEXT_LIMIT {
                truncated = true;
                break;
            }
        }
        if text.is_empty() {
            return Err(
                "No extractable text in this PDF. Scanned or image-only pages need OCR.".into(),
            );
        }
        if truncated {
            let mut end = text.len().min(TEXT_LIMIT - TRUNCATED.len());
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
            text.push_str(TRUNCATED);
        }
        Ok(text)
    }

    /// Blocking. Only the supplied bytes, never a filename or URL, reach Poppler.
    pub fn pdf_text(bytes: &[u8]) -> Result<String, String> {
        if bytes.len() > PDF_LIMIT {
            return Err(TOO_LARGE.into());
        }
        if !bytes.starts_with(b"%PDF-")
            || !bytes[bytes.len().saturating_sub(1024)..]
                .windows(5)
                .any(|s| s == b"%%EOF")
        {
            return Err(MALFORMED.into());
        }
        extract(run(bytes))
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::document::test_pdf;
        #[cfg(windows)]
        use std::os::windows::process::ExitStatusExt;

        fn exit(code: u8) -> ExitStatus {
            #[cfg(unix)]
            return ExitStatus::from_raw(i32::from(code) << 8);
            #[cfg(windows)]
            return ExitStatus::from_raw(u32::from(code));
        }

        #[test]
        fn rejects_bad_input_before_spawning() {
            assert_eq!(pdf_text(b"not a PDF").unwrap_err(), MALFORMED);
            assert_eq!(pdf_text(b"%PDF-1.4\ntruncated").unwrap_err(), MALFORMED);
            assert_eq!(pdf_text(&vec![0; PDF_LIMIT + 1]).unwrap_err(), TOO_LARGE);
        }

        #[test]
        fn missing_helper_explains_setup_and_other_failures_stay_private() {
            let failure = |kind| extract(Err(io::Error::new(kind, "private details"))).unwrap_err();
            let missing = failure(io::ErrorKind::NotFound);
            assert_eq!(missing, MISSING);
            assert!(missing.contains("Poppler") && missing.contains("pdftotext"));
            #[cfg(target_os = "linux")]
            assert!(missing.contains("poppler-utils"));
            #[cfg(target_os = "macos")]
            assert!(missing.contains("brew install poppler"));
            #[cfg(windows)]
            assert!(missing.contains(r"Program Files\poppler\Library\bin\pdftotext.exe"));
            assert!(failure(io::ErrorKind::TimedOut).contains("timed out"));
            assert_eq!(failure(io::ErrorKind::PermissionDenied), FAILED);
        }

        #[test]
        fn only_successful_bounded_output_becomes_text() {
            let result = |code, stdout, stderr| {
                extract(Ok(Output {
                    status: exit(code),
                    stdout,
                    stderr,
                }))
            };
            let pages = b"  one\n\x0c\x0cthree\x0c".to_vec();
            assert_eq!(
                result(0, pages.clone(), vec![]).unwrap(),
                "[Page 1]\none\n\n[Page 3]\nthree"
            );
            assert_eq!(result(127, pages.clone(), vec![]).unwrap_err(), MISSING);
            assert_eq!(
                result(1, vec![b'x'; TEXT_LIMIT + 1], vec![]).unwrap_err(),
                MALFORMED
            );
            assert_eq!(
                result(0, pages.clone(), b"Syntax Error: private".to_vec()).unwrap_err(),
                MALFORMED
            );
            assert_eq!(
                result(0, pages, vec![b'x'; TEXT_LIMIT + 1]).unwrap_err(),
                MALFORMED
            );
            assert_eq!(result(0, vec![0xff], vec![]).unwrap_err(), MALFORMED);
        }

        #[test]
        fn poppler_extracts_numbered_pages_and_rejects_blank_or_broken_files() {
            let pdf = test_pdf(&["First sheet", "", "Last sheet"]);
            if !pdf_reader_available() {
                assert_eq!(pdf_text(&pdf).unwrap_err(), MISSING);
                return;
            }
            assert_eq!(
                pdf_text(&pdf).unwrap(),
                "[Page 1]\nFirst sheet\n\n[Page 3]\nLast sheet"
            );
            assert!(pdf_text(&test_pdf(&[""])).unwrap_err().contains("OCR"));
            assert_eq!(pdf_text(b"%PDF-1.4\n%%EOF").unwrap_err(), MALFORMED);

            let page = "Synthetic sample line for the local PDF reader.\n".repeat(50);
            let long = test_pdf(&[page.as_str(); 32]);
            let output = run(&long).unwrap();
            assert_eq!(output.stdout.len(), TEXT_LIMIT + 1);
            let text = extract(Ok(output)).unwrap();
            assert!(text.len() <= TEXT_LIMIT && text.ends_with(TRUNCATED));
        }

        #[test]
        fn diagnostics_are_private_and_truncation_is_utf8_safe() {
            let denied = Output {
                status: exit(1),
                stdout: b"partial text".to_vec(),
                stderr: b"Command Line Error: Incorrect password /home/synthetic".to_vec(),
            };
            let error = extract(Ok(denied)).unwrap_err();
            assert!(error.contains("password") && !error.contains("synthetic"));

            let mut stdout = "\u{20ac}".repeat(TEXT_LIMIT / 3 + 1).into_bytes();
            stdout.truncate(TEXT_LIMIT + 1);
            let text = extract(Ok(Output {
                #[cfg(unix)]
                status: ExitStatus::from_raw(libc::SIGXFSZ),
                #[cfg(windows)]
                status: ExitStatus::from_raw(OUTPUT_LIMIT_STATUS),
                stdout,
                stderr: Vec::new(),
            }))
            .unwrap();
            assert!(text.len() <= TEXT_LIMIT && text.ends_with(TRUNCATED));
            assert!(!text.contains('\u{fffd}'));
        }
    }
}

#[test]
fn recognizes_only_the_final_pdf_extension() {
    assert!(is_pdf("reports/-section.1.PdF"));
    for path in [
        "pdf",
        ".pdf",
        "docs/.pdf",
        "doc.pdf.txt",
        "a.pdf/b",
        "a.pdf ",
    ] {
        assert!(!is_pdf(path));
    }
}

// Build an ASCII-only fixture with a real page tree, streams and xref. This
// also exercises files that would otherwise pass the plain-text editor checks.
#[cfg(test)]
pub(super) fn test_pdf(pages: &[&str]) -> Vec<u8> {
    use std::fmt::Write;

    let kids: String = (0..pages.len())
        .map(|i| format!("{} 0 R ", 4 + 2 * i))
        .collect();
    let mut objects = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        format!(
            "<< /Type /Pages /Count {} /Kids [{kids}] /MediaBox [0 0 612 792] \
             /Resources << /Font << /F1 3 0 R >> >> >>",
            pages.len()
        ),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_owned(),
    ];
    for page in pages {
        let content = objects.len() + 2;
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /Contents {content} 0 R >>"
        ));
        let mut stream = "BT /F1 10 Tf 36 750 Td 12 TL\n".to_owned();
        for line in page.lines() {
            writeln!(stream, "({line}) Tj T*").unwrap();
        }
        stream.push_str("ET\n");
        objects.push(format!(
            "<< /Length {} >>\nstream\n{stream}endstream",
            stream.len()
        ));
    }
    let mut pdf = "%PDF-1.4\n".to_owned();
    let size = objects.len() + 1;
    let mut xref = format!("xref\n0 {size}\n0000000000 65535 f \n");
    for (i, object) in objects.iter().enumerate() {
        writeln!(xref, "{:010} 00000 n ", pdf.len()).unwrap();
        writeln!(pdf, "{} 0 obj\n{object}\nendobj", i + 1).unwrap();
    }
    let offset = pdf.len();
    writeln!(
        pdf,
        "{xref}trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{offset}\n%%EOF"
    )
    .unwrap();
    pdf.into_bytes()
}
