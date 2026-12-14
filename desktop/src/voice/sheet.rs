use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use gpui::ImageFormat;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::talk::{NAME, Say, fits, units};

const ELEMENTS: usize = 800;
const SIZE: usize = 650_000;
const REACH: f64 = 1_000_000.;
const SAFE: f64 = 9_007_199_254_740_991.;
const STROKES: usize = 240;
const POINTS: usize = 400;
const MEGABYTE: usize = 1024 * 1024;
const PICTURES: usize = 32;
const LINGER: Duration = Duration::from_secs(4);
const PAUSE: Duration = Duration::from_millis(40);

pub const FULL: &str = "Bảng đã đầy nên chưa thêm được. Hãy xóa bớt rồi thử lại.";
pub const BAD_PICTURE: &str =
    "Dùng ảnh PNG, JPEG hoặc WebP tối đa 1 MB mỗi ảnh, 8 MB và 32 ảnh mỗi bảng.";

pub type Raw = Map<String, Value>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Rectangle,
    Diamond,
    Ellipse,
    Arrow,
    Line,
    Pen,
    Text,
    Frame,
    Picture,
}

impl Kind {
    pub fn named(name: &str) -> Option<Self> {
        Some(match name {
            "rectangle" => Self::Rectangle,
            "diamond" => Self::Diamond,
            "ellipse" => Self::Ellipse,
            "arrow" => Self::Arrow,
            "line" => Self::Line,
            "freedraw" => Self::Pen,
            "text" => Self::Text,
            "frame" => Self::Frame,
            "image" => Self::Picture,
            _ => return None,
        })
    }

    pub fn word(self) -> &'static str {
        match self {
            Self::Rectangle => "rectangle",
            Self::Diamond => "diamond",
            Self::Ellipse => "ellipse",
            Self::Arrow => "arrow",
            Self::Line => "line",
            Self::Pen => "freedraw",
            Self::Text => "text",
            Self::Frame => "frame",
            Self::Picture => "image",
        }
    }

    pub fn dotted(self) -> bool {
        matches!(self, Self::Arrow | Self::Line | Self::Pen)
    }
}

pub fn number(value: f64) -> Value {
    match value.fract() == 0. && value.abs() <= SAFE {
        true => json!(value as i64),
        false => json!(value),
    }
}

fn whole(value: &Value) -> Option<i64> {
    value
        .as_f64()
        .filter(|n| n.fract() == 0. && n.abs() <= SAFE)
        .map(|n| n as i64)
}

fn near(value: &Value) -> Option<f64> {
    value.as_f64().filter(|n| n.is_finite() && n.abs() <= REACH)
}

fn picture_id(id: &str) -> bool {
    let plain = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'-';
    (1..=128).contains(&id.len()) && id.bytes().all(plain)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Element {
    pub raw: Raw,
    pub id: String,
    pub kind: Kind,
    pub gone: bool,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub points: Vec<[f64; 2]>,
    version: i64,
    tie_breaker: i64,
    size: usize,
}

impl Element {
    pub fn read(value: Value) -> Option<Self> {
        let Value::Object(raw) = value else {
            return None;
        };
        let get = |key: &str| raw.get(key).unwrap_or(&Value::Null);
        let id = get("id").as_str().filter(|id| fits(id, 80))?.to_owned();
        let kind = Kind::named(get("type").as_str()?)?;
        let gone = get("isDeleted").as_bool()?;
        let [x, y, width, height] = ["x", "y", "width", "height"].map(|key| near(get(key)));
        let (version, tie_breaker) = (whole(get("version"))?, whole(get("versionNonce"))?);
        if kind == Kind::Picture && !get("fileId").as_str().is_some_and(picture_id) {
            return None;
        }
        let points = match kind.dotted() {
            true => get("points")
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|point| Some([near(point.get(0)?)?, near(point.get(1)?)?]))
                .collect(),
            false => Vec::new(),
        };
        let size = units(&serde_json::to_string(&raw).ok()?);
        Some(Self {
            id,
            kind,
            gone,
            x: x?,
            y: y?,
            width: width?,
            height: height?,
            points,
            version,
            tie_breaker,
            size,
            raw,
        })
    }

    pub fn word(&self, key: &str) -> Option<&str> {
        self.raw.get(key)?.as_str()
    }

    pub fn amount(&self, key: &str) -> Option<f64> {
        self.raw.get(key)?.as_f64()
    }

    pub fn bounds(&self) -> [f64; 4] {
        if self.points.is_empty() {
            let (right, bottom) = (self.x + self.width, self.y + self.height);
            return [
                self.x.min(right),
                self.y.min(bottom),
                self.x.max(right),
                self.y.max(bottom),
            ];
        }
        let start = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
        let around = self.points.iter().fold(start, |[a, b, c, d], [x, y]| {
            [a.min(*x), b.min(*y), c.max(*x), d.max(*y)]
        });
        let [a, b, c, d] = around;
        [self.x + a, self.y + b, self.x + c, self.y + d]
    }

    fn newer(&self, other: &Self) -> bool {
        self.version > other.version
            || (self.version == other.version && self.tie_breaker < other.tie_breaker)
    }
}

