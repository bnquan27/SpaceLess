use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use net::{auth::Auth, workspace::Fault};
use std::sync::Arc;

pub(super) const PREPARE: &str = "prepareWebMessage";
pub(super) const REPLACE: &str = "replaceImages";
pub(super) const COMPOSE: &str = "finishWebMessage";

#[derive(Clone)]
pub(in crate::workspace) struct Photo {
    pub preview: Arc<gpui::Image>,
    bytes: Vec<u8>,
    mime: &'static str,
    suffix: &'static str,
}

impl Photo {
    pub(in crate::workspace) fn attachment(bytes: Vec<u8>) -> Option<Self> {
        let mut reader = image::ImageReader::new(std::io::Cursor::new(&bytes))
            .with_guessed_format()
            .ok()?;
        let mut limits = image::Limits::default();
        limits.max_alloc = Some(128 * 1024 * 1024);
        reader.limits(limits);
        let mut picture = reader.decode().ok()?;
        if picture.width().max(picture.height()) > 1280 {
            picture = picture.thumbnail(1280, 1280);
        }
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 88)
            .encode_image(&picture.into_rgb8())
            .ok()?;
        let mut photo = Self::new(bytes)?;
        photo.preview = Arc::new(gpui::Image::from_bytes(gpui::ImageFormat::Jpeg, jpeg));
        Some(photo)
    }

    pub(in crate::workspace) fn new(bytes: Vec<u8>) -> Option<Self> {
        let format = super::super::image_format(&bytes)?;
        let (mime, suffix) = match format {
            gpui::ImageFormat::Jpeg => ("image/jpeg", "jpg"),
            gpui::ImageFormat::Png => ("image/png", "png"),
            gpui::ImageFormat::Webp => ("image/webp", "webp"),
            _ => return None,
        };
        Some(Self {
            preview: Arc::new(gpui::Image::from_bytes(format, bytes.clone())),
            bytes,
            mime,
            suffix,
        })
    }
}

#[derive(Clone)]
pub(in crate::workspace) struct WebImages {
    query: String,
    count: usize,
    seen: HashSet<[u8; 32]>,
}

fn fingerprint(photo: &Photo) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(&photo.bytes).into()
}

impl WebImages {
    pub(super) fn new(query: &str, photos: &[Photo]) -> Self {
        Self {
            query: query.to_owned(),
            count: photos.len(),
            seen: photos.iter().map(fingerprint).collect(),
        }
    }

    fn range(&self, args: &Value, total: usize) -> Result<std::ops::Range<usize>, &'static str> {
        let web = total - self.count..total;
        let Some(index) = args.get("index") else {
            return Ok(web);
        };
        let i = index
            .as_u64()
            .and_then(|i| i.checked_sub(1))
            .map(|i| i as usize)
            .filter(|i| web.contains(i))
            .ok_or("no_web_images")?;
        Ok(i..i + 1)
    }

    fn pick(&mut self, page: &Value, count: usize) -> Result<Vec<Photo>, &'static str> {
        let mut unique = HashSet::new();
        let fresh: Vec<_> = photos(page, net::files::MOST)?
            .into_iter()
            .filter(|p| {
                let hash = fingerprint(p);
                !self.seen.contains(&hash) && unique.insert(hash)
            })
            .take(count)
            .collect();
        if fresh.len() != count {
            return Err("no_images");
        }
        self.seen.extend(unique);
        Ok(fresh)
    }
}

#[derive(Clone)]
pub(in crate::workspace) struct Share {
    pub name: String,
    pub photos: Vec<Photo>,
    pub text: String,
    images: Option<WebImages>,
    target: Target,
    pub(super) reply: Option<Id>,
    client: String,
    uploads: Arc<tokio::sync::Mutex<Vec<Id>>>,
    sources: Vec<String>,
}

