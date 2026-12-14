pub fn supported(mime: &str) -> bool {
    matches!(
        mime,
        "video/mp4"
            | "video/x-m4v"
            | "video/quicktime"
            | "video/webm"
            | "video/x-matroska"
            | "video/x-msvideo"
            | "video/avi"
    )
}

pub fn validate(data: &[u8], mime: &str) -> bool {
    match mime {
        "video/mp4" | "video/x-m4v" => movie(data, false),
        "video/quicktime" => movie(data, true),
        "video/webm" => matroska(data, b"webm").is_some(),
        "video/x-matroska" => matroska(data, b"matroska").is_some(),
        "video/x-msvideo" | "video/avi" => avi(data).is_some(),
        _ => false,
    }
}

fn movie(mut data: &[u8], quicktime: bool) -> bool {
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
                    && body.chunks_exact(4).enumerate().any(|(i, b)| {
                        i != 1
                            && if quicktime {
                                b == b"qt  "
                            } else {
                                matches!(
                                    b,
                                    b"isom" | b"mp41" | b"mp42" | b"avc1" | b"M4V " | b"dash"
                                ) || b.starts_with(b"iso")
                            }
                    });
            }
            b"moov" => {
                movie = [b"mvhd", b"trak", b"vide"]
                    .iter()
                    .all(|tag| body.windows(4).any(|s| s == *tag));
            }
            b"mdat" => payload |= !body.is_empty(),
            _ => {}
        }
        data = &data[size..];
    }
    brand && movie && payload
}

fn vint(input: &mut &[u8], id: bool) -> Option<u64> {
    let first = *input.first()?;
    let n = first.leading_zeros() as usize + 1;
    if n > (if id { 4 } else { 8 }) {
        return None;
    }
    let (bytes, rest) = input.split_at_checked(n)?;
    *input = rest;
    let value = bytes.iter().fold(0u64, |v, b| v << 8 | u64::from(*b));
    if id {
        return Some(value);
    }
    let mask = (1u64 << (7 * n)) - 1;
    let size = value & mask;
    Some(if size == mask { u64::MAX } else { size })
}

fn element<'a>(input: &mut &'a [u8]) -> Option<(u64, &'a [u8])> {
    let id = vint(input, true)?;
    let n = vint(input, false)?;
    let size = if n == u64::MAX && matches!(id, 0x18538067 | 0x1f43b675) {
        input.len()
    } else {
        usize::try_from(n).ok()?
    };
    let (body, rest) = input.split_at_checked(size)?;
    *input = rest;
    Some((id, body))
}

fn find(mut input: &[u8], wanted: u64) -> Option<&[u8]> {
    while !input.is_empty() {
        let (id, body) = element(&mut input)?;
        if id == wanted {
            return Some(body);
        }
    }
    None
}

fn matroska(mut input: &[u8], kind: &[u8]) -> Option<()> {
    let (id, header) = element(&mut input)?;
    if id != 0x1a45dfa3 || find(header, 0x4282)? != kind {
        return None;
    }
    let mut segment = find(input, 0x18538067)?;
    let mut video = false;
    let mut payload = false;
    while !segment.is_empty() {
        let (id, mut body) = element(&mut segment)?;
        match id {
            0x1654ae6b => {
                while !body.is_empty() {
                    let (entry, track) = element(&mut body)?;
                    if entry == 0xae
                        && find(track, 0x83) == Some(&[1][..])
                        && find(track, 0x86).is_some_and(|v| v.starts_with(b"V_"))
                    {
                        video = true;
                    }
                }
            }
            0x1f43b675 => {
                while !body.is_empty() {
                    let (tag, block) = element(&mut body)?;
                    if (tag == 0xa3 && block.len() > 4)
                        || (tag == 0xa0 && find(block, 0xa1)?.len() > 4)
                    {
                        payload = true;
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    (video && payload).then_some(())
}

fn chunk<'a>(input: &mut &'a [u8]) -> Option<(&'a [u8], &'a [u8])> {
    let size = u32::from_le_bytes(input.get(4..8)?.try_into().ok()?) as usize;
    let (head, rest) = input.split_at_checked(8)?;
    let (body, tail) = rest.split_at_checked(size)?;
    *input = tail.get(size % 2..)?;
    Some((&head[..4], body))
}

fn avi(mut data: &[u8]) -> Option<()> {
    let (tag, riff) = chunk(&mut data)?;
    if tag != b"RIFF" || !data.is_empty() {
        return None;
    }
    let mut lists = riff.strip_prefix(b"AVI ")?;
    let (mut header, mut video, mut payload) = (false, false, false);
    while !lists.is_empty() {
        let (tag, list) = chunk(&mut lists)?;
        if tag != b"LIST" {
            continue;
        }
        if let Some(mut fields) = list.strip_prefix(b"hdrl") {
            while !fields.is_empty() {
                let (id, field) = chunk(&mut fields)?;
                header |= id == b"avih" && field.len() >= 56;
                video |= id == b"LIST"
                    && field.starts_with(b"strlstrh")
                    && field.get(12..16) == Some(b"vids");
            }
        }
        if let Some(mut frames) = list.strip_prefix(b"movi") {
            while !frames.is_empty() {
                let (id, frame) = chunk(&mut frames)?;
                if matches!(&id[2..], b"dc" | b"db") && !frame.is_empty() {
                    payload = true;
                    break;
                }
            }
        }
    }
    (header && video && payload).then_some(())
}

#[test]
fn malformed_video_is_rejected() {
    for mime in [
        "video/mp4",
        "video/quicktime",
        "video/webm",
        "video/x-matroska",
        "video/x-msvideo",
        "video/x-m4v",
    ] {
        assert!(supported(mime));
        for data in [
            b"xxxxftypisom".as_slice(),
            b"RIFF\xff\xff\xff\xffAVI ",
            b"\x1a\x45\xdf\xa3\xffwebm",
            b"<html>",
        ] {
            assert!(!validate(data, mime));
        }
    }
    assert!(!supported("video/unknown"));
}

#[test]
fn real_containers_match_their_declared_types() {
    let samples: &[(&str, &[u8])] = &[
        ("video/mp4", include_bytes!("../fixtures/video/test.mp4")),
        ("video/x-m4v", include_bytes!("../fixtures/video/test.m4v")),
        (
            "video/quicktime",
            include_bytes!("../fixtures/video/test.mov"),
        ),
        ("video/webm", include_bytes!("../fixtures/video/test.webm")),
        (
            "video/x-matroska",
            include_bytes!("../fixtures/video/test.mkv"),
        ),
        (
            "video/x-msvideo",
            include_bytes!("../fixtures/video/test.avi"),
        ),
    ];
    for &(mime, data) in samples {
        assert!(supported(mime));
        assert!(validate(data, mime), "{mime}");
        assert!(!validate(&data[..data.len() / 2], mime));
        for &(other, _) in samples {
            let mp4 = |kind: &str| matches!(kind, "video/mp4" | "video/x-m4v");
            assert_eq!(
                validate(data, other),
                mime == other || (mp4(mime) && mp4(other)),
                "{mime} as {other}"
            );
        }
    }
}
