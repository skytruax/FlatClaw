use super::reader::{capture, wait, TEXT_LIMIT, TIMEOUT};
use std::ffi::OsString;
use std::io::{self, Write};
use std::os::windows::ffi::OsStringExt;
use std::os::windows::fs::MetadataExt;
use std::os::windows::io::{AsHandle, AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
use std::os::windows::process::CommandExt;
use std::path::{Component, PathBuf, Prefix};
use std::process::{Command, Output, Stdio};
use std::ptr::{null, null_mut};
use std::thread;
use std::time::Instant;

pub(super) const MISSING: &str = concat!(
    "Local PDF reading requires Poppler. Ask an administrator to install ",
    r"Program Files\poppler\Library\bin\pdftotext.exe and its DLLs."
);
pub(super) const OUTPUT_LIMIT_STATUS: u32 = 0x2000_0001;

const CSIDL_PROGRAM_FILES: i32 = 0x26;
const CSIDL_WINDOWS: i32 = 0x24;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[link(name = "shell32")]
extern "system" {
    fn SHGetFolderPathW(
        hwnd: RawHandle,
        folder: i32,
        token: RawHandle,
        flags: u32,
        path: *mut u16,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetDriveTypeW(root: *const u16) -> u32;
    fn CreateJobObjectW(attributes: *const std::ffi::c_void, name: *const u16) -> RawHandle;
    fn SetInformationJobObject(
        job: RawHandle,
        class: i32,
        info: *const JobLimits,
        size: u32,
    ) -> i32;
    fn AssignProcessToJobObject(job: RawHandle, process: RawHandle) -> i32;
    fn TerminateProcess(process: RawHandle, code: u32) -> i32;
}

fn system_folder(id: i32) -> io::Result<PathBuf> {
    // Query the shell's known folders, not ProgramFiles/SystemRoot in our environment.
    let mut path = [0u16; 260];
    // SAFETY: the output buffer is MAX_PATH WCHARs. Neither optional handle is needed.
    if unsafe { SHGetFolderPathW(null_mut(), id, null_mut(), 0, path.as_mut_ptr()) } != 0 {
        return Err(io::ErrorKind::NotFound.into());
    }
    let len = path
        .iter()
        .position(|&c| c == 0)
        .ok_or(io::ErrorKind::InvalidData)?;
    let path = PathBuf::from(OsString::from_wide(&path[..len]));
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return Err(io::ErrorKind::InvalidData.into());
    };
    let Prefix::Disk(drive) = prefix.kind() else {
        return Err(io::ErrorKind::InvalidData.into());
    };
    let root = [u16::from(drive), b':' as u16, b'\\' as u16, 0];
    // SAFETY: root is a NUL-terminated drive root. Accept only DRIVE_FIXED.
    if !path.is_absolute() || unsafe { GetDriveTypeW(root.as_ptr()) } != 3 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(path)
}

pub(super) fn program() -> io::Result<PathBuf> {
    // Do not follow junctions out of Program Files, or use package-manager shims.
    let path = system_folder(CSIDL_PROGRAM_FILES)?.join(r"poppler\Library\bin\pdftotext.exe");
    for entry in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        let meta = entry.symlink_metadata()?;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || (entry == path.as_path() && !meta.is_file())
            || (entry != path.as_path() && !meta.is_dir())
        {
            return Err(io::ErrorKind::NotFound.into());
        }
    }
    Ok(path)
}

// JOBOBJECT_EXTENDED_LIMIT_INFORMATION (basic limits, IO_COUNTERS, memory limits).
#[repr(C)]
#[derive(Default)]
struct JobLimits {
    process_time: i64,
    job_time: i64,
    flags: u32,
    min_working_set: usize,
    max_working_set: usize,
    active_processes: u32,
    affinity: usize,
    priority: u32,
    scheduling: u32,
    io: [u64; 6],
    process_memory: usize,
    job_memory: usize,
    peak_process_memory: usize,
    peak_job_memory: usize,
}

fn reader_job() -> io::Result<OwnedHandle> {
    const PROCESS_TIME: u32 = 0x2;
    const ACTIVE_PROCESS: u32 = 0x8;
    const PROCESS_MEMORY: u32 = 0x100;
    const KILL_ON_JOB_CLOSE: u32 = 0x2000;
    let limits = JobLimits {
        flags: PROCESS_TIME | ACTIVE_PROCESS | PROCESS_MEMORY | KILL_ON_JOB_CLOSE,
        process_time: (TIMEOUT.as_secs() as i64 + 1) * 10_000_000, // 100 ns units
        active_processes: 1,
        process_memory: 512 * 1024 * 1024,
        ..JobLimits::default()
    };
    // SAFETY: create an unnamed, non-inheritable job. Its only handle is owned
    // here; class 9 takes the repr(C) structure above and retains no pointer.
    unsafe {
        let raw = CreateJobObjectW(null(), null());
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        if SetInformationJobObject(raw, 9, &limits, std::mem::size_of_val(&limits) as u32) == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }
}

pub(super) fn launch(mut command: Command, bytes: &[u8]) -> io::Result<Output> {
    let system = system_folder(CSIDL_WINDOWS)?;
    command
        .creation_flags(CREATE_NO_WINDOW)
        .current_dir(&system)
        .env("SystemRoot", &system)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    // Anonymous pipes avoid the user's TEMP directory altogether. The job is
    // dropped before scope joins on any early error, unblocking all three pipes.
    thread::scope(|scope| {
        let job = reader_job()?;
        let until = Instant::now() + TIMEOUT;
        let mut child = command.spawn()?;
        // SAFETY: both handles are live. No PDF bytes are sent before assignment.
        if unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0 {
            let error = io::Error::last_os_error();
            let killed = child.kill();
            child.wait()?;
            killed?;
            return Err(error);
        }
        let process = child.as_handle().try_clone_to_owned()?;
        let mut stdin = child.stdin.take().ok_or(io::ErrorKind::BrokenPipe)?;
        let mut stdout = child.stdout.take().ok_or(io::ErrorKind::BrokenPipe)?;
        let stderr = child.stderr.take().ok_or(io::ErrorKind::BrokenPipe)?;
        let input = thread::Builder::new().spawn_scoped(scope, move || stdin.write_all(bytes))?;
        let errors = thread::Builder::new().spawn_scoped(scope, move || capture(stderr))?;
        let output = thread::Builder::new().spawn_scoped(scope, move || {
            let data = capture(&mut stdout)?;
            if data.len() > TEXT_LIMIT {
                // SAFETY: this is a duplicated handle to this child only. Mark
                // intentional truncation distinctly from a parser crash/error.
                if unsafe { TerminateProcess(process.as_raw_handle(), OUTPUT_LIMIT_STATUS) } == 0 {
                    let error = io::Error::last_os_error();
                    // ERROR_ACCESS_DENIED also means the process already exited;
                    // the actual exit status below is still authoritative.
                    if error.raw_os_error() != Some(5) {
                        return Err(error);
                    }
                }
            }
            Ok(data)
        })?;
        let status = wait(&mut child, until)?;
        // Missing DLL, missing entry point or incompatible installation.
        if matches!(
            status.code().map(|n| n as u32),
            Some(0xc0000135 | 0xc0000139 | 0xc000007b)
        ) {
            return Err(io::ErrorKind::NotFound.into());
        }
        input.join().map_err(|_| io::ErrorKind::Other)??;
        Ok(Output {
            status,
            stdout: output.join().map_err(|_| io::ErrorKind::Other)??,
            stderr: errors.join().map_err(|_| io::ErrorKind::Other)??,
        })
    })
}