#[derive(Debug)]
pub struct Picture {
    pub id: String,
    pub image: Arc<gpui::Image>,
    pub raw: Value,
}

impl PartialEq for Picture {
    fn eq(&self, other: &Self) -> bool {
        self.raw == other.raw
    }
}

fn recognise(bytes: &[u8]) -> Option<ImageFormat> {
    match bytes {
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', ..] => Some(ImageFormat::Png),
        [0xff, 0xd8, 0xff, ..] => Some(ImageFormat::Jpeg),
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => Some(ImageFormat::Webp),
        _ => None,
    }
}

impl Picture {
    pub fn read(raw: Value) -> Option<Self> {
        let id = raw["id"].as_str().filter(|id| picture_id(id))?.to_owned();
        raw["created"].as_f64()?;
        let mime = raw["mimeType"].as_str()?;
        let payload = raw["dataURL"]
            .as_str()?
            .strip_prefix(&format!("data:{mime};base64,"))?;
        if payload.len() > MEGABYTE.div_ceil(3) * 4 {
            return None;
        }
        let bytes = STANDARD.decode(payload).ok()?;
        let format = recognise(&bytes).filter(|format| format.mime_type() == mime)?;
        (bytes.len() <= MEGABYTE).then(|| Self {
            id,
            image: Arc::new(gpui::Image::from_bytes(format, bytes)),
            raw,
        })
    }

