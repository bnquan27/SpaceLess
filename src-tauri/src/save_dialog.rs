use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};
use windows::{
    core::{HRESULT, HSTRING, PCWSTR},
    Win32::{
        Foundation::HWND,
        System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER},
        UI::Shell::{
            Common::COMDLG_FILTERSPEC, FileSaveDialog, IFileSaveDialog, FOS_DONTADDTORECENT,
            FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_OVERWRITEPROMPT, SIGDN_FILESYSPATH,
            FOLDERID_Downloads, KF_FLAG_DEFAULT, SHGetKnownFolderPath,
        },
    },
};

pub fn downloads() -> windows::core::Result<PathBuf> {
    unsafe {
        let value = SHGetKnownFolderPath(&FOLDERID_Downloads, KF_FLAG_DEFAULT, None)?;
        let path = PathBuf::from(OsString::from_wide(value.as_wide()));
        CoTaskMemFree(Some(value.0.cast()));
        Ok(path)
    }
}

pub fn export_design_notes(window: tauri::WebviewWindow, direction: String, content: String) -> Result<(), String> {
    use std::io::Write;
    if window.label() != "main" || !matches!(direction.as_str(), "orbit" | "deep-space" | "signal" | "daylight") || content.is_empty() || content.len() > 16_384 {
        return Err("Ghi chú thiết kế không hợp lệ.".into());
    }
    let unavailable = |_| "Không thể lưu ghi chú vào Downloads.".to_owned();
    let folder = downloads().map_err(|_| "Không tìm thấy thư mục Downloads.".to_owned())?;
    let mut temp = tempfile::NamedTempFile::new_in(&folder).map_err(unavailable)?;
    temp.write_all(content.as_bytes()).map_err(unavailable)?;
    temp.persist_noclobber(folder.join(format!("spaceless-{direction}.md"))).map_err(|error| {
        if error.error.kind() == std::io::ErrorKind::AlreadyExists { "Ghi chú đã tồn tại trong Downloads.".into() }
        else { unavailable(error.error) }
    })?;
    Ok(())
}

fn file_type(suggested: &str) -> (&'static str, Option<String>) {
    let extension = std::path::Path::new(suggested)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let label = match extension.as_str() {
        "png" => "Ảnh PNG",
        "jpg" | "jpeg" => "Ảnh JPEG",
        "webp" => "Ảnh WebP",
        "pdf" => "Tài liệu PDF",
        "txt" => "Tệp văn bản",
        "csv" => "Tệp CSV",
        "docx" => "Tài liệu Word",
        "xlsx" => "Bảng tính Excel",
        "pptx" => "Bản trình chiếu PowerPoint",
        "zip" => "Tệp nén ZIP",
        _ => return ("Tất cả tệp", None),
    };
    (label, Some(extension))
}

pub fn choose(owner: HWND, suggested: &str) -> windows::core::Result<Option<PathBuf>> {
    let (label, extension) = file_type(suggested);
    let pattern = extension
        .as_ref()
        .map_or_else(|| "*.*".to_owned(), |ext| format!("*.{ext}"));
    let display = HSTRING::from(format!("{label} ({pattern})"));
    let pattern = HSTRING::from(pattern);
    // Called on the Tauri UI thread, which already owns the Windows COM apartment.
    unsafe {
        let dialog: IFileSaveDialog =
            CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetOptions(
            (dialog.GetOptions()? & !FOS_OVERWRITEPROMPT)
                | FOS_FORCEFILESYSTEM
                | FOS_NOCHANGEDIR
                | FOS_DONTADDTORECENT,
        )?;
        dialog.SetTitle(&HSTRING::from("Lưu tệp đính kèm"))?;
        dialog.SetFileTypes(&[COMDLG_FILTERSPEC {
            pszName: PCWSTR(display.as_ptr()),
            pszSpec: PCWSTR(pattern.as_ptr()),
        }])?;
        dialog.SetFileTypeIndex(1)?;
        if let Some(extension) = extension {
            dialog.SetDefaultExtension(&HSTRING::from(extension))?;
        }
        dialog.SetFileName(&HSTRING::from(suggested))?;
        if let Err(error) = dialog.Show(Some(owner)) {
            if error.code() == HRESULT(0x800704C7u32 as i32) {
                return Ok(None);
            }
            return Err(error);
        }
        let value = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = PathBuf::from(OsString::from_wide(value.as_wide()));
        CoTaskMemFree(Some(value.0.cast()));
        Ok(Some(path))
    }
}

#[cfg(test)]
mod tests {
    use super::file_type;

    #[test]
    fn uses_known_extension_or_all_files() {
        for (name, label, extension) in [
            ("notes.TXT", "Tệp văn bản", "txt"),
            ("photo.JPG", "Ảnh JPEG", "jpg"),
            ("photo.jpeg", "Ảnh JPEG", "jpeg"),
        ] {
            assert_eq!(file_type(name), (label, Some(extension.into())));
        }
        for name in ["notes", ".hidden", "unknown.exe"] {
            assert_eq!(file_type(name), ("Tất cả tệp", None));
        }
    }
}