pub(super) fn words(text: &str) -> String {
    plain(text)
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn command_words(text: &str) -> String {
    let lower = text.to_lowercase();
    words(&lower.replace("gởi", "gửi"))
}

pub(super) fn confirms(text: &str) -> bool {
    if text.contains('?') {
        return false;
    }
    let normalized = command_words(text);
    let phrase = normalized
        .strip_prefix("duoc roi ")
        .or_else(|| normalized.strip_prefix("u "))
        .unwrap_or(&normalized);
    let phrase = phrase
        .strip_suffix(" em")
        .or_else(|| phrase.strip_suffix(" nhe"))
        .or_else(|| phrase.strip_suffix(" nha"))
        .unwrap_or(phrase);
    matches!(
        phrase,
        "ok" | "okay"
            | "o ke"
            | "xac nhan gui"
            | "xac nhan gui di"
            | "ok gui di"
            | "gui"
            | "gui di"
            | "gui ngay"
            | "gui luon"
            | "gui luon di"
            | "gui cho anh di"
            | "gui cho chi di"
            | "gui cho minh di"
            | "gui cho toi di"
            | "send"
            | "send it"
            | "send now"
    )
}

pub(super) fn redrafts(text: &str) -> bool {
    let normalized = command_words(text);
    let mut words = normalized.split_whitespace().peekable();
    while matches!(words.peek(), Some(&"a" | &"khong" | &"thoi")) {
        words.next();
    }
    if matches!(words.peek(), Some(&"minh" | &"toi" | &"anh" | &"em")) {
        words.next();
    }
    if words.peek() == Some(&"muon") {
        words.next();
    }
    let rest = words.collect::<Vec<_>>().join(" ");
    ["gui noi dung khac", "gui tin khac", "gui tin nhan khac", "doi noi dung",
     "doi sang noi dung khac", "sua noi dung", "soan lai", "viet lai"]
        .iter()
        .any(|phrase| rest == *phrase || rest.strip_prefix(phrase).is_some_and(|s| s.starts_with(' ')))
}

pub(super) fn cancels(text: &str) -> bool {
    let normalized = command_words(text);
    if !text.contains('?') && normalized.split_whitespace().any(|w| w == "khong")
        && normalized.split_whitespace().all(|w| matches!(w, "a" | "khong" | "thoi" | "nhe" | "nha"))
    {
        return true;
    }
    matches!(
        normalized.as_str(),
        "huy"
            | "huy bo"
            | "cancel"
            | "dung gui"
            | "dung gui di"
            | "khong gui"
            | "dung gui nua"
            | "stop"
    )
}

fn negative(speech: &str) -> bool {
    speech.split_whitespace().any(|s| {
        matches!(
            s,
            "khong"
                | "dung"
                | "chua"
                | "huy"
                | "not"
                | "don"
                | "never"
                | "cancel"
                | "stop"
                | "dont"
        )
    })
}

pub(super) fn other_set(text: &str) -> bool {
    let speech = format!(" {} ", words(text));
    !negative(&speech)
        && [
            " anh khac ",
            " hinh khac ",
            " tam khac ",
            " buc khac ",
            " another image ",
            " another photo ",
            " different image ",
            " different photo ",
            " different images ",
            " different photos ",
        ]
        .iter()
        .any(|s| speech.contains(s))
}

pub(super) fn wants_other_images(text: &str) -> bool {
    let speech = format!(" {} ", words(text));
    other_set(text)
        || (!negative(&speech)
            && [
                " doi anh ",
                " doi hinh ",
                " thay anh ",
                " thay hinh ",
                " doi tam ",
                " thay tam ",
                " replace image ",
                " replace photo ",
            ]
            .iter()
            .any(|s| speech.contains(s)))
}

pub(super) fn research_body(args: &Value) -> Result<Option<Value>, &'static str> {
    let mut body = json!({"action":"research"});
    let capture = args["capture"] == true;
    if let Some(url) = args.get("url") {
        if args.get("query").is_some() || !url.is_string() {
            return Err("not_allowed");
        }
        body = json!({"action":"open","research":true,"value":url,"capture":capture});
    } else if capture {
        return Err("not_allowed");
    } else if let Some(query) = args.get("query") {
        body["value"] = query.clone();
    }
    let mut total = usize::from(capture) + usize::from(args["localPhoto"] == true);
    if let Some(query) = args.get("imageQuery") {
        let count = match args.get("count") {
            None => 1,
            Some(v) => v
                .as_u64()
                .filter(|n| (1..=5).contains(n))
                .ok_or("not_allowed")?,
        };
        body["imageQuery"] = query.clone();
        body["count"] = json!(count);
        total += count as usize;
    }
    if total > net::files::MOST {
        return Err("not_allowed");
    }
    if !body["value"].is_string() && !body["imageQuery"].is_string() {
        return if args["localPhoto"] == true {
            Ok(None)
        } else {
            Err("missing_draft")
        };
    }
    Ok(Some(body))
}

pub(super) fn photos(page: &Value, count: usize) -> Result<Vec<Photo>, &'static str> {
    let items = page["photos"]
        .as_array()
        .filter(|p| p.len() == count)
        .ok_or("no_images")?;
    items
        .iter()
        .map(|item| {
            let raw = item["data"]
                .as_str()
                .filter(|s| s.len() <= 1_070_000)
                .ok_or("no_images")?;
            let bytes = STANDARD.decode(raw).map_err(|_| "no_images")?;
            if !bytes.starts_with(&[255, 216, 255]) || !bytes.ends_with(&[255, 217]) {
                return Err("no_images");
            }
            Photo::new(bytes).ok_or("no_images")
        })
        .collect()
}