    pub fn new(bytes: Vec<u8>) -> Option<Self> {
        let format = recognise(&bytes).filter(|_| bytes.len() <= MEGABYTE)?;
        let id: String = Sha256::digest(&bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let mime = format.mime_type();
        let raw = json!({
            "id": id,
            "mimeType": mime,
            "dataURL": format!("data:{mime};base64,{}", STANDARD.encode(&bytes)),
            "created": chrono::Utc::now().timestamp_millis(),
        });
        Some(Self {
            id,
            image: Arc::new(gpui::Image::from_bytes(format, bytes)),
            raw,
        })
    }
}

fn stroke(value: &Value) -> bool {
    let within = |key: &str, low: f64, high: f64| {
        let number = value[key].as_f64();
        number.is_some_and(|n| (low..=high).contains(&n))
    };
    let color = value["color"].as_str().unwrap_or_default();
    let dot = |at: &Value| whole(at).is_some_and(|n| (0..=10_000).contains(&n));
    value["id"].as_str().is_some_and(|id| fits(id, 80))
        && within("clock", 0., SAFE - 2.)
        && whole(&value["clock"]).is_some()
        && color.len() == 7
        && color.starts_with('#')
        && color[1..].bytes().all(|c| c.is_ascii_hexdigit())
        && within("width", 1., 24.)
        && within("opacity", 0.1, 1.)
        && value["points"].as_array().is_some_and(|points| {
            (1..=POINTS).contains(&points.len())
                && points.iter().all(|point| {
                    point
                        .as_array()
                        .is_some_and(|pair| pair.len() == 2 && pair.iter().all(dot))
                })
        })
}

#[derive(Clone, Debug, PartialEq)]
pub struct Pointer {
    pub seq: u64,
    pub point: Option<[f64; 2]>,
}

impl Pointer {
    pub fn read(value: &Value) -> Option<Self> {
        let seq = whole(&value["seq"]).filter(|n| (0..=SAFE as i64 - 2).contains(n))?;
        let point = match value.get("point")? {
            Value::Null => None,
            Value::Array(pair) if value["scene"] == true && pair.len() == 2 => {
                Some([near(&pair[0])?, near(&pair[1])?])
            }
            _ => return None,
        };
        Some(Self {
            seq: seq as u64,
            point,
        })
    }
}

pub struct Cursor {
    pub name: String,
    pub point: [f64; 2],
    until: Instant,
}

#[derive(Debug, Default, PartialEq)]
pub struct News {
    pub scene: Vec<Element>,
    pub strokes: Vec<Value>,
    pub starter: Option<String>,
    pub picture: Option<Picture>,
}

impl News {
    pub fn read(value: &mut Value) -> Self {
        let scene = value["scene"].as_array_mut().map(std::mem::take);
        let strokes = value["strokes"].as_array_mut().map(std::mem::take);
        let starter = value["boardStarter"].as_str();
        Self {
            scene: scene
                .filter(|scene| scene.len() <= ELEMENTS)
                .into_iter()
                .flatten()
                .filter_map(Element::read)
                .collect(),
            strokes: strokes
                .filter(|strokes| strokes.len() <= STROKES)
                .into_iter()
                .flatten()
                .filter(stroke)
                .collect(),
            starter: starter.filter(|name| fits(name, NAME)).map(str::to_owned),
            picture: value
                .get_mut("image")
                .map(Value::take)
                .and_then(Picture::read),
        }
    }
}

#[derive(Default)]
pub struct Sheet {
    elements: Vec<Arc<Element>>,
    places: HashMap<String, usize>,
    size: usize,
    pub pictures: HashMap<String, Arc<Picture>>,
    strokes: Vec<Value>,
    pub cursors: HashMap<String, Cursor>,
    heard: HashMap<String, u64>,
    pub starter: Option<String>,
    pub invitation: Option<String>,
    changed: HashSet<String>,
    added: Vec<String>,
    seq: u64,
    moved: Option<Instant>,
}

impl Sheet {
    pub fn get(&self, id: &str) -> Option<&Arc<Element>> {
        self.places.get(id).map(|at| &self.elements[*at])
    }

    pub fn shown(&self) -> Vec<Arc<Element>> {
        let there = |element: &&Arc<Element>| {
            let picture = element.word("fileId");
            !element.gone
                && (element.kind != Kind::Picture
                    || picture.is_some_and(|id| self.pictures.contains_key(id)))
        };
        let mut shown: Vec<_> = self.elements.iter().filter(there).cloned().collect();
        shown.sort_by(|a, b| a.word("index").cmp(&b.word("index")));
        shown
    }

    pub fn empty(&self) -> bool {
        self.starter.is_none() && self.elements.is_empty() && self.strokes.is_empty()
    }

    fn merge(&mut self, incoming: impl IntoIterator<Item = Element>) -> Option<Vec<String>> {
        let mut changes: HashMap<String, Element> = HashMap::new();
        for element in incoming {
            let known = changes
                .get(&element.id)
                .or(self.get(&element.id).map(Arc::as_ref));
            if known.is_none_or(|known| element.newer(known)) {
                changes.insert(element.id.clone(), element);
            }
        }
        let (mut size, mut count) = (self.size, self.elements.len());
        for change in changes.values() {
            size += change.size;
            match self.get(&change.id) {
                Some(old) => size -= old.size,
                None => count += 1,
            }
        }
        if count > ELEMENTS || size + count + 1 > SIZE {
            return None;
        }
        self.size = size;
        let ids = changes.keys().cloned().collect();
        for (id, element) in changes {
            match self.places.get(&id) {
                Some(at) => self.elements[*at] = Arc::new(element),
                None => {
                    self.places.insert(id, self.elements.len());
                    self.elements.push(Arc::new(element))
                }
            }
        }
        Some(ids)
    }

