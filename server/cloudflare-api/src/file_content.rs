use std::io::Cursor;
fn mp4(mut data: &[u8]) -> bool {
    let (mut brand, mut movie, mut payload) = (false, false, false);
    while !data.is_empty() {
        if data.len() < 8 {
            return false;
        }
        let size = u32::from_be_bytes(data[..4].try_into().unwrap());
        let (size, header) = match size {
            0 => (data.len(), 8),
            1 if data.len() >= 16 => {
                let Ok(n) = usize::try_from(u64::from_be_bytes(data[8..16].try_into().unwrap()))
                else {
                    return false;
                };
                (n, 16)
            }
            n => (n as usize, 8),
        };
        if size < header || size > data.len() {
            return false;
        }
        let body = &data[header..size];
        match &data[4..8] {
            b"ftyp" => {
                brand = body.len() >= 8
                    && body.chunks_exact(4).any(|b| {
                        matches!(b, b"isom" | b"mp41" | b"mp42" | b"avc1" | b"M4V " | b"dash")
                            || b.starts_with(b"iso")
                    })
            }
            b"moov" => {
                movie =
                    body.windows(4).any(|s| s == b"mvhd") && body.windows(4).any(|s| s == b"trak")
            }
            b"mdat" => payload = !body.is_empty(),
            _ => {}
        }
        data = &data[size..];
    }
    brand && movie && payload
}

fn mp3(mut data: &[u8]) -> bool {
    if data.starts_with(b"ID3") {
        if data.len() < 10 || data[6..10].iter().any(|b| *b > 127) {
            return false;
        }
        let n = data[6..10]
            .iter()
            .fold(0usize, |n, b| n * 128 + *b as usize);
        let Some(rest) = data.get(10 + n..) else {
            return false;
        };
        data = rest;
    }
    for _ in 0..2 {
        if data.len() < 4 || data[0] != 255 || data[1] & 0xe6 != 0xe2 {
            return false;
        }
        let version = (data[1] >> 3) & 3;
        let rate = (data[2] >> 2) & 3;
        let code = (data[2] >> 4) as usize;
        if version == 1 || rate == 3 || code == 0 || code == 15 {
            return false;
        }
        let hz = [44100, 48000, 32000][rate as usize] >> [2, 0, 1, 0][version as usize];
        let kbps = if version == 3 {
            [
                0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
            ][code]
        } else {
            [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160][code]
        };
        let len: usize =
            kbps * (if version == 3 { 144000 } else { 72000 }) / hz + ((data[2] >> 1) & 1) as usize;
        let Some(rest) = data.get(len..) else {
            return false;
        };
        data = rest;
    }
    true
}

#[test]
fn media_checks() {
    assert!(!mp4(b"xxxxftypisom"));
    assert!(!mp3(b"ID3"));
    let mut frame = vec![0; 417];
    frame[..4].copy_from_slice(&[255, 251, 144, 0]);
    assert!(mp3(&frame.repeat(2)));
    assert!(!mp3(&frame));
}

pub fn validate_bytes(bytes: &[u8], mime: &str, max_alloc: u64) -> Result<(), ()> {
    let invalid = || ();
    if mime == "video/mp4" {
        return mp4(bytes).then_some(()).ok_or(());
    }
    if mime == "audio/mpeg" {
        return mp3(bytes).then_some(()).ok_or(());
    }
    if mime.starts_with("image/") {
        let format = match mime {
            "image/png" => image::ImageFormat::Png,
            "image/jpeg" => image::ImageFormat::Jpeg,
            "image/webp" => image::ImageFormat::WebP,
            _ => return Err(invalid()),
        };
        if image::guess_format(bytes).map_err(|_| invalid())? != format {
            return Err(invalid());
        }
        let mut reader = image::ImageReader::with_format(Cursor::new(bytes), format);
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(16_384);
        limits.max_image_height = Some(16_384);
        limits.max_alloc = Some(max_alloc);
        reader.limits(limits);
        reader.decode().map_err(|_| invalid())?;
    } else if mime == "application/pdf" {
        if !bytes.starts_with(b"%PDF-")
            || !bytes[bytes.len().saturating_sub(1024)..]
                .windows(5)
                .any(|w| w == b"%%EOF")
        {
            return Err(invalid());
        }
    } else if mime.starts_with("text/") {
        if std::str::from_utf8(bytes).is_err() || bytes.contains(&0) {
            return Err(invalid());
        }
    } else {
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| invalid())?;
        if zip.len() > 10_000 {
            return Err(invalid());
        }
        let required = match mime {
            "application/zip" => None,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => {
                Some("word/document.xml")
            }
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => {
                Some("xl/workbook.xml")
            }
            "application/vnd.openxmlformats-officedocument.presentationml.presentation" => {
                Some("ppt/presentation.xml")
            }
            _ => return Err(invalid()),
        };
        if let Some(name) = required {
            zip.by_name("[Content_Types].xml").map_err(|_| invalid())?;
            zip.by_name(name).map_err(|_| invalid())?;
        }
    }
    Ok(())
}
