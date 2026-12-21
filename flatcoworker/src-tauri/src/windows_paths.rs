use std::ffi::OsString;
use std::io;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::fs::MetadataExt;
use std::path::{Component, PathBuf, Prefix};
use std::ptr::null_mut;
use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, FILE_ATTRIBUTE_REPARSE_POINT};
use windows_sys::Win32::UI::Shell::{SHGetFolderPathW, CSIDL_PROGRAM_FILES, CSIDL_WINDOWS};

fn system_folder(id: u32) -> io::Result<PathBuf> {
    // Never resolve executable paths through PATH or environment variables.
    let mut path = [0u16; 260];
    // SAFETY: path holds MAX_PATH WCHARs. Both optional handles are null.
    let result =
        unsafe { SHGetFolderPathW(null_mut(), id as i32, null_mut(), 0, path.as_mut_ptr()) };
    if result != 0 {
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

pub fn system_root() -> io::Result<PathBuf> {
    system_folder(CSIDL_WINDOWS)
}

fn installed(relative: &str) -> io::Result<PathBuf> {
    let path = system_folder(CSIDL_PROGRAM_FILES)?.join(relative);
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

pub fn poppler() -> io::Result<PathBuf> {
    installed(r"poppler\Library\bin\pdftotext.exe")
}

pub fn git() -> io::Result<PathBuf> {
    // Git for Windows uses clangarm64 on ARM and mingw64 on x64.
    #[cfg(target_arch = "aarch64")]
    match installed(r"Git\clangarm64\bin\git.exe") {
        Err(error) if error.kind() == io::ErrorKind::NotFound => (),
        result => return result,
    }
    installed(r"Git\mingw64\bin\git.exe")
}