    pub fn put(&mut self, raws: Vec<Raw>) -> Result<(), &'static str> {
        let stamped = raws.into_iter().filter_map(|mut raw| {
            let old = raw.get("id").and_then(Value::as_str);
            let version = old.and_then(|id| self.get(id)).map_or(0, |e| e.version);
            raw.insert("version".into(), json!(version + 1));
            raw.insert("versionNonce".into(), json!(rand::random::<u32>() >> 1));
            let now = chrono::Utc::now().timestamp_millis();
            raw.insert("updated".into(), json!(now));
            Element::read(Value::Object(raw))
        });
        let stamped: Vec<_> = stamped.collect();
        let changed = self.merge(stamped).ok_or(FULL)?;
        self.changed.extend(changed);
        Ok(())
    }

    pub fn next_index(&self) -> String {
        let used = self.elements.iter().filter_map(|e| e.word("index"));
        after(used.max())
    }

    fn room_for(&self, picture: &Picture) -> bool {
        let used: usize = self.pictures.values().map(|p| p.image.bytes.len()).sum();
        self.pictures.len() < PICTURES && used + picture.image.bytes.len() <= 8 * MEGABYTE
    }

    pub fn keep_picture(&mut self, picture: Picture) -> Result<(), &'static str> {
        if self.pictures.contains_key(&picture.id) {
            return Ok(());
        }
        if !self.room_for(&picture) {
            return Err(BAD_PICTURE);
        }
        self.added.push(picture.id.clone());
        self.pictures.insert(picture.id.clone(), Arc::new(picture));
        Ok(())
    }

    pub fn start(&mut self, name: String) -> Option<Say> {
        self.invitation = None;
        if self.starter.is_some() {
            return None;
        }
        self.starter = Some(name);
        Some(Say::Event(json!({"kind": "board"}).to_string()))
    }

    pub fn started(&mut self, name: String, invite: bool) {
        if self.starter.is_none() {
            self.invitation = invite.then(|| name.clone());
            self.starter = Some(name)
        }
    }

    #[cfg(feature = "qa")]
    pub fn conflict_fixture(&mut self, key: &str) -> Option<Say> {
        // Inject deterministic concurrent revisions, including stale edits the normal editor
        // would never originate after observing a newer version.
        let (version, nonce, color) = match key {
            "j" => (2, 50, "#2563eb"),
            "k" => (1, 1, "#f59e0b"),
            "u" => (2, 30, "#16a34a"),
            _ => return None,
        };
        let mut snapshot = json!({"scene":[{
            "id":"qa-conflict", "type":"rectangle", "x":140, "y":120,
            "width":220, "height":120, "strokeColor":color, "backgroundColor":color,
            "fillStyle":"solid", "version":version, "versionNonce":nonce,"isDeleted":false
        }]});
        let text = snapshot.to_string();
        self.hear(News::read(&mut snapshot));
        Some(Say::Snapshot { text, to: None })
    }

    pub fn hear(&mut self, news: News) {
        #[cfg(feature = "qa")]
        let fixture = std::env::var_os("SPACELESS_QA_CONFLICT").is_some()
            && news.scene.iter().any(|e| e.id == "qa-conflict");
        if let Some(picture) = news.picture
            && !self.pictures.contains_key(&picture.id)
            && self.room_for(&picture)
        {
            self.pictures.insert(picture.id.clone(), Arc::new(picture));
        }
        self.merge(news.scene);
        #[cfg(feature = "qa")]
        self.report_layers();
        #[cfg(feature = "qa")]
        if fixture && let Some(e) = self.get("qa-conflict") {
            let visible = self.shown().iter().filter(|item| item.id == e.id).count();
            eprintln!("QA-SCENE {} {} {visible}", e.version, e.tie_breaker);
        }
        for stroke in news.strokes {
            self.draw(stroke)
        }
        if let Some(name) = news.starter {
            self.started(name, false)
        }
    }

    pub fn draw(&mut self, value: Value) {
        if !stroke(&value) || self.strokes.iter().any(|old| old["id"] == value["id"]) {
            return;
        }
        self.strokes.push(value);
        self.strokes.sort_by(|a, b| {
            let key = |stroke: &Value| (whole(&stroke["clock"]), stroke["id"].to_string());
            key(a).cmp(&key(b))
        });
        self.strokes.truncate(STROKES)
    }

    pub fn newest_stroke(&self) -> u64 {
        let last = self.strokes.last();
        last.and_then(|stroke| whole(&stroke["clock"])).unwrap_or(0) as u64
    }

    pub fn point(&mut self, pointer: Pointer, from: &str, name: String) {
        let old = self.heard.get(from);
        if self.starter.is_none() || old.is_some_and(|seq| pointer.seq <= *seq) {
            return;
        }
        self.heard.insert(from.into(), pointer.seq);
        match pointer.point {
            None => self.cursors.remove(from),
            Some(point) => self.cursors.insert(
                from.into(),
                Cursor {
                    name,
                    point,
                    until: Instant::now() + LINGER,
                },
            ),
        };
    }

    pub fn sweep(&mut self, present: impl Fn(&str) -> bool) {
        let now = Instant::now();
        self.heard.retain(|from, _| present(from));
        self.cursors
            .retain(|from, cursor| present(from) && cursor.until > now)
    }

    pub fn aim(&mut self, point: Option<[f64; 2]>) -> Option<Say> {
        if self.starter.is_none()
            || (point.is_some() && self.moved.is_some_and(|at| at.elapsed() < PAUSE))
            || (point.is_none() && self.moved.is_none())
        {
            return None;
        }
        self.moved = point.map(|_| Instant::now());
        self.seq += 1;
        let point = point.map(|point| point.map(number));
        let event = json!({"kind": "cursor", "seq": self.seq, "point": point, "scene": true});
        Some(Say::Glance(event.to_string()))
    }

    #[cfg(feature = "qa")]
    fn report_layers(&self) {
        if std::env::var_os("SPACELESS_QA_LAYERS").is_none() {
            return;
        }
        let visible = self.shown();
        let kinds = visible
            .iter()
            .map(|e| e.kind.word())
            .collect::<Vec<_>>()
            .join(",");
        let mut hash = Sha256::new();
        for element in visible {
            hash.update(serde_json::to_vec(&element.raw).unwrap());
            if let Some(image) = element.word("fileId").and_then(|id| self.pictures.get(id)) {
                hash.update(&image.image.bytes);
            }
        }
        eprintln!("QA-LAYERS {kinds} {:x}", hash.finalize());
    }

    pub fn changes(&mut self) -> Vec<Say> {
        #[cfg(feature = "qa")]
        self.report_layers();
        let added = std::mem::take(&mut self.added);
        let mut says: Vec<_> = added.iter().filter_map(|id| self.send(id, None)).collect();
        let changed = std::mem::take(&mut self.changed);
        if !changed.is_empty() {
            let scene: Vec<_> = self
                .elements
                .iter()
                .filter(|element| changed.contains(&element.id))
                .map(|element| &element.raw)
                .collect();
            says.push(Say::Snapshot {
                text: json!({ "scene": scene }).to_string(),
                to: None,
            })
        }
        says
    }

    fn send(&self, id: &str, to: Option<String>) -> Option<Say> {
        let picture = self.pictures.get(id)?;
        Some(Say::Snapshot {
            text: json!({ "image": picture.raw }).to_string(),
            to,
        })
    }

    pub fn describe(&self, whole: &mut Value) {
        let scene: Vec<_> = self.elements.iter().map(|element| &element.raw).collect();
        whole["scene"] = json!(scene);
        whole["strokes"] = json!(self.strokes);
        if let Some(name) = &self.starter {
            whole["boardStarter"] = json!(name)
        }
    }

    pub fn send_pictures(&self, to: Option<String>) -> Vec<Say> {
        let alive = self.elements.iter().filter(|element| !element.gone);
        let used: HashSet<_> = alive.filter_map(|element| element.word("fileId")).collect();
        used.iter()
            .filter_map(|id| self.send(id, to.clone()))
            .collect()
    }
}