impl Share {
    pub(super) fn new(target: Target, name: String) -> Self {
        Self {
            target,
            name,
            reply: None,
            client: client_id(),
            uploads: Default::default(),
            images: None,
            photos: vec![],
            text: String::new(),
            sources: vec![],
        }
    }
    fn receive(&mut self, page: &Value, count: usize, summary: bool) -> Result<(), &'static str> {
        self.photos.extend(photos(page, count)?);
        if summary {
            for source in page["sources"].as_array().ok_or("browser_error")? {
                if let Some(url) = source["url"]
                    .as_str()
                    .filter(|s| s.starts_with("https://") && s.len() <= 1024)
                    && !self.sources.iter().any(|s| s == url)
                {
                    self.sources.push(url.to_owned());
                }
            }
            if self.sources.is_empty() {
                return Err("browser_error");
            }
        }
        Ok(())
    }
    fn compose(&mut self, draft: &str) -> Result<(), &'static str> {
        if self.sources.is_empty()
            || markup::blank(draft)
            || draft.contains("://")
            || draft.contains("www.")
        {
            return Err("not_allowed");
        }
        self.text = format!(
            "{}\n\n{}",
            draft.trim(),
            self.sources
                .iter()
                .take(3)
                .cloned()
                .collect::<Vec<_>>()
                .join("\n")
        );
        if self.text.chars().count() > markup::LIMIT {
            return Err("too_long");
        }
        Ok(())
    }
    pub(super) async fn deliver(self, auth: Auth) -> Result<(), Fault> {
        let room = forward::destination(&auth, self.target).await?;
        let mut ids = self.uploads.lock().await;
        for (i, photo) in self.photos.into_iter().enumerate().skip(ids.len()) {
            let name = format!("mochi-{}.{}", i + 1, photo.suffix);
            ids.push(
                auth.upload_bytes(room, &name, photo.mime, photo.bytes)
                    .await?,
            );
        }
        let mut body = json!({"content":self.text,"upload_ids":&*ids});
        drop(ids);
        if let Some(reply) = self.reply {
            body["reply_to"] = json!(reply);
        }
        forward::send(auth, Target::Room(room), body, self.client).await
    }
}

