use std::{
    ffi::OsString,
    os::windows::ffi::OsStringExt,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use windows::Win32::{
    System::Com::CoTaskMemFree,
    UI::Shell::{FOLDERID_Downloads, KF_FLAG_DEFAULT, SHGetKnownFolderPath},
};

pub const MOST: usize = 5;
const LARGEST: u64 = 25_000_000;
const KINDS: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("mp4", "video/mp4"),
    ("m4v", "video/x-m4v"),
    ("mov", "video/quicktime"),
    ("webm", "video/webm"),
    ("mkv", "video/x-matroska"),
    ("avi", "video/x-msvideo"),
    ("mp3", "audio/mpeg"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("pdf", "application/pdf"),
    ("txt", "text/plain"),
    ("csv", "text/csv"),
    ("zip", "application/zip"),
    (
        "docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    (
        "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
    (
        "pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ),
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Attached {
    pub path: PathBuf,
    pub name: String,
    pub mime: String,
    pub size: u64,
}

pub fn media(mime: &str) -> Option<(&'static str, &'static str)> {
    let mime = if mime == "video/avi" {
        "video/x-msvideo"
    } else {
        mime
    };
    KINDS
        .iter()
        .copied()
        .find(|(_, ty)| *ty == mime && (ty.starts_with("video/") || *ty == "audio/mpeg"))
}

pub fn video_extension(ext: &str) -> bool {
    KINDS
        .iter()
        .any(|(known, mime)| *known == ext && mime.starts_with("video/"))
}

impl Attached {
    pub async fn read(path: PathBuf) -> Result<Self, String> {
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        let kind = path
            .extension()
            .map(|kind| kind.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let Some((_, mime)) = KINDS.iter().find(|(known, _)| *known == kind) else {
            return Err(format!(
                "Chưa gửi được {name}. Hãy dùng ảnh PNG, JPG, WebP, video MP4, M4V, MOV, WebM, MKV, AVI, MP3 hoặc tệp PDF, TXT, CSV, ZIP, DOCX, XLSX, PPTX."
            ));
        };
        match tokio::fs::metadata(&path).await {
            Ok(info) if info.is_file() && info.len() == 0 => {
                Err(format!("{name} không có nội dung."))
            }
            Ok(info) if info.is_file() && info.len() > LARGEST => {
                Err(format!("{name} lớn hơn 25 MB. Hãy chọn tệp nhỏ hơn."))
            }
            Ok(info) if info.is_file() => Ok(Self {
                path,
                name,
                mime: (*mime).into(),
                size: info.len(),
            }),
            _ => Err(format!("Không đọc được {name}.")),
        }
    }
}

pub fn size(bytes: u64) -> String {
    let (value, unit) = if bytes < 1_000 {
        return format!("{bytes} byte");
    } else if bytes < 1_000_000 {
        (bytes as f64 / 1_000., "KB")
    } else {
        (bytes as f64 / 1_000_000., "MB")
    };
    format!("{value:.1} {unit}")
        .replace('.', ",")
        .replace(",0 ", " ")
}

pub enum Destination {
    Downloads(String),
    Chosen(PathBuf),
}

pub fn downloads() -> Option<PathBuf> {
    if let Some(folder) = std::env::var_os("SPACELESS_QA_DATA").filter(|_| cfg!(feature = "qa")) {
        return Some(folder.into());
    }
    unsafe {
        let value = SHGetKnownFolderPath(&FOLDERID_Downloads, KF_FLAG_DEFAULT, None).ok()?;
        let path = PathBuf::from(OsString::from_wide(value.as_wide()));
        CoTaskMemFree(Some(value.0.cast()));
        Some(path)
    }
}

pub fn safe_name(name: &str) -> String {
    let name: String = name
        .chars()
        .take(180)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let name = name.trim().trim_end_matches(['.', ' ']);
    let stem = name.split('.').next().unwrap_or_default().trim_end();
    let stem = stem.to_ascii_uppercase();
    let numbered = ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix)
            .is_some_and(|rest| rest.chars().count() == 1 && "123456789¹²³".contains(rest))
    });
    if name.is_empty() || numbered || matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        "tep-dinh-kem".into()
    } else {
        name.into()
    }
}

async fn unused(folder: &Path, name: &str) -> std::io::Result<(tokio::fs::File, PathBuf)> {
    let name = safe_name(name);
    let path = Path::new(&name);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let end = path
        .extension()
        .map(|end| format!(".{}", end.to_string_lossy()))
        .unwrap_or_default();
    for copy in 0.. {
        let place = folder.join(match copy {
            0 => name.clone(),
            copy => format!("{stem} ({copy}){end}"),
        });
        let file = tokio::fs::File::options()
            .write(true)
            .create_new(true)
            .open(&place)
            .await;
        match file {
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists && copy < 999 => {}
            file => return Ok((file?, place)),
        }
    }
    unreachable!()
}

pub async fn store(place: Destination, bytes: Vec<u8>) -> std::io::Result<PathBuf> {
    let (mut file, path) = match place {
        Destination::Downloads(name) => {
            let folder = downloads().ok_or(std::io::ErrorKind::NotFound)?;
            unused(&folder, &name).await?
        }
        Destination::Chosen(path) => {
            // Preserve any previous file until the entire replacement is on disk.
            return tokio::task::spawn_blocking(move || {
                use std::io::Write;
                let folder = path.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
                let mut pending = tempfile::NamedTempFile::new_in(folder)?;
                pending.write_all(&bytes)?;
                pending.as_file().sync_all()?;
                pending.persist(&path).map_err(|e| e.error)?;
                Ok(path)
            })
            .await?;
        }
    };
    let written = async {
        file.write_all(&bytes).await?;
        file.sync_all().await
    };
    if let Err(error) = written.await {
        drop(file);
        let _ = tokio::fs::remove_file(&path).await;
        return Err(error);
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::block_on;

    #[test]
    fn names_are_safe_for_windows() {
        for (name, safe) in [
            ("báo cáo.pdf", "báo cáo.pdf"),
            ("../a:b?.txt", ".._a_b_.txt"),
            ("con.txt", "tep-dinh-kem"),
            ("LPT1", "tep-dinh-kem"),
            ("COMPANY.txt", "COMPANY.txt"),
            (" . ", "tep-dinh-kem"),
        ] {
            assert_eq!(safe_name(name), safe);
        }
    }

    #[test]
    fn a_repeated_name_gets_a_number() {
        block_on(async {
            let folder =
                std::env::temp_dir().join(format!("spaceless-save-{}", std::process::id()));
            std::fs::create_dir_all(&folder).unwrap();
            for expected in ["a.txt", "a (1).txt", "a (2).txt"] {
                let (_, path) = unused(&folder, "a.txt").await.unwrap();
                assert_eq!(path, folder.join(expected));
            }
            let image = folder.join("a.txt");
            assert!(
                Attached::read(image)
                    .await
                    .unwrap_err()
                    .contains("không có nội dung")
            );
            let script = folder.join("a.exe");
            assert!(Attached::read(script).await.unwrap_err().contains("PNG"));
            std::fs::remove_dir_all(folder).unwrap();
        });
    }

    #[test]
    fn save_as_preserves_a_locked_destination_and_cleans_up() {
        use std::os::windows::fs::OpenOptionsExt;
        block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("Bản ghi.txt");
            std::fs::write(&path, b"original").unwrap();
            let lock = std::fs::OpenOptions::new()
                .read(true)
                .share_mode(1)
                .open(&path)
                .unwrap();
            assert!(
                store(Destination::Chosen(path.clone()), vec![1])
                    .await
                    .is_err()
            );
            drop(lock);
            assert_eq!(std::fs::read(&path).unwrap(), b"original");
            assert_eq!(dir.path().read_dir().unwrap().count(), 1);
            store(Destination::Chosen(path.clone()), vec![2])
                .await
                .unwrap();
            assert_eq!(std::fs::read(path).unwrap(), [2]);
        });
    }

    #[test]
    fn sizes_read_naturally() {
        assert_eq!(size(12), "12 byte");
        assert_eq!(size(2_000), "2 KB");
        assert_eq!(size(1_540_000), "1,5 MB");
    }
}