pub fn before(first: &str) -> Option<String> {
    let head = *first.as_bytes().first()?;
    let length = match head {
        b'a'..=b'z' => (head - b'a') as usize + 2,
        b'A'..=b'Z' => (b'Z' - head) as usize + 2,
        _ => return None,
    };
    let integer = first.get(..length)?;
    if integer.len() < first.len() {
        return Some(integer.to_owned());
    }
    let mut key = integer.as_bytes().to_vec();
    for digit in key[1..].iter_mut().rev() {
        *digit = match *digit {
            b'0' => {
                *digit = b'z';
                continue;
            }
            b'A' => b'9',
            b'a' => b'Z',
            b'1'..=b'9' | b'B'..=b'Z' | b'b'..=b'z' => *digit - 1,
            _ => return None,
        };
        return String::from_utf8(key).ok();
    }
    match head {
        b'a' => Some("Zz".into()),
        b'A' => None,
        _ => {
            let count = if head.is_ascii_uppercase() {
                length
            } else {
                length - 2
            };
            Some(format!("{}{}", (head - 1) as char, "z".repeat(count)))
        }
    }
}

pub fn after(last: Option<&str>) -> String {
    const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    let Some(last) = last else {
        return "a0".into();
    };
    let head = last.as_bytes()[0];
    let length = match head {
        b'a'..=b'z' => (head - b'a') as usize + 2,
        b'A'..=b'Z' => (b'Z' - head) as usize + 2,
        _ => return "a0".into(),
    };
    let Some(digits) = last.as_bytes().get(1..length) else {
        return "a0".into();
    };
    let mut digits = digits.to_vec();
    for digit in digits.iter_mut().rev() {
        let at = DIGITS.iter().position(|d| d == digit).unwrap_or(0);
        if let Some(next) = DIGITS.get(at + 1) {
            *digit = *next;
            return format!("{}{}", head as char, String::from_utf8_lossy(&digits));
        }
        *digit = b'0'
    }
    match head {
        b'Z' => "a0".into(),
        b'a'..=b'y' => format!(
            "{}{}0",
            (head + 1) as char,
            String::from_utf8_lossy(&digits)
        ),
        b'A'..=b'Y' => format!(
            "{}{}",
            (head + 1) as char,
            String::from_utf8_lossy(&digits[1..])
        ),
        _ => format!("{last}V"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lower_layers_keep_fractional_order() {
        for key in ["a0", "Z0", "b00", "aA", "aa", "Y10"] {
            let lower = before(key).unwrap();
            assert!(lower.as_str() < key);
            assert_eq!(after(Some(&lower)), key);
        }
        assert_eq!(before("a0V").as_deref(), Some("a0"));
        assert_eq!(before("b"), None);
    }

    fn element(id: &str, version: i64, tie_breaker: i64) -> Value {
        json!({
            "id": id, "type": "rectangle", "version": version, "versionNonce": tie_breaker,
            "isDeleted": false, "x": 1, "y": 2.5, "width": 30, "height": 40, "thêm": "giữ"
        })
    }

    fn scene(values: impl IntoIterator<Item = Value>) -> News {
        News::read(&mut json!({ "scene": values.into_iter().collect::<Vec<_>>() }))
    }

    #[test]
    fn the_larger_version_then_the_smaller_nonce_wins() {
        let mut sheet = Sheet::default();
        sheet.hear(scene([element("a", 2, 50)]));
        sheet.hear(scene([element("a", 1, 1)]));
        assert_eq!(sheet.get("a").unwrap().tie_breaker, 50);
        sheet.hear(scene([element("a", 2, 30)]));
        assert_eq!(sheet.get("a").unwrap().tie_breaker, 30);
        assert_eq!(sheet.get("a").unwrap().word("thêm"), Some("giữ"));
    }

    #[test]
    fn conflicting_edits_converge_regardless_of_delivery_order() {
        let edits = [element("a", 1, 1), element("a", 2, 50), element("a", 2, 30)];
        for order in [
            [0, 1, 2],
            [0, 2, 1],
            [1, 0, 2],
            [1, 2, 0],
            [2, 0, 1],
            [2, 1, 0],
        ] {
            let mut sheet = Sheet::default();
            for index in order {
                sheet.hear(scene([edits[index].clone()]));
            }
            let shown = sheet.shown();
            assert_eq!(shown.len(), 1);
            assert_eq!((shown[0].version, shown[0].tie_breaker), (2, 30));
            let mut deleted = element("a", 3, 90);
            deleted["isDeleted"] = json!(true);
            sheet.hear(scene([deleted]));
            sheet.hear(scene(order.map(|index| edits[index].clone())));
            assert!(sheet.shown().is_empty());
            assert!(sheet.get("a").unwrap().gone);
        }
    }

    #[test]
    fn an_old_copy_does_not_revive_what_was_deleted() {
        let mut sheet = Sheet::default();
        sheet.hear(scene([element("a", 1, 1)]));
        let mut raw = sheet.get("a").unwrap().raw.clone();
        raw.insert("isDeleted".into(), json!(true));
        sheet.put(vec![raw]).unwrap();
        sheet.hear(scene([element("a", 1, 1)]));
        assert!(sheet.shown().is_empty());
    }

    #[test]
    fn a_scene_over_the_limits_leaves_the_old_one() {
        let many = |count: usize| (0..count).map(|n| element(&n.to_string(), 1, 1));
        let mut sheet = Sheet::default();
        sheet.hear(scene(many(801)));
        assert!(sheet.elements.is_empty());
        sheet.hear(scene(many(800)));
        assert_eq!(sheet.elements.len(), 800);
        sheet.hear(scene([element("thêm", 1, 1)]));
        assert_eq!(sheet.elements.len(), 800);
        assert!(sheet.put(vec![]).is_ok());

        let heavy = |size: usize| {
            let mut value = element("a", 1, 1);
            value["text"] = json!("");
            let rest = units(&value.to_string()) + 2;
            value["text"] = json!("é".repeat(size - rest));
            value
        };
        let mut sheet = Sheet::default();
        sheet.hear(scene([heavy(SIZE + 1)]));
        assert!(sheet.elements.is_empty());
        sheet.hear(scene([heavy(SIZE)]));
        assert_eq!(sheet.elements.len(), 1);
    }

    #[test]
    fn strange_elements_are_ignored() {
        let change = |key: &str, value: Value| {
            let mut element = element("a", 1, 1);
            element[key] = value;
            Element::read(element).is_some()
        };
        assert!(change("x", json!(-1_000_000)));
        assert!(!change("x", json!(1_000_001)));
        assert!(!change("type", json!("iframe")));
        assert!(!change("type", json!("image")));
        assert!(!change("id", json!("é".repeat(81))));
        assert!(!change("version", json!(1.5)));
        assert!(!change("isDeleted", Value::Null));
    }

    const PNG: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];

    fn photo(tag: u8, size: usize) -> Vec<u8> {
        let mut bytes = PNG.to_vec();
        bytes.push(tag);
        bytes.resize(size, 0);
        bytes
    }

    #[test]
    fn pictures_keep_the_room_limits_and_never_repeat() {
        assert!(Picture::new(photo(0, MEGABYTE)).is_some());
        assert!(Picture::new(photo(0, MEGABYTE + 1)).is_none());
        assert!(Picture::new(b"GIF89a".to_vec()).is_none());
        let mut sheet = Sheet::default();
        for tag in 0..8 {
            let picture = Picture::new(photo(tag, MEGABYTE)).unwrap();
            sheet.keep_picture(picture).unwrap()
        }
        let again = Picture::new(photo(0, MEGABYTE)).unwrap();
        assert!(sheet.keep_picture(again).is_ok());
        assert!(
            sheet
                .keep_picture(Picture::new(photo(9, 20)).unwrap())
                .is_err()
        );
        assert_eq!(sheet.pictures.len(), 8);

        let mut sheet = Sheet::default();
        for tag in 0..40 {
            let picture = Picture::new(photo(tag, 20)).unwrap();
            let mut sent = json!({ "image": picture.raw });
            sheet.hear(News::read(&mut sent))
        }
        assert_eq!(sheet.pictures.len(), PICTURES);
        let mut wrong = Picture::new(photo(1, 20)).unwrap().raw;
        wrong["mimeType"] = json!("image/jpeg");
        assert!(Picture::read(wrong).is_none());
    }

    #[test]
    fn local_changes_go_out_once_with_their_picture_first() {
        let mut sheet = Sheet::default();
        let picture = Picture::new(photo(1, 20)).unwrap();
        let mut raw = element("a", 0, 0);
        raw["type"] = json!("image");
        raw["fileId"] = json!(picture.id);
        sheet.keep_picture(picture).unwrap();
        sheet.put(vec![raw.as_object().unwrap().clone()]).unwrap();
        let says = sheet.changes();
        let texts: Vec<_> = says
            .iter()
            .map(|say| match say {
                Say::Snapshot { text, .. } => text.as_str(),
                _ => panic!(),
            })
            .collect();
        assert!(texts[0].contains("dataURL") && texts[1].contains("\"scene\""));
        assert!(sheet.changes().is_empty());
        let mut other = Sheet::default();
        for text in texts {
            other.hear(News::read(&mut serde_json::from_str(text).unwrap()))
        }
        assert_eq!(other.shown(), sheet.shown());
    }

    #[test]
    fn old_strokes_are_kept_for_the_old_client() {
        let line = |id: usize, points: usize| {
            json!({
                "id": id.to_string(), "clock": id, "color": "#7052b6", "width": 3, "opacity": 1,
                "points": vec![[1, 2]; points]
            })
        };
        let mut sheet = Sheet::default();
        sheet.draw(line(0, 401));
        assert!(sheet.strokes.is_empty());
        for id in (0..241).rev() {
            sheet.draw(line(id, 400))
        }
        assert_eq!(sheet.strokes.len(), STROKES);
        assert_eq!(sheet.newest_stroke(), 239);
        let mut whole = json!({});
        sheet.describe(&mut whole);
        assert_eq!(News::read(&mut whole).strokes.len(), STROKES);
    }

    #[test]
    fn excalidraw_points_survive_a_snapshot_without_rounding() {
        let mut pen = element("stroke", 1, 1);
        pen["type"] = json!("freedraw");
        let points = json!([[0, 0], [3.8095245361328125, 12.142852783203125]]);
        pen["points"] = points.clone();
        let wire = json!({"scene": [pen]}).to_string();
        let mut sheet = Sheet::default();
        sheet.hear(News::read(&mut serde_json::from_str(&wire).unwrap()));
        let mut snapshot = json!({});
        sheet.describe(&mut snapshot);
        assert_eq!(snapshot["scene"][0]["points"], points);
    }

    #[test]
    fn malformed_cursor_packets_cannot_hide_or_freeze_the_pointer() {
        let read = |value: Value| Pointer::read(&value);
        assert_eq!(read(json!({"seq":2, "scene":true})), None);
        assert_eq!(read(json!({"seq":2, "scene":true, "point":[1,2,3]})), None);
        assert_eq!(read(json!({"seq":SAFE - 1., "point":null})), None);
        assert_eq!(read(json!({"seq":-1, "point":null})), None);
        assert_eq!(read(json!({"seq":1.5, "point":null})), None);
        let moved = read(json!({"seq":2.0, "scene":true, "point":[-1.5,1_000_000]}));
        assert_eq!(moved.unwrap().point, Some([-1.5, 1_000_000.]));
        let left = read(json!({"seq":SAFE - 2., "point":null}));
        assert_eq!(left.unwrap().point, None);
    }

    #[test]
    fn cursors_ignore_late_packets_and_leave_with_their_owner() {
        let aim = |seq, point| Pointer { seq, point };
        let mut sheet = Sheet::default();
        sheet.point(aim(1, Some([1., 1.])), "a", "An".into());
        assert!(sheet.cursors.is_empty());
        sheet.started("An".into(), true);
        assert_eq!(sheet.invitation.as_deref(), Some("An"));
        sheet.point(aim(5, Some([1., 1.])), "a", "An".into());
        sheet.point(aim(4, Some([9., 9.])), "a", "An".into());
        assert_eq!(sheet.cursors["a"].point, [1., 1.]);
        sheet.sweep(|_| false);
        assert!(sheet.cursors.is_empty());
        let mine = sheet.aim(Some([2., 3.5]));
        let text = r#"{"kind":"cursor","seq":1,"point":[2,3.5],"scene":true}"#;
        assert_eq!(mine, Some(Say::Glance(text.into())));
        assert_eq!(sheet.aim(Some([2., 4.])), None);
        assert!(sheet.aim(None).is_some());
    }

    #[test]
    fn new_elements_are_ordered_after_the_old_ones() {
        assert_eq!(after(None), "a0");
        assert_eq!(after(Some("a0")), "a1");
        assert_eq!(after(Some("a1V")), "a2");
        assert_eq!(after(Some("az")), "b00");
        assert_eq!(after(Some("b0z")), "b10");
        assert_eq!(after(Some("Zz")), "a0");
        assert!(after(Some("Yzz")).as_str() > "Yzz");
    }
}