impl Mochi {
    pub(super) fn replace_request(&self) -> Result<Value, &'static str> {
        let args = &self.current.as_ref().ok_or("cancelled")?.args;
        let (images, total) = if let Some(share) = &self.prepared {
            (
                share.images.as_ref().ok_or("no_web_images")?,
                share.photos.len(),
            )
        } else {
            let (_, photos, images) = self.galleries.back().ok_or("no_web_images")?;
            (images, photos.len())
        };
        images.range(args, total)?;
        let query = args["imageQuery"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&images.query);
        let query = if key(query) == key(&images.query) && images.count > net::files::MOST / 2 {
            format!("{query} pictures")
        } else {
            query.to_owned()
        };
        Ok(json!({"action":"research","imageQuery":query,"count":net::files::MOST,"refresh":true}))
    }

    pub(super) fn replaced(&mut self, page: &Value) -> Result<(), &'static str> {
        let args = &self.current.as_ref().ok_or("cancelled")?.args;
        if let Some(share) = &mut self.prepared {
            let images = share.images.as_mut().ok_or("no_web_images")?;
            let range = images.range(args, share.photos.len())?;
            let fresh = images.pick(page, range.len())?;
            share.photos.splice(range, fresh);
            share.client = client_id();
            share.uploads = Default::default();
            return self.show_review("draft_updated");
        }
        let (_, photos, images) = self.galleries.back_mut().ok_or("no_web_images")?;
        let range = images.range(args, photos.len())?;
        let fresh = images.pick(page, range.len())?;
        photos.splice(range, fresh.into_iter().map(|p| p.preview));
        self.mini = false;
        self.settings = false;
        self.finish("images_shown");
        Ok(())
    }

    pub(super) fn start_share(
        &mut self,
        auth: Auth,
        data: &Snapshot,
        target: Target,
        name: String,
    ) -> Result<(), &'static str> {
        if !allowed(data, target) {
            return Err("not_allowed");
        }
        let args = &self.current.as_ref().unwrap().args;
        let body = research_body(args)?;
        let local = args["localPhoto"] == true;
        let mut share = Share::new(target, name);
        if let Some(caption) = args["caption"].as_str() {
            if caption.chars().count() > markup::LIMIT {
                return Err("too_long");
            }
            share.text = caption.to_owned();
        }
        if local {
            share
                .photos
                .push(self.attached.take().ok_or("missing_photo")?);
        }
        self.utterance.clear();
        self.prepared = Some(share);
        self.web_guard = true;
        self.cancel_queue();
        if let Some(body) = body {
            if body["action"] == "open" {
                self.ask_browser(format!("Mở {} để chuẩn bị tin nhắn?", body["value"]));
            } else {
                self.fetch_web(auth, body);
                self.status = "Đang tìm trên DuckDuckGo…".into();
            }
            Ok(())
        } else {
            self.review_share()
        }
    }

    pub(super) fn collected(&mut self, page: &Value) -> Result<(), &'static str> {
        let args = &self.current.as_ref().ok_or("cancelled")?.args;
        let summary = args.get("query").is_some()
            || (args.get("url").is_some() && args["capture"] != true)
            || args["summarize"] == true;
        let count = usize::from(args["capture"] == true)
            + if args.get("imageQuery").is_some() {
                args["count"].as_u64().unwrap_or(1) as usize
            } else {
                0
            };
        let item = self.prepared.as_mut().ok_or("cancelled")?;
        item.receive(page, count, summary)?;
        if let Some(query) = args["imageQuery"].as_str() {
            let n = args["count"].as_u64().unwrap_or(1) as usize;
            item.images = Some(WebImages::new(query, &item.photos[item.photos.len() - n..]));
        }
        if !summary {
            return self.review_share();
        }
        let r = self.current.take().unwrap();
        self.live().command(Command::Result {
            id: r.id,
            name: r.name,
            status: "ok",
            message: Some(page["sources"].to_string()),
        });
        self.step = Step::Composing;
        self.deadline = Instant::now() + Duration::from_secs(45);
        self.status = "Đang tổng hợp thông tin…".into();
        Ok(())
    }

    pub(super) fn compose_share(&mut self) -> Result<(), &'static str> {
        if !matches!(self.step, Step::Composing) {
            return Err("not_allowed");
        }
        let args = &self.current.as_ref().unwrap().args;
        let text = draft(args)?;
        self.prepared.as_mut().ok_or("cancelled")?.compose(text)?;
        self.review_share()
    }

    fn review_share(&mut self) -> Result<(), &'static str> {
        let share = self.prepared.as_ref().ok_or("cancelled")?;
        if share.photos.is_empty() && markup::blank(&share.text) {
            return Err("missing_draft");
        }
        self.show_review("review_required")
    }

    pub(super) fn show_review(&mut self, status: &'static str) -> Result<(), &'static str> {
        self.utterance.clear();
        self.review_speech = false;
        self.step = Step::Review;
        self.tag += 1;
        if let Some(request) = self.current.take() {
            self.reply_status(request, status);
        }
        self.cancel_queue();
        let share = self.prepared.as_ref().ok_or("cancelled")?;
        self.mini = false;
        self.settings = false;
        self.status = if status == "failed" {
            "Chưa rõ tin đã gửi chưa. Kiểm tra trò chuyện trước khi thử lại."
        } else if !matches!(status, "review_required" | "draft_updated") {
            "Chưa đổi được ảnh. Bản nháp vẫn giữ nguyên."
        } else if share.images.is_some() {
            "Bạn có thể nói “Đổi ảnh khác”, “Gửi đi” hoặc “Hủy”."
        } else {
            "Kiểm tra tin nhắn rồi nói “Gửi đi” hoặc chọn Hủy."
        }
        .into();
        self.browser_prompt = None;
        self.choices.clear();
        self.deadline = Instant::now() + Duration::from_secs(120);
        Ok(())
    }

    pub(super) fn send_share(&mut self, auth: Auth, data: &Snapshot) -> Result<(), &'static str> {
        if !matches!(self.step, Step::Review) || Instant::now() >= self.deadline {
            return Err("cancelled");
        }
        let share = self.prepared.as_ref().ok_or("cancelled")?;
        if !allowed(data, share.target) {
            return Err("not_allowed");
        }
        self.browser_prompt = None;
        self.dispatch(share.clone().deliver(auth));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vietnamese_review_commands_keep_negations_and_ambiguous_words_safe() {
        for phrase in [
            "Gửi đi",
            "OK",
            "Xác nhận gửi",
            "Gởi đi",
            "Gửi luôn đi",
            "Ừ, gửi cho anh đi",
            "Được rồi, gửi đi em",
            "Send it",
        ] {
            assert!(confirms(phrase), "{phrase}");
        }
        for phrase in [
            "OK, đừng gửi",
            "Gọi đi",
            "Gọi cho anh đi",
            "Đừng gửi",
            "Chưa gửi",
            "Không gửi đi",
            "Gửi đi?",
            "Gửi cho Bình",
            "Đừng gởi đi",
            "Chưa gửi đâu em",
            "Gửi đi rồi hả",
            "Gửi đi, à thôi",
        ] {
            assert!(!confirms(phrase), "{phrase}");
        }
        assert!(cancels("Đừng gởi đi"));
        assert!(cancels("Không."));
        assert!(cancels("À không. À không, à không."));
        assert!(!cancels("Có sửa được không?"));
        assert!(!cancels("Không cần sửa"));
        assert!(redrafts("Không, mình muốn gửi nội dung khác"));
        assert!(!redrafts("Đổi ảnh khác"));
        assert!(!redrafts("Đừng đổi nội dung"));
        assert!(other_set("Kiếm cho anh tấm khác"));
        assert!(other_set("Đổi cho tôi sang hình khác"));
        assert!(!other_set("Đổi ảnh thứ hai"));
        assert!(wants_other_images("Thay hình thứ hai"));
        assert!(!wants_other_images("Đừng đổi hình khác"));
    }

    #[test]
    fn replace_whole_web_set_skips_old_images_and_protects_attachments() {
        let photo = |n| Photo::new(vec![255, 216, 255, n, 255, 217]).unwrap();
        let item = |n: u8| json!({"data":STANDARD.encode(photo(n).bytes)});
        let mut set = WebImages::new("Alexander Đại đế", &[photo(1), photo(2), photo(3)]);
        assert_eq!(set.range(&json!({}), 5).unwrap(), 2..5);
        for index in [0, 1, 2, 6] {
            assert!(set.range(&json!({"index":index}), 5).is_err());
        }
        assert!(wants_other_images("Đổi sang ảnh khác"));
        let repeated = json!({"photos":[item(1),item(2),item(3),item(4),item(4)]});
        assert!(set.pick(&repeated, 3).is_err());
        let page = json!({"photos":[item(2),item(4),item(1),item(5),item(6)]});
        let next = set.pick(&page, 3).unwrap();
        assert_eq!(
            next.iter().map(|p| p.bytes[3]).collect::<Vec<_>>(),
            [4, 5, 6]
        );
        assert!(set.pick(&page, 1).is_err());
    }

    #[test]
    fn attachment_uses_a_bounded_jpeg_and_keeps_the_original_for_sending() {
        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbaImage::new(1440, 720)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let photo = Photo::attachment(png.get_ref().clone()).unwrap();
        assert_eq!(photo.bytes, png.into_inner());
        assert_eq!(photo.mime, "image/png");
        assert_eq!(
            image::guess_format(&photo.preview.bytes).unwrap(),
            image::ImageFormat::Jpeg
        );
        assert_eq!(
            image::load_from_memory(&photo.preview.bytes)
                .unwrap()
                .width(),
            1280
        );
        assert!(Photo::attachment(vec![255, 216, 255]).is_none());
    }

    #[test]
    fn only_allowlisted_research_arguments_reach_the_browser() {
        let args = json!({"recipient":"Alice","query":"birds","imageQuery":"finch","step":{"action":"click"}});
        let body = research_body(&args).unwrap().unwrap();
        assert_eq!(
            body,
            json!({"action":"research","value":"birds","imageQuery":"finch","count":1})
        );
        assert!(research_body(&json!({"imageQuery":"cat","count":6})).is_err());
        assert!(research_body(&json!({"capture":true})).is_err());
        assert!(research_body(&json!({"url":"https://example.org","query":"cat"})).is_err());
        assert!(
            research_body(&json!({"localPhoto":true}))
                .unwrap()
                .is_none()
        );
        assert!(research_body(&json!({"recipient":"Alice"})).is_err());
    }
    #[test]
    fn no_partial_send_or_unverified_links() {
        let mut item = Share::new(Target::Friend(Id(2)), "Alice".into());
        assert!(
            item.receive(&json!({"photos":[],"sources":[]}), 1, false)
                .is_err()
        );
        assert!(
            item.receive(&json!({"photos":[{"data":"ZmFrZQ=="}]}), 1, false)
                .is_err()
        );
        let pages = json!({"photos":[],"sources":[{"url":"https://example.org/","text":"Source"}]});
        assert!(item.receive(&pages, 0, true).is_ok());
        assert!(item.compose("visit https://other.org").is_err());
        item.compose("Summary").unwrap();
        assert!(item.text.contains("https://example.org/"));
        assert_eq!(item.target, Target::Friend(Id(2)));
    }
}
