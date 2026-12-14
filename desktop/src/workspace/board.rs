mod ink;

use std::{
    cell::Cell,
    collections::{HashMap, HashSet},
    path::PathBuf,
    rc::Rc,
    sync::Arc,
    time::Duration,
};

use gpui::{
    Bounds, ClipboardEntry, ClipboardItem, Context, CursorStyle, Entity, ExternalPaths,
    FocusHandle, KeyDownEvent, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent,
    PathPromptOptions, Pixels, Point, RenderImage, ScrollDelta, ScrollEvent, Task, Window, canvas,
    div, point, prelude::*, px,
};
use gpui_component::{
    Selectable,
    button::{Button, ButtonVariants},
    input::{Enter, Escape, Textarea, TextareaState},
    live_region::LiveRegion,
};
use gpui_kit_assets::IconName;
use serde_json::{Value, json};

use super::{Place, Workspace, parts::*};
use crate::{
    design::*,
    edit, net,
    password_form::alert,
    voice::{
        Order,
        sheet::{BAD_PICTURE, Element, FULL, Kind, Picture, Raw, number},
        talk,
    },
};
use ink::{LEADING, Lens, Spot, measure, surround, touches};

const FONT_SIZE: f64 = 20.;
const FLUSH: Duration = Duration::from_millis(90);
const SWEEP: Duration = Duration::from_secs(1);
const CLIPBOARD: &str = "excalidraw/clipboard";
const STROKES: [(&str, &str); 5] = [
    ("#1e1e1e", "Đen"),
    ("#e03131", "Đỏ"),
    ("#2f9e44", "Xanh lá"),
    ("#1971c2", "Xanh dương"),
    ("#f08c00", "Cam"),
];
const FILLS: [(&str, &str); 5] = [
    ("transparent", "Không nền"),
    ("#ffc9c9", "Đỏ nhạt"),
    ("#b2f2bb", "Xanh lá nhạt"),
    ("#a5d8ff", "Xanh dương nhạt"),
    ("#ffec99", "Vàng nhạt"),
];
const WIDTHS: [(f64, &str); 3] = [(1., "Mảnh"), (2., "Vừa"), (4., "Đậm")];
const DASHES: [(&str, &str); 3] = [("solid", "Liền"), ("dashed", "Đứt"), ("dotted", "Chấm")];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Tool {
    Choose,
    Hand,
    Erase,
    Draw(Kind),
}

const TOOLS: [(Tool, &str, IconName, &str, &str); 11] = [
    (
        Tool::Choose,
        "v",
        IconName::MousePointer2,
        "Chọn",
        "Chọn, di chuyển và đổi cỡ",
    ),
    (
        Tool::Hand,
        "h",
        IconName::Hand,
        "Kéo",
        "Di chuyển vùng nhìn",
    ),
    (
        Tool::Draw(Kind::Pen),
        "p",
        IconName::PenLine,
        "Bút",
        "Vẽ tay",
    ),
    (
        Tool::Erase,
        "e",
        IconName::Eraser,
        "Tẩy",
        "Xóa đối tượng khi kéo qua",
    ),
    (
        Tool::Draw(Kind::Text),
        "t",
        IconName::Type,
        "Chữ",
        "Viết chữ",
    ),
    (
        Tool::Draw(Kind::Rectangle),
        "r",
        IconName::Square,
        "Hộp",
        "Vẽ hình chữ nhật",
    ),
    (
        Tool::Draw(Kind::Diamond),
        "d",
        IconName::Diamond,
        "Thoi",
        "Vẽ hình thoi",
    ),
    (
        Tool::Draw(Kind::Ellipse),
        "o",
        IconName::Circle,
        "Tròn",
        "Vẽ hình tròn hoặc bầu dục",
    ),
    (
        Tool::Draw(Kind::Arrow),
        "a",
        IconName::MoveUpRight,
        "Mũi tên",
        "Vẽ mũi tên",
    ),
    (
        Tool::Draw(Kind::Line),
        "l",
        IconName::Slash,
        "Đường",
        "Vẽ đường thẳng",
    ),
    (
        Tool::Draw(Kind::Frame),
        "f",
        IconName::Frame,
        "Khung",
        "Vẽ khung, kéo khung thì hình bên trong đi theo",
    ),
];

enum Act {
    Idle,
    Pan(Point<Pixels>),
    Draw(String, Spot),
    Move(Spot, HashSet<String>),
    Size(Arc<Element>, [bool; 2]),
    Sweep(Spot, Spot),
    Erase,
}

type Step = Vec<(String, Option<Raw>)>;

struct Typing {
    id: Option<String>,
    at: Spot,
    field: Entity<TextareaState>,
}

#[derive(Clone)]
struct Style {
    stroke: &'static str,
    fill: &'static str,
    width: f64,
    dash: &'static str,
}

pub struct Board {
    workspace: Entity<Workspace>,
    tool: Tool,
    act: Act,
    style: Style,
    lens: Lens,
    area: Rc<Cell<Bounds<Pixels>>>,
    chosen: HashSet<String>,
    step: Step,
    undo: Vec<Step>,
    redo: Vec<Step>,
    typing: Option<Typing>,
    text_status: Option<&'static str>,
    fault: Option<&'static str>,
    flush: Option<Task<()>>,
    sweep: Option<Task<()>>,
    pub focus: FocusHandle,
}

fn name() -> String {
    format!("{:021x}", rand::random::<u128>() >> 44)
}

fn set(raw: &mut Raw, key: &str, value: impl Into<Value>) {
    raw.insert(key.into(), value.into());
}

fn shift(element: &Element, dx: f64, dy: f64) -> Raw {
    let mut raw = element.raw.clone();
    set(&mut raw, "x", number(element.x + dx));
    set(&mut raw, "y", number(element.y + dy));
    raw
}

fn resize(element: &Element, at: Spot, [right, bottom]: [bool; 2]) -> Raw {
    let [l, t, r, b] = element.bounds();
    let fixed = [if right { l } else { r }, if bottom { t } else { b }];
    let span = |old: f64, new: f64, forward: bool| {
        let new = if forward { new } else { -new };
        (new.max(4.) / old.max(1.), old.max(1.))
    };
    let (mut sx, w) = span(r - l, at[0] - fixed[0], right);
    let (mut sy, h) = span(b - t, at[1] - fixed[1], bottom);
    if matches!(element.kind, Kind::Text | Kind::Picture) {
        sx = ((sx * w).hypot(sy * h) / w.hypot(h)).max(0.05);
        sy = sx
    }
    let mut raw = element.raw.clone();
    let moved = |value: f64, fixed: f64, scale: f64| number(fixed + (value - fixed) * scale);
    set(&mut raw, "x", moved(element.x, fixed[0], sx));
    set(&mut raw, "y", moved(element.y, fixed[1], sy));
    set(&mut raw, "width", number((element.width * sx).abs()));
    set(&mut raw, "height", number((element.height * sy).abs()));
    if !element.points.is_empty() {
        let points = element.points.iter();
        let points = points.map(|[x, y]| json!([number(x * sx), number(y * sy)]));
        set(&mut raw, "points", points.collect::<Vec<_>>())
    }
    if element.kind == Kind::Text {
        let font_size = element.amount("fontSize").unwrap_or(FONT_SIZE);
        set(&mut raw, "fontSize", number(font_size * sx))
    }
    raw
}

fn clipboard_png(bytes: &[u8]) -> Option<Vec<u8>> {
    use image::{ImageFormat, ImageReader, Limits};
    use std::io::Cursor;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Bmp);
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?;
    let mut png = Cursor::new(Vec::new());
    image.write_to(&mut png, ImageFormat::Png).ok()?;
    Some(png.into_inner())
}

fn pasted(text: &str) -> Option<Result<(Vec<Raw>, Vec<Picture>), &'static str>> {
    let mut whole: Value = serde_json::from_str(text).ok()?;
    if whole["type"] != CLIPBOARD {
        return None;
    }
    let files = whole["files"].as_object_mut().map(std::mem::take);
    let files: Option<Vec<_>> = files
        .into_iter()
        .flatten()
        .map(|(_, file)| Picture::read(file))
        .collect();
    let elements = whole["elements"].as_array_mut().map(std::mem::take);
    let elements: Option<Vec<_>> = elements
        .unwrap_or_default()
        .into_iter()
        .filter(|element| element["isDeleted"] != true)
        .map(|mut element| {
            element["isDeleted"] = json!(false);
            Element::read(element).map(|element| element.raw)
        })
        .collect();
    Some(match (elements, files) {
        (Some(elements), Some(files)) => Ok((elements, files)),
        (None, _) => Err("Nội dung này có phần nhúng hoặc ảnh không dán được lên bảng."),
        _ => Err(BAD_PICTURE),
    })
}

fn renewed(mut raws: Vec<Raw>, [dx, dy]: Spot) -> Vec<Raw> {
    let old = |raw: &Raw| raw["id"].as_str().unwrap_or_default().to_owned();
    let fresh: HashMap<_, _> = raws.iter().map(|raw| (old(raw), name())).collect();
    let mut groups: HashMap<String, String> = HashMap::new();
    for raw in &mut raws {
        let id = fresh[&old(raw)].clone();
        set(raw, "id", id);
        for (key, by) in [("x", dx), ("y", dy)] {
            let moved = number(raw[key].as_f64().unwrap_or(0.) + by);
            set(raw, key, moved)
        }
        for key in ["containerId", "frameId"] {
            let target = raw.get(key).and_then(Value::as_str);
            let target = target.and_then(|id| fresh.get(id)).cloned();
            set(raw, key, target)
        }
        for key in ["startBinding", "endBinding"] {
            if raw.contains_key(key) {
                set(raw, key, Value::Null)
            }
        }
        let bound = raw.get("boundElements").and_then(Value::as_array).cloned();
        let bound = bound.unwrap_or_default().into_iter().filter_map(|mut one| {
            let id = one["id"].as_str().and_then(|id| fresh.get(id))?;
            one["id"] = json!(id);
            (one["type"] == "text").then_some(one)
        });
        let bound: Vec<_> = bound.collect();
        set(raw, "boundElements", bound);
        if let Some(Value::Array(ids)) = raw.get_mut("groupIds") {
            for id in ids {
                let old = id.as_str().unwrap_or_default().to_owned();
                *id = json!(groups.entry(old).or_insert_with(name))
            }
        }
    }
    raws
}

fn tint(id: &str) -> gpui::Hsla {
    let hash = id.chars().fold(2_166_136_261u32, |hash, c| {
        (hash ^ (c as u32 & 0xffff)).wrapping_mul(16_777_619)
    });
    gpui::hsla((hash % 36_000) as f32 / 36_000., 0.65, 0.27, 1.)
}

impl Board {
    pub fn new(workspace: Entity<Workspace>, cx: &mut Context<Self>) -> Self {
        Self {
            workspace,
            tool: Tool::Draw(Kind::Pen),
            act: Act::Idle,
            style: Style {
                stroke: STROKES[0].0,
                fill: FILLS[0].0,
                width: 2.,
                dash: "solid",
            },
            lens: Lens::default(),
            area: Default::default(),
            chosen: HashSet::new(),
            step: Vec::new(),
            undo: Vec::new(),
            redo: Vec::new(),
            typing: None,
            text_status: None,
            fault: None,
            flush: None,
            sweep: None,
            focus: cx.focus_handle(),
        }
    }

    fn shown(&self, cx: &gpui::App) -> Vec<Arc<Element>> {
        self.workspace.read(cx).voice.talk.sheet.shown()
    }

    fn find(&self, id: &str, cx: &gpui::App) -> Option<Arc<Element>> {
        self.workspace.read(cx).voice.talk.sheet.get(id).cloned()
    }

    fn selected(&self, cx: &gpui::App) -> Vec<Arc<Element>> {
        let mut shown = self.shown(cx);
        shown.retain(|element| self.chosen.contains(&element.id));
        shown
    }

    fn with_labels(&self, cx: &gpui::App) -> Vec<Arc<Element>> {
        let mut shown = self.shown(cx);
        shown.retain(|element| {
            let holder = element.word("containerId").unwrap_or_default();
            self.chosen.contains(&element.id) || self.chosen.contains(holder)
        });
        shown
    }

    fn carried(&self, cx: &gpui::App) -> HashSet<String> {
        let chosen = self.with_labels(cx);
        let frames = chosen.iter().filter(|element| element.kind == Kind::Frame);
        let frames: Vec<_> = frames.map(|element| element.bounds()).collect();
        let inside = self.shown(cx).into_iter().filter(|element| {
            let [l, t, r, b] = element.bounds();
            frames
                .iter()
                .any(|frame| l >= frame[0] && t >= frame[1] && r <= frame[2] && b <= frame[3])
        });
        let inside: Vec<_> = inside.collect();
        chosen.iter().chain(&inside).map(|e| e.id.clone()).collect()
    }

    fn at(&self, position: Point<Pixels>) -> Spot {
        self.lens.inward(position - self.area.get().origin)
    }

    fn centre(&self) -> Spot {
        let half = self.area.get().size;
        self.lens.inward(point(half.width / 2., half.height / 2.))
    }

    fn put(&mut self, raws: Vec<Raw>, cx: &mut Context<Self>) -> bool {
        let before = raws.iter().map(|raw| {
            let id = raw["id"].as_str().unwrap_or_default().to_owned();
            let old = self.find(&id, cx).map(|element| element.raw.clone());
            (id, old)
        });
        let before: Step = before.collect();
        let result = self.workspace.update(cx, |s, _| match s.can_draw() {
            true => s.voice.talk.sheet.put(raws),
            false => Err("Chưa vẽ được lúc này. Hãy chờ kết nối lại phòng thoại."),
        });
        self.fault = result.err();
        cx.notify();
        if result.is_err() {
            return false;
        }
        for (id, old) in before {
            if !self.step.iter().any(|(known, _)| *known == id) {
                self.step.push((id, old))
            }
        }
        self.send(cx);
        true
    }

    fn send(&mut self, cx: &mut Context<Self>) {
        if self.flush.is_some() {
            return;
        }
        self.flush = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(FLUSH).await;
            this.update(cx, |s, cx| {
                s.flush = None;
                s.workspace.update(cx, |s, _| {
                    for say in s.voice.talk.sheet.changes() {
                        s.voice.line.order(Order::Say(say))
                    }
                })
            })
            .ok();
        }))
    }

    fn finish(&mut self) {
        let step = std::mem::take(&mut self.step);
        if !step.is_empty() {
            self.undo.push(step);
            self.redo.clear()
        }
    }

    fn apply(&mut self, raws: Vec<Raw>, cx: &mut Context<Self>) -> bool {
        self.finish();
        let done = self.put(raws, cx);
        self.finish();
        done
    }

    fn travel(&mut self, back: bool, cx: &mut Context<Self>) {
        self.finish();
        self.text_status = None;
        let from = if back { &mut self.undo } else { &mut self.redo };
        let Some(step) = from.pop() else { return };
        let raws = step.into_iter().filter_map(|(id, raw)| {
            raw.or_else(|| {
                let mut raw = self.find(&id, cx)?.raw.clone();
                set(&mut raw, "isDeleted", true);
                Some(raw)
            })
        });
        let raws: Vec<_> = raws.collect();
        let done = self.put(raws, cx);
        let step = std::mem::take(&mut self.step);
        if done {
            if back { &mut self.redo } else { &mut self.undo }.push(step)
        }
        let alive: HashSet<_> = self.shown(cx).iter().map(|e| e.id.clone()).collect();
        self.chosen.retain(|id| alive.contains(id))
    }

    fn take(&mut self, tool: Tool, w: &mut Window, cx: &mut Context<Self>) {
        self.settle(w, cx);
        self.text_status = None;
        self.tool = tool;
        if tool != Tool::Choose {
            self.chosen.clear()
        }
        cx.notify()
    }

    fn delete(&mut self, cx: &mut Context<Self>) {
        let raws = self.with_labels(cx).into_iter().map(|element| {
            let mut raw = element.raw.clone();
            set(&mut raw, "isDeleted", true);
            raw
        });
        let raws: Vec<_> = raws.collect();
        if !raws.is_empty() && self.apply(raws, cx) {
            self.chosen.clear()
        }
    }

    fn copy(&mut self, cx: &mut Context<Self>) {
        let chosen = self.with_labels(cx);
        if chosen.is_empty() {
            return;
        }
        let sheet = &self.workspace.read(cx).voice.talk.sheet;
        let files: serde_json::Map<_, _> = chosen
            .iter()
            .filter_map(|element| sheet.pictures.get(element.word("fileId")?))
            .map(|picture| (picture.id.clone(), picture.raw.clone()))
            .collect();
        let elements: Vec<_> = chosen.iter().map(|element| &element.raw).collect();
        let whole = json!({"type": CLIPBOARD, "elements": elements, "files": files});
        cx.write_to_clipboard(ClipboardItem::new_string(whole.to_string()))
    }

    fn insert(&mut self, raws: Vec<Raw>, by: Spot, cx: &mut Context<Self>) {
        let sheet = &self.workspace.read(cx).voice.talk.sheet;
        let mut index = sheet.next_index();
        let mut raws = renewed(raws, by);
        for raw in &mut raws {
            set(raw, "index", index.clone());
            index = crate::voice::sheet::after(Some(&index))
        }
        let ids = raws
            .iter()
            .map(|raw| raw["id"].as_str().unwrap().to_owned());
        let ids: HashSet<_> = ids.collect();
        if self.apply(raws, cx) {
            self.tool = Tool::Choose;
            self.chosen = ids
        }
    }

    fn send_back(&mut self, cx: &mut Context<Self>) {
        let ids = self.with_labels(cx);
        let shown = self.shown(cx);
        if ids.is_empty() {
            return;
        }
        if shown.iter().zip(&ids).all(|(a, b)| a.id == b.id) {
            self.text_status = Some("Đã ở lớp cuối");
            cx.notify();
            return;
        }
        let Some(mut index) = shown
            .first()
            .and_then(|e| e.word("index"))
            .map(str::to_owned)
        else {
            self.text_status = Some("Không thể xếp lớp trên bảng này");
            return;
        };
        let mut raws = Vec::new();
        for element in ids.iter().rev() {
            let Some(lower) = crate::voice::sheet::before(&index) else {
                return;
            };
            index = lower;
            let mut raw = element.raw.clone();
            set(&mut raw, "index", index.clone());
            raws.push(raw);
        }
        if self.apply(raws, cx) {
            self.text_status = Some("Đã đưa ra sau");
        }
    }

    fn duplicate(&mut self, cx: &mut Context<Self>) {
        let chosen = self.with_labels(cx);
        let raws: Vec<_> = chosen.iter().map(|element| element.raw.clone()).collect();
        if !raws.is_empty() {
            self.insert(raws, [16., 16.], cx)
        }
    }

    fn paste(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = cx.read_from_clipboard() else {
            return;
        };
        for entry in item.into_entries() {
            match entry {
                ClipboardEntry::Image(image) => {
                    return self.place(image.bytes, image.format == gpui::ImageFormat::Bmp, cx);
                }
                ClipboardEntry::ExternalPaths(paths) => {
                    return self.load(paths.paths().to_vec(), w, cx);
                }
                ClipboardEntry::String(text) => return self.paste_text(text.text(), w, cx),
            }
        }
    }

    fn paste_text(&mut self, text: &str, w: &mut Window, cx: &mut Context<Self>) {
        match pasted(text) {
            None if text.trim().is_empty() => {}
            None => {
                let at = self.centre();
                let raw = self.written(text.trim(), at, w, cx);
                self.insert(vec![raw], [0.; 2], cx)
            }
            Some(Err(fault)) => {
                self.fault = Some(fault);
                cx.notify()
            }
            Some(Ok((raws, files))) => {
                let kept = self.workspace.update(cx, |s, _| {
                    let sheet = &mut s.voice.talk.sheet;
                    files
                        .into_iter()
                        .try_for_each(|file| sheet.keep_picture(file))
                });
                let sheet = &self.workspace.read(cx).voice.talk.sheet;
                let lost = raws.iter().any(|raw| {
                    raw["type"] == "image"
                        && !sheet
                            .pictures
                            .contains_key(raw["fileId"].as_str().unwrap_or_default())
                });
                if kept.is_err() || lost {
                    self.fault = Some(BAD_PICTURE);
                    return cx.notify();
                }
                let parts = raws.iter().cloned().map(Value::Object);
                let parts: Vec<_> = parts.filter_map(Element::read).map(Arc::new).collect();
                if let Some([l, t, r, b]) = surround(&parts) {
                    let [x, y] = self.centre();
                    self.insert(raws, [x - (l + r) / 2., y - (t + b) / 2.], cx)
                }
            }
        }
    }

    fn browse(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.settle(w, cx);
        let chosen = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: None,
        });
        let fixed = std::env::var_os("SPACELESS_QA_FILE").filter(|_| cfg!(feature = "qa"));
        cx.spawn_in(w, async move |this, cx| {
            let paths = match fixed {
                Some(path) => vec![path.into()],
                None => match chosen.await {
                    Ok(Ok(Some(paths))) => paths,
                    _ => return,
                },
            };
            this.update_in(cx, |s, w, cx| s.load(paths, w, cx)).ok();
        })
        .detach()
    }

    fn load(&mut self, paths: Vec<PathBuf>, w: &mut Window, cx: &mut Context<Self>) {
        for path in paths {
            let task = net::spawn(async move {
                let size = tokio::fs::metadata(&path).await.ok()?.len();
                (size <= 1024 * 1024).then_some(())?;
                tokio::fs::read(&path).await.ok()
            });
            cx.spawn_in(w, async move |this, cx| {
                let bytes = task.await.ok().flatten().unwrap_or_default();
                this.update(cx, |s, cx| s.place(bytes, false, cx)).ok();
            })
            .detach()
        }
    }

    fn place(&mut self, bytes: Vec<u8>, bitmap: bool, cx: &mut Context<Self>) {
        let task = net::spawn(async move {
            let bytes = if bitmap {
                clipboard_png(&bytes)?
            } else {
                bytes
            };
            let shape = image::ImageReader::new(std::io::Cursor::new(&bytes));
            let shape = shape.with_guessed_format().ok()?.into_dimensions().ok()?;
            Some((shape, Picture::new(bytes)?))
        });
        cx.spawn(async move |this, cx| {
            let read = task.await.ok().flatten();
            this.update(cx, |s, cx| {
                let Some(((width, height), picture)) = read else {
                    s.fault = Some(BAD_PICTURE);
                    return cx.notify();
                };
                let id = picture.id.clone();
                let kept = s.workspace.update(cx, |s, _| match s.can_draw() {
                    true => s.voice.talk.sheet.keep_picture(picture),
                    false => Err(FULL),
                });
                if let Err(fault) = kept {
                    s.fault = Some(fault);
                    return cx.notify();
                }
                let (width, height) = (width as f64, height as f64);
                let room = s.area.get().size;
                let fit = (f64::from(room.width) * 0.6 / s.lens.zoom / width)
                    .min(f64::from(room.height) * 0.6 / s.lens.zoom / height)
                    .min(1.);
                let [x, y] = s.centre();
                let (width, height) = (width * fit, height * fit);
                let corner = [x - width / 2., y - height / 2.];
                let mut raw = s.fresh(Kind::Picture, corner, cx);
                set(&mut raw, "width", number(width));
                set(&mut raw, "height", number(height));
                set(&mut raw, "fileId", id);
                s.insert(vec![raw], [0.; 2], cx)
            })
            .ok();
        })
        .detach()
    }

    fn fresh(&self, kind: Kind, [x, y]: Spot, cx: &gpui::App) -> Raw {
        let round = match kind {
            Kind::Rectangle => json!({"type": 3}),
            Kind::Diamond | Kind::Arrow | Kind::Line => json!({"type": 2}),
            _ => Value::Null,
        };
        let index = self.workspace.read(cx).voice.talk.sheet.next_index();
        let mut raw = json!({
            "id": name(), "type": kind.word(), "x": number(x), "y": number(y),
            "width": 0, "height": 0, "angle": 0, "strokeColor": self.style.stroke,
            "backgroundColor": self.style.fill, "fillStyle": "solid",
            "strokeWidth": number(self.style.width), "strokeStyle": self.style.dash,
            "roughness": 0, "opacity": 100, "groupIds": [], "frameId": null, "index": index,
            "roundness": round, "seed": rand::random::<u32>() >> 1, "version": 0,
            "versionNonce": 0, "isDeleted": false, "boundElements": null, "updated": 1,
            "link": null, "locked": false
        });
        let more = match kind {
            Kind::Pen => json!({
                "points": [[0, 0]], "pressures": [], "simulatePressure": true,
                "lastCommittedPoint": null, "backgroundColor": "transparent"
            }),
            Kind::Arrow | Kind::Line => json!({
                "points": [[0, 0], [0, 0]], "lastCommittedPoint": null, "startBinding": null,
                "endBinding": null, "startArrowhead": null, "elbowed": false,
                "endArrowhead": (kind == Kind::Arrow).then_some("arrow")
            }),
            Kind::Text => json!({
                "fontSize": FONT_SIZE, "fontFamily": 2, "textAlign": "left",
                "verticalAlign": "top", "containerId": null, "autoResize": true,
                "lineHeight": LEADING, "backgroundColor": "transparent"
            }),
            Kind::Picture => json!({
                "status": "saved", "scale": [1, 1], "crop": null, "backgroundColor": "transparent"
            }),
            Kind::Frame => json!({
                "name": null, "strokeColor": "#bbbbbb", "backgroundColor": "transparent"
            }),
            _ => json!({}),
        };
        let raw = raw.as_object_mut().unwrap();
        raw.extend(more.as_object().unwrap().clone());
        std::mem::take(raw)
    }

    fn written(&self, text: &str, at: Spot, w: &mut Window, cx: &gpui::App) -> Raw {
        let mut raw = self.fresh(Kind::Text, at, cx);
        self.rewrite(&mut raw, text, FONT_SIZE, w);
        raw
    }

    fn rewrite(&self, raw: &mut Raw, text: &str, font_size: f64, w: &mut Window) {
        let (lines, width, height) = measure(text, font_size, w);
        set(raw, "text", lines);
        set(raw, "originalText", text);
        set(raw, "width", number(width));
        set(raw, "height", number(height))
    }

    fn write(&mut self, id: Option<String>, at: Spot, w: &mut Window, cx: &mut Context<Self>) {
        let old = id.as_ref().and_then(|id| self.find(id, cx));
        let text = old
            .as_ref()
            .and_then(|e| e.word("originalText").or(e.word("text")))
            .unwrap_or_default();
        let field = cx.new(|cx| {
            TextareaState::new(w, cx)
                .auto_grow(1, 4)
                .placeholder("Nhập chữ")
                .default_value(text.to_owned())
        });
        let focus = field.clone();
        cx.defer_in(w, move |_, w, cx| {
            focus.update(cx, |field, cx| field.focus(w, cx))
        });
        self.chosen.clear();
        self.text_status = None;
        cx.observe(&field, |_, _, cx| cx.notify()).detach();
        self.typing = Some(Typing { id, at, field });
        cx.notify()
    }

    fn cancel_text(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if let Some(typing) = self.typing.take() {
            self.text_status = Some(if typing.id.is_some() {
                "Đã hủy sửa, giữ chữ cũ"
            } else {
                "Đã hủy thêm chữ"
            });
            self.chosen.extend(typing.id);
            self.tool = Tool::Choose;
            w.focus(&self.focus, cx);
            cx.notify();
        }
    }

    fn settle(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(typing) = self.typing.take() else {
            return;
        };
        self.tool = Tool::Choose;
        cx.notify();
        cx.defer_in(w, move |s, w, cx| s.keep_text(typing, w, cx))
    }

    fn keep_text(&mut self, typing: Typing, w: &mut Window, cx: &mut Context<Self>) {
        let text = typing.field.read(cx).value().trim_end().to_owned();
        w.focus(&self.focus, cx);
        let old = typing.id.and_then(|id| self.find(&id, cx));
        match old.filter(|old| !old.gone) {
            Some(old) if old.word("originalText").or(old.word("text")) == Some(text.as_str()) => {
                self.text_status = Some("Đã giữ nguyên chữ");
                self.chosen.insert(old.id.clone());
            }
            Some(old) => {
                let mut raw = old.raw.clone();
                let font_size = old.amount("fontSize").unwrap_or(FONT_SIZE);
                match text.is_empty() {
                    true => set(&mut raw, "isDeleted", true),
                    false => self.rewrite(&mut raw, &text, font_size, w),
                }
                if self.apply(vec![raw], cx) {
                    self.text_status = Some(if text.is_empty() {
                        "Đã xóa chữ"
                    } else {
                        "Đã lưu chữ"
                    });
                    if !text.is_empty() {
                        self.chosen.insert(old.id.clone());
                    }
                }
            }
            None if text.is_empty() => {
                self.text_status = Some("Chưa có chữ để đặt lên bảng");
            }
            None => {
                let raw = self.written(&text, typing.at, w, cx);
                self.insert(vec![raw], [0.; 2], cx);
                if !self.chosen.is_empty() {
                    self.text_status = Some("Đã đặt chữ lên bảng");
                }
            }
        }
        cx.notify();
    }

    fn restyle(
        &mut self,
        change: impl Fn(&mut Style),
        key: &str,
        value: Value,
        cx: &mut Context<Self>,
    ) {
        change(&mut self.style);
        let chosen = self.selected(cx).into_iter();
        let fits = |element: &Arc<Element>| match key {
            "backgroundColor" => !matches!(
                element.kind,
                Kind::Pen | Kind::Text | Kind::Picture | Kind::Frame
            ),
            _ => !matches!(element.kind, Kind::Picture | Kind::Frame),
        };
        let raws = chosen.filter(fits).map(|element| {
            let mut raw = element.raw.clone();
            set(&mut raw, key, value.clone());
            raw
        });
        let raws: Vec<_> = raws.collect();
        if !raws.is_empty() {
            self.apply(raws, cx);
        }
        cx.notify()
    }

    fn top(&self, at: Spot, cx: &gpui::App) -> Option<Arc<Element>> {
        let reach = 8. / self.lens.zoom;
        let shown = self.shown(cx);
        shown.into_iter().rev().find(|e| touches(e, at, reach))
    }

    fn handle(&self, at: Spot, cx: &gpui::App) -> Option<(Arc<Element>, [bool; 2])> {
        let [element] = &self.selected(cx)[..] else {
            return None;
        };
        let [l, t, r, b] = element.bounds();
        let (pad, reach) = (6. / self.lens.zoom, 12. / self.lens.zoom);
        let near = |right: bool, bottom: bool| {
            let x = if right { r + pad } else { l - pad };
            let y = if bottom { b + pad } else { t - pad };
            (at[0] - x).abs() <= reach && (at[1] - y).abs() <= reach
        };
        let sides = [[false, false], [true, false], [true, true], [false, true]];
        let side = sides
            .into_iter()
            .find(|[right, bottom]| near(*right, *bottom))?;
        (element.amount("angle").unwrap_or(0.) == 0.).then(|| (element.clone(), side))
    }

    fn press(&mut self, e: &MouseDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        if self.typing.is_some() {
            return self.settle(w, cx);
        }
        w.focus(&self.focus, cx);
        self.text_status = None;
        let at = self.at(e.position);
        self.finish();
        self.act = match self.tool {
            _ if e.button == MouseButton::Middle => Act::Pan(e.position),
            Tool::Hand => Act::Pan(e.position),
            Tool::Erase => {
                self.rub(at, cx);
                Act::Erase
            }
            Tool::Draw(Kind::Text) => {
                let old = self.top(at, cx).filter(|e| e.kind == Kind::Text);
                let place = old.as_ref().map_or(at, |e| [e.x, e.y]);
                return self.write(old.map(|e| e.id.clone()), place, w, cx);
            }
            Tool::Draw(kind) => {
                let raw = self.fresh(kind, at, cx);
                let id = raw["id"].as_str().unwrap().to_owned();
                match self.put(vec![raw], cx) {
                    true => Act::Draw(id, at),
                    false => Act::Idle,
                }
            }
            Tool::Choose => self.grab(at, e, w, cx),
        };
        cx.notify()
    }

    fn grab(
        &mut self,
        at: Spot,
        e: &MouseDownEvent,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Act {
        if let Some((element, side)) = self.handle(at, cx) {
            return Act::Size(element, side);
        }
        let Some(hit) = self.top(at, cx) else {
            if !e.modifiers.shift {
                self.chosen.clear()
            }
            return Act::Sweep(at, at);
        };
        if e.click_count == 2 && hit.kind == Kind::Text {
            self.write(Some(hit.id.clone()), [hit.x, hit.y], w, cx);
            return Act::Idle;
        }
        match (self.chosen.contains(&hit.id), e.modifiers.shift) {
            (true, true) => {
                self.chosen.remove(&hit.id);
            }
            (true, false) => {}
            (false, more) => {
                if !more {
                    self.chosen.clear()
                }
                self.chosen.extend(self.group(&hit, cx))
            }
        }
        Act::Move(at, self.carried(cx))
    }

    fn group(&self, hit: &Element, cx: &gpui::App) -> Vec<String> {
        let outer = |e: &Element| e.raw.get("groupIds")?.as_array()?.last().cloned();
        match outer(hit) {
            None => vec![hit.id.clone()],
            Some(group) => {
                let shown = self.shown(cx);
                let same = shown.iter().filter(|e| outer(e).as_ref() == Some(&group));
                same.map(|e| e.id.clone()).collect()
            }
        }
    }

    fn rub(&mut self, at: Spot, cx: &mut Context<Self>) {
        while let Some(hit) = self.top(at, cx) {
            let mut raws = Vec::new();
            for element in self.shown(cx) {
                if element.id == hit.id || element.word("containerId") == Some(&hit.id) {
                    let mut raw = element.raw.clone();
                    set(&mut raw, "isDeleted", true);
                    raws.push(raw)
                }
            }
            if !self.put(raws, cx) {
                return;
            }
        }
    }

    fn drag(&mut self, e: &MouseMoveEvent, cx: &mut Context<Self>) {
        let at = self.at(e.position);
        self.workspace.update(cx, |s, _| s.aim(Some(at)));
        if e.pressed_button.is_none() {
            return;
        }
        match &mut self.act {
            Act::Idle => return,
            Act::Pan(last) => {
                let by = e.position - std::mem::replace(last, e.position);
                self.lens.corner[0] -= f64::from(by.x) / self.lens.zoom;
                self.lens.corner[1] -= f64::from(by.y) / self.lens.zoom
            }
            Act::Draw(id, from) => {
                let (id, from) = (id.clone(), *from);
                self.stretch(&id, from, at, e.modifiers.shift, cx)
            }
            Act::Move(last, carried) => {
                let from = std::mem::replace(last, at);
                let (dx, dy) = (at[0] - from[0], at[1] - from[1]);
                let carried = carried.clone();
                let shown = self.shown(cx);
                let raws = shown
                    .iter()
                    .filter(|element| carried.contains(&element.id))
                    .map(|element| shift(element, dx, dy))
                    .collect();
                self.put(raws, cx);
            }
            Act::Size(element, side) => {
                let raw = resize(element, at, *side);
                self.put(vec![raw], cx);
            }
            Act::Sweep(from, to) => {
                *to = at;
                let around = [
                    from[0].min(at[0]),
                    from[1].min(at[1]),
                    from[0].max(at[0]),
                    from[1].max(at[1]),
                ];
                let shown = self.shown(cx).into_iter().filter(|element| {
                    let [l, t, r, b] = element.bounds();
                    l >= around[0] && t >= around[1] && r <= around[2] && b <= around[3]
                });
                self.chosen = shown.map(|element| element.id.clone()).collect()
            }
            Act::Erase => self.rub(at, cx),
        }
        cx.notify()
    }

    fn stretch(&mut self, id: &str, from: Spot, at: Spot, even: bool, cx: &mut Context<Self>) {
        let Some(element) = self.find(id, cx) else {
            return;
        };
        let mut raw = element.raw.clone();
        let (mut dx, mut dy) = (at[0] - from[0], at[1] - from[1]);
        if even && element.kind != Kind::Pen {
            let side = dx.abs().max(dy.abs());
            (dx, dy) = (side.copysign(dx), side.copysign(dy))
        }
        match element.kind {
            Kind::Pen => {
                let Some(Value::Array(points)) = raw.get_mut("points") else {
                    return;
                };
                points.push(json!([number(dx), number(dy)]));
                let [l, t, r, b] = element.bounds();
                set(&mut raw, "width", number(r.max(at[0]) - l.min(at[0])));
                set(&mut raw, "height", number(b.max(at[1]) - t.min(at[1])))
            }
            Kind::Arrow | Kind::Line => {
                set(
                    &mut raw,
                    "points",
                    json!([[0, 0], [number(dx), number(dy)]]),
                );
                set(&mut raw, "width", number(dx.abs()));
                set(&mut raw, "height", number(dy.abs()))
            }
            _ => {
                set(&mut raw, "x", number(from[0].min(from[0] + dx)));
                set(&mut raw, "y", number(from[1].min(from[1] + dy)));
                set(&mut raw, "width", number(dx.abs()));
                set(&mut raw, "height", number(dy.abs()))
            }
        }
        self.put(vec![raw], cx);
    }

    fn release(&mut self, cx: &mut Context<Self>) {
        if let Act::Draw(id, from) = std::mem::replace(&mut self.act, Act::Idle)
            && let Some(element) = self.find(&id, cx)
            && element.kind != Kind::Pen
        {
            if element.width.max(element.height) * self.lens.zoom < 6. {
                let reach = match element.kind {
                    Kind::Arrow | Kind::Line => [160., 0.],
                    _ => [160., 100.],
                };
                self.stretch(
                    &id,
                    from,
                    [from[0] + reach[0], from[1] + reach[1]],
                    false,
                    cx,
                )
            }
            self.tool = Tool::Choose;
            self.chosen = HashSet::from([id])
        }
        self.finish();
        cx.notify()
    }

    fn wheel(&mut self, e: &ScrollEvent, cx: &mut Context<Self>) {
        let by = match e.delta {
            ScrollDelta::Pixels(by) => by,
            ScrollDelta::Lines(by) => point(px(by.x * 40.), px(by.y * 40.)),
        };
        let (x, y) = match e.modifiers.shift {
            true => (f64::from(by.x + by.y), 0.),
            false => (f64::from(by.x), f64::from(by.y)),
        };
        if e.modifiers.control {
            let at = e.position - self.area.get().origin;
            self.lens
                .zoom_at(at, self.lens.zoom * (1.0015f64).powf(y * 1.5))
        } else {
            self.lens.corner[0] -= x / self.lens.zoom;
            self.lens.corner[1] -= y / self.lens.zoom
        }
        cx.notify()
    }

    fn zoom(&mut self, zoom: f64, cx: &mut Context<Self>) {
        let room = self.area.get().size;
        self.lens
            .zoom_at(point(room.width / 2., room.height / 2.), zoom);
        cx.notify()
    }

    fn see_all(&mut self, cx: &mut Context<Self>) {
        let Some([l, t, r, b]) = surround(&self.shown(cx)) else {
            self.lens = Lens::default();
            return cx.notify();
        };
        let room = self.area.get().size;
        let (width, height) = (f64::from(room.width), f64::from(room.height));
        let zoom = ((width - 80.) / (r - l).max(1.)).min((height - 80.) / (b - t).max(1.));
        let zoom = zoom.clamp(0.1, 1.);
        self.lens = Lens {
            zoom,
            corner: [
                (l + r) / 2. - width / 2. / zoom,
                (t + b) / 2. - height / 2. / zoom,
            ],
        };
        cx.notify()
    }

    fn key_down(&mut self, e: &KeyDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        let mods = e.keystroke.modifiers;
        let key = e.keystroke.key.as_str();
        if self.typing.is_some() {
            return;
        }
        let plain = !(mods.control || mods.alt || mods.platform);
        let nudge = if mods.shift { 10. } else { 1. };
        match key {
            "z" if mods.control => self.travel(!mods.shift, cx),
            "y" if mods.control => self.travel(false, cx),
            "c" if mods.control && !mods.shift => self.copy(cx),
            "x" if mods.control => {
                self.copy(cx);
                self.delete(cx)
            }
            "v" if mods.control => self.paste(w, cx),
            "d" if mods.control => self.duplicate(cx),
            "[" if mods.control => self.send_back(cx),
            "a" if mods.control => {
                self.tool = Tool::Choose;
                self.chosen = self.shown(cx).iter().map(|e| e.id.clone()).collect()
            }
            "delete" | "backspace" if plain => self.delete(cx),
            "enter" if plain => self.by_key(w, cx),
            "escape" if plain && !self.chosen.is_empty() => self.chosen.clear(),
            "escape" if plain && self.tool != Tool::Choose => self.tool = Tool::Choose,
            "left" if plain => self.push([-nudge, 0.], cx),
            "right" if plain => self.push([nudge, 0.], cx),
            "up" if plain => self.push([0., -nudge], cx),
            "down" if plain => self.push([0., nudge], cx),
            "+" | "=" if !mods.alt => self.zoom(self.lens.zoom * 1.25, cx),
            "-" if !mods.alt => self.zoom(self.lens.zoom / 1.25, cx),
            key => match TOOLS
                .iter()
                .find(|tool| plain && !mods.shift && tool.1 == key)
            {
                Some((tool, ..)) => self.take(*tool, w, cx),
                None => return,
            },
        }
        cx.notify();
        cx.stop_propagation()
    }

    fn push(&mut self, [dx, dy]: Spot, cx: &mut Context<Self>) {
        let carried = self.carried(cx);
        let mut chosen = self.shown(cx);
        chosen.retain(|element| carried.contains(&element.id));
        if chosen.is_empty() {
            let step = 40. / self.lens.zoom;
            self.lens.corner[0] += dx.signum() * step * (dx != 0.) as u8 as f64;
            self.lens.corner[1] += dy.signum() * step * (dy != 0.) as u8 as f64;
            return;
        }
        let raws = chosen
            .iter()
            .map(|element| shift(element, dx, dy))
            .collect();
        self.apply(raws, cx);
    }

    fn by_key(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let [x, y] = self.centre();
        match self.tool {
            Tool::Draw(Kind::Text) => self.write(None, [x - 64., y], w, cx),
            Tool::Draw(Kind::Pen) | Tool::Hand | Tool::Erase => {}
            Tool::Draw(kind) => {
                let from = [x - 80., y - 50.];
                let raw = self.fresh(kind, from, cx);
                let id = raw["id"].as_str().unwrap().to_owned();
                if self.put(vec![raw], cx) {
                    self.act = Act::Draw(id, from);
                    self.release(cx)
                }
            }
            Tool::Choose => {
                if let [only] = &self.selected(cx)[..]
                    && only.kind == Kind::Text
                {
                    self.write(Some(only.id.clone()), [only.x, only.y], w, cx)
                }
            }
        }
    }

    fn toolbar(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let one =
            |id: &'static str, image: IconName, label: &'static str, tip: String, on: bool| {
                Button::new(id)
                    .ghost()
                    .w(px(SWATCH))
                    .h(px(TARGET))
                    .px(px(0.))
                    .selected(on)
                    .when(on, |b| b.border_2().border_color(rgb(INK)))
                    .tooltip(tip.clone())
                    .accessibility_label(match on {
                        true => format!("{tip}, đang dùng"),
                        false => tip,
                    })
                    .child(
                        col()
                            .items_center()
                            .gap(px(2.))
                            .child(icon(image))
                            .child(caption(label, TIME, INK)),
                    )
            };
        let tools = TOOLS.into_iter().map(|(tool, key, image, label, about)| {
            let tip = format!("{about} ({})", key.to_uppercase());
            one(label, image, label, tip, self.tool == tool).on_click(cx.listener(
                move |s, _, w, cx| {
                    s.take(tool, w, cx);
                    w.focus(&s.focus, cx)
                },
            ))
        });
        let tools: Vec<_> = tools.collect();
        let picture = "Chèn ảnh PNG, JPEG hoặc WebP, tối đa 1 MB";
        row()
            .id("tools")
            .role(gpui::Role::Toolbar)
            .aria_label("Công cụ vẽ")
            .flex_shrink_0()
            .w_full()
            .flex_wrap()
            .gap(px(2.))
            .px(px(M))
            .py(px(XS))
            .children(tools)
            .child(
                one("picture", IconName::Image, "Ảnh", picture.into(), false)
                    .on_click(cx.listener(|s, _, w, cx| s.browse(w, cx))),
            )
    }

    fn swatch(
        &self,
        id: (&'static str, usize),
        color: &'static str,
        tip: String,
        on: bool,
    ) -> Button {
        let face = div()
            .size(px(XL))
            .rounded(px(XS))
            .border_1()
            .border_color(rgb(BORDER))
            .when_some(ink::ink(Some(color), 1.), |d, color| d.bg(color))
            .when(color == "transparent", |d| {
                d.flex()
                    .items_center()
                    .justify_center()
                    .child(icon(IconName::X).size(px(L)))
            });
        Button::new(id)
            .ghost()
            .size(px(MARK))
            .p(px(0.))
            .when(on, |b| b.border_2().border_color(rgb(INK)))
            .tooltip(tip.clone())
            .accessibility_label(match on {
                true => format!("{tip}, đang chọn"),
                false => tip,
            })
            .child(face)
    }

    fn styles(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let chosen = self.selected(cx);
        let look = chosen.first();
        let stroke = look
            .and_then(|e| e.word("strokeColor"))
            .unwrap_or(self.style.stroke);
        let fill = look
            .and_then(|e| e.word("backgroundColor"))
            .unwrap_or(self.style.fill);
        let width = look
            .and_then(|e| e.amount("strokeWidth"))
            .unwrap_or(self.style.width);
        let dash = look
            .and_then(|e| e.word("strokeStyle"))
            .unwrap_or(self.style.dash);
        let kind = match (look, self.tool) {
            (Some(element), _) => Some(element.kind),
            (None, Tool::Draw(kind)) => Some(kind),
            _ => None,
        };
        let shaped = matches!(
            kind,
            None | Some(Kind::Rectangle | Kind::Diamond | Kind::Ellipse | Kind::Line)
        );
        let lined = kind != Some(Kind::Text);
        let group = |label: &'static str| {
            row()
                .id(label)
                .role(gpui::Role::Group)
                .aria_label(label)
                .gap(px(2.))
                .flex_wrap()
                .min_w_0()
                .child(caption(label, SMALL, DIM).pr(px(XS)))
        };
        let strokes: Vec<_> = STROKES
            .into_iter()
            .enumerate()
            .map(|(at, (color, label))| {
                let tip = format!("Màu nét {}", label.to_lowercase());
                self.swatch(("stroke", at), color, tip, stroke == color)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.restyle(
                            |style| style.stroke = color,
                            "strokeColor",
                            color.into(),
                            cx,
                        )
                    }))
            })
            .collect();
        let fills: Vec<_> = FILLS
            .into_iter()
            .enumerate()
            .map(|(at, (color, label))| {
                let tip = match at {
                    0 => label.to_owned(),
                    _ => format!("Nền {}", label.to_lowercase()),
                };
                self.swatch(("fill", at), color, tip, fill == color)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.restyle(
                            |style| style.fill = color,
                            "backgroundColor",
                            color.into(),
                            cx,
                        )
                    }))
            })
            .collect();
        let word = |id: (&'static str, usize), label: &'static str, about: &str, on: bool| {
            Button::new(id)
                .ghost()
                .h(px(MARK))
                .px(px(S))
                .label(label)
                .selected(on)
                .when(on, |b| b.border_2().border_color(rgb(INK)))
                .accessibility_label(format!(
                    "{about} {}{}",
                    label.to_lowercase(),
                    if on { ", đang chọn" } else { "" }
                ))
        };
        let widths: Vec<_> = WIDTHS
            .into_iter()
            .enumerate()
            .map(|(at, (size, label))| {
                word(("width", at), label, "Nét", width == size).on_click(cx.listener(
                    move |s, _, _, cx| {
                        s.restyle(|style| style.width = size, "strokeWidth", number(size), cx)
                    },
                ))
            })
            .collect();
        let dashes: Vec<_> = DASHES
            .into_iter()
            .enumerate()
            .map(|(at, (key, label))| {
                word(("dash", at), label, "Nét", dash == key).on_click(cx.listener(
                    move |s, _, _, cx| {
                        s.restyle(|style| style.dash = key, "strokeStyle", key.into(), cx)
                    },
                ))
            })
            .collect();
        row()
            .flex_shrink_0()
            .w_full()
            .flex_wrap()
            .gap_x(px(L))
            .px(px(M))
            .pb(px(XS))
            .border_b_1()
            .border_color(rgb(LINE))
            .child(group("Màu").children(strokes))
            .child(
                group("Nền").children(
                    fills
                        .into_iter()
                        .map(|fill| fill.off(!shaped).when(!shaped, |fill| fill.opacity(0.35))),
                ),
            )
            .child(
                group("Nét").children(widths.into_iter().chain(dashes).map(|one| one.off(!lined))),
            )
    }

    fn footer(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let chosen = self.chosen.len();
        let button = |id: &'static str, image: IconName, label: &'static str, tip: &'static str| {
            Button::new(id)
                .ghost()
                .h(px(MARK))
                .px(px(S))
                .icon(icon(image))
                .label(label)
                .accessibility_label(tip)
                .tooltip(tip)
        };
        row()
            .flex_shrink_0()
            .w_full()
            .flex_wrap()
            .gap(px(2.))
            .px(px(M))
            .py(px(XS))
            .border_t_1()
            .border_color(rgb(LINE))
            .child(
                button("undo", IconName::Undo2, "Hoàn tác", "Hoàn tác (Ctrl+Z)")
                    .off(self.undo.is_empty())
                    .on_click(cx.listener(|s, _, _, cx| s.travel(true, cx))),
            )
            .child(
                button("redo", IconName::Redo2, "Làm lại", "Làm lại (Ctrl+Y)")
                    .off(self.redo.is_empty())
                    .on_click(cx.listener(|s, _, _, cx| s.travel(false, cx))),
            )
            .when(
                chosen == 1
                    && self
                        .selected(cx)
                        .first()
                        .is_some_and(|item| item.kind == Kind::Text),
                |d| {
                    d.child(
                        button("edit-text", IconName::Pencil, "Sửa chữ", "Sửa chữ (Enter)")
                            .on_click(cx.listener(|s, _, w, cx| {
                                s.tool = Tool::Choose;
                                s.by_key(w, cx)
                            })),
                    )
                },
            )
            .when(chosen > 0, |d| {
                d.child(
                    button(
                        "send-back",
                        IconName::ArrowDown,
                        "Ra sau",
                        "Đưa xuống lớp cuối (Ctrl+[)",
                    )
                    .on_click(cx.listener(|s, _, _, cx| s.send_back(cx))),
                )
                .child(
                    button("double", IconName::Copy, "Nhân đôi", "Nhân đôi (Ctrl+D)")
                        .on_click(cx.listener(|s, _, _, cx| s.duplicate(cx))),
                )
                .child(
                    button(
                        "delete",
                        IconName::Trash,
                        "Xóa",
                        "Xóa đối tượng đã chọn (Delete)",
                    )
                    .on_click(cx.listener(|s, _, _, cx| s.delete(cx))),
                )
            })
            .child(div().flex_1())
            .child(
                tool("smaller", IconName::Minus, "Thu nhỏ (-)")
                    .size(px(MARK))
                    .on_click(cx.listener(|s, _, _, cx| s.zoom(s.lens.zoom / 1.25, cx))),
            )
            .child(
                Button::new("actual")
                    .ghost()
                    .h(px(MARK))
                    .w(px(ENTRY))
                    .label(format!("{:.0}%", self.lens.zoom * 100.))
                    .tooltip("Về cỡ 100%")
                    .on_click(cx.listener(|s, _, _, cx| s.zoom(1., cx))),
            )
            .child(
                tool("bigger", IconName::Plus, "Phóng to (+)")
                    .size(px(MARK))
                    .on_click(cx.listener(|s, _, _, cx| s.zoom(s.lens.zoom * 1.25, cx))),
            )
            .child(
                button(
                    "all",
                    IconName::Scan,
                    "Xem hết",
                    "Thu phóng để thấy mọi đối tượng",
                )
                .on_click(cx.listener(|s, _, _, cx| s.see_all(cx))),
            )
    }

    fn surface(
        &self,
        shown: &[Arc<Element>],
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let sheet = &self.workspace.read(cx).voice.talk.sheet;
        let needed = shown.iter().filter_map(|element| element.word("fileId"));
        let needed: Vec<_> = needed
            .filter_map(|id| sheet.pictures.get(id).cloned())
            .collect();
        let cursors: Vec<_> = sheet
            .cursors
            .iter()
            .map(|(from, cursor)| (cursor.point, cursor.name.clone(), tint(from)))
            .collect();
        let images: HashMap<String, Arc<RenderImage>> = needed
            .into_iter()
            .filter_map(|picture| {
                let image = picture.image.clone().use_render_image(w, cx)?;
                Some((picture.id.clone(), image))
            })
            .collect();
        let hidden = self.typing.as_ref().and_then(|typing| typing.id.clone());
        let mut elements: Vec<_> = shown
            .iter()
            .filter(|element| Some(&element.id) != hidden.as_ref())
            .cloned()
            .collect();
        if let Some(typing) = &self.typing {
            let value = typing.field.read(cx).value();
            let text = value.trim_end();
            if !text.is_empty() {
                let raw = if let Some(old) = hidden.as_ref().and_then(|id| self.find(id, cx)) {
                    let mut raw = old.raw.clone();
                    self.rewrite(
                        &mut raw,
                        text,
                        old.amount("fontSize").unwrap_or(FONT_SIZE),
                        w,
                    );
                    raw
                } else {
                    self.written(text, typing.at, w, cx)
                };
                if let Some(preview) = Element::read(Value::Object(raw)) {
                    elements.push(Arc::new(preview));
                }
            }
        }
        let chosen: Vec<_> = elements
            .iter()
            .filter(|element| self.chosen.contains(&element.id))
            .cloned()
            .collect();
        let handles = matches!(&chosen[..], [only] if only.amount("angle").unwrap_or(0.) == 0.);
        let around = surround(&chosen);
        let sweep = match self.act {
            Act::Sweep(from, to) => Some((from, to)),
            _ => None,
        };
        let (lens, area) = (self.lens, self.area.clone());
        canvas(
            move |bounds, _, _| area.set(bounds),
            move |bounds, _, w, cx| {
                w.with_content_mask(Some(gpui::ContentMask { bounds }), |w| {
                    for element in &elements {
                        ink::paint(element, lens, bounds, &images, w, cx)
                    }
                    if let Some(around) = around {
                        ink::select(around, lens, bounds, handles, w)
                    }
                    if let Some((from, to)) = sweep {
                        let corner = |at| bounds.origin + lens.outward(at);
                        let (from, to) = (corner(from), corner(to));
                        let around = Bounds::from_corners(from.min(&to), from.max(&to));
                        let quad = gpui::fill(around, gpui::rgba(0x17171714));
                        w.paint_quad(quad.border_widths(px(1.)).border_color(gpui::rgb(INK)))
                    }
                    for (point, name, color) in &cursors {
                        let at = bounds.origin + lens.outward(*point);
                        ink::cursor(at, name, *color, w, cx)
                    }
                })
            },
        )
        .size_full()
    }

    fn watch(&mut self, cx: &mut Context<Self>) {
        if self.sweep.is_some() || self.workspace.read(cx).voice.talk.sheet.cursors.is_empty() {
            return;
        }
        self.sweep = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SWEEP).await;
            this.update(cx, |s, cx| {
                s.sweep = None;
                s.workspace.update(cx, |s, _| s.sweep_cursors());
                cx.notify()
            })
            .ok();
        }))
    }
}

const SWATCH: f32 = 50.;

impl Render for Board {
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.watch(cx);
        let shown = self.shown(cx);
        let surface = self.surface(&shown, w, cx);
        let pointer = match self.tool {
            Tool::Choose => CursorStyle::Arrow,
            Tool::Hand => CursorStyle::OpenHand,
            Tool::Draw(Kind::Text) => CursorStyle::IBeam,
            _ => CursorStyle::Crosshair,
        };
        let about = match shown.len() {
            0 => "Bảng trắng đang trống".to_owned(),
            count => format!("Bảng trắng có {count} đối tượng"),
        };
        let typing = self.typing.as_ref().map(|typing| {
            let at = self.lens.outward(typing.at);
            let room = self.area.get().size;
            let left = at.x.min(room.width - px(FORM)).max(px(S));
            let above = at.y > room.height / 2.;
            let at_y = at.y.clamp(px(0.), room.height);
            let old = typing.id.as_ref().and_then(|id| self.find(id, cx));
            let font_size = old.and_then(|old| old.amount("fontSize"));
            let text = typing.field.read(cx).value();
            let (_, _, tall) = measure(text.trim_end(), font_size.unwrap_or(FONT_SIZE), w);
            let below = at_y + px((tall * self.lens.zoom) as f32 + S);
            col()
                .absolute()
                .left(left)
                .when(above, |d| d.bottom(room.height - at_y + px(S)))
                .when(!above, |d| d.top(below))
                .capture_action(cx.listener(|s, action: &Enter, w, cx| {
                    if action.secondary
                        && s.typing
                            .as_ref()
                            .is_some_and(|t| !t.field.read(cx).is_composing())
                    {
                        cx.stop_propagation();
                        s.settle(w, cx);
                    }
                }))
                .capture_action(cx.listener(|s, _: &Escape, w, cx| {
                    if s.typing
                        .as_ref()
                        .is_some_and(|t| !t.field.read(cx).is_composing())
                    {
                        cx.stop_propagation();
                        s.cancel_text(w, cx);
                    }
                }))
                .w(px(FORM - L))
                .p(px(S))
                .gap(px(XS))
                .rounded(px(RADIUS))
                .border_2()
                .border_color(rgb(INK))
                .bg(rgb(PAPER))
                .occlude()
                .child(edit::area(
                    &typing.field,
                    Textarea::new(&typing.field).aria_label("Chữ trên bảng"),
                ))
                .child(
                    row()
                        .justify_between()
                        .child(
                            Button::new("cancel-text")
                                .h(px(MARK))
                                .label("Hủy (Esc)")
                                .on_click(cx.listener(|s, _, w, cx| s.cancel_text(w, cx))),
                        )
                        .child(
                            Button::new("keep-text")
                                .primary()
                                .h(px(MARK))
                                .label("Xong (Ctrl+Enter)")
                                .on_click(cx.listener(|s, _, w, cx| s.settle(w, cx))),
                        ),
                )
        });
        let held = !matches!(self.act, Act::Idle);
        let room = self.area.get().size;
        let away = !shown.is_empty()
            && !held
            && room.width > px(0.)
            && !shown.iter().any(|element| {
                let [l, t, r, b] = element.bounds();
                let (from, to) = (self.lens.outward([l, t]), self.lens.outward([r, b]));
                to.x > px(0.) && to.y > px(0.) && from.x < room.width && from.y < room.height
            });
        let edit_text = if !held && self.typing.is_none() {
            match &self.selected(cx)[..] {
                [text] if text.kind == Kind::Text => Some(self.lens.outward([text.x, text.y])),
                _ => None,
            }
        } else {
            None
        };
        col()
            .id("board")
            .size_full()
            .font_family(FONT)
            .bg(rgb(PAPER))
            .on_key_down(cx.listener(Self::key_down))
            .child(self.toolbar(cx))
            .child(self.styles(cx))
            .children(self.fault.map(|fault| {
                div()
                    .flex_shrink_0()
                    .w_full()
                    .px(px(M))
                    .py(px(S))
                    .child(alert(fault.into()))
            }))
            .child(
                div()
                    .id("sheet")
                    .role(gpui::Role::Canvas)
                    .aria_label(about)
                    .track_focus(&self.focus)
                    .tab_index(0)
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .w_full()
                    .overflow_hidden()
                    .cursor(pointer)
                    .border_2()
                    .border_color(rgb(PAPER))
                    .focus_visible(|d| d.border_color(rgb(INK)))
                    .on_mouse_down(MouseButton::Left, cx.listener(Self::press))
                    .on_mouse_down(MouseButton::Middle, cx.listener(Self::press))
                    .on_mouse_move(cx.listener(|s, e, _, cx| s.drag(e, cx)))
                    .on_mouse_up(
                        MouseButton::Left,
                        cx.listener(|s, _: &MouseUpEvent, _, cx| s.release(cx)),
                    )
                    .on_mouse_up(
                        MouseButton::Middle,
                        cx.listener(|s, _: &MouseUpEvent, _, cx| s.release(cx)),
                    )
                    .when(held, |d| {
                        d.on_mouse_up_out(
                            MouseButton::Left,
                            cx.listener(|s, _: &MouseUpEvent, _, cx| s.release(cx)),
                        )
                    })
                    .on_hover(cx.listener(|s, over: &bool, _, cx| {
                        if !over {
                            s.workspace.update(cx, |s, _| s.aim(None))
                        }
                    }))
                    .on_scroll(cx.listener(|s, e, _, cx| s.wheel(e, cx)))
                    .on_drop(cx.listener(|s, paths: &ExternalPaths, w, cx| {
                        s.load(paths.paths().to_vec(), w, cx)
                    }))
                    .child(surface)
                    .when_some(
                        if self.tool == Tool::Draw(Kind::Text) && self.typing.is_none() {
                            Some("Bấm vào bảng để đặt chữ · Enter để đặt ở giữa")
                        } else {
                            self.text_status
                        },
                        |d, status| {
                            d.child(
                                div()
                                    .absolute()
                                    .top(px(M))
                                    .left(px(L))
                                    .px(px(S))
                                    .py(px(XS))
                                    .bg(rgb(PAPER))
                                    .rounded(px(RADIUS))
                                    .child(
                                        LiveRegion::new("text-status", status).text_size(px(LABEL)),
                                    ),
                            )
                        },
                    )
                    .when_some(edit_text, |d, at| {
                        let room = self.area.get().size;
                        d.child(
                            div()
                                .absolute()
                                .left(at.x.clamp(px(S), (room.width - px(160.)).max(px(S))))
                                .top(
                                    (at.y - px(TARGET + L))
                                        .clamp(px(S), (room.height - px(TARGET)).max(px(S))),
                                )
                                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                .child(
                                    Button::new("edit-text-near")
                                        .h(px(TARGET))
                                        .icon(icon(IconName::Pencil))
                                        .label("Sửa chữ (Enter)")
                                        .on_click(cx.listener(|s, _, w, cx| s.by_key(w, cx))),
                                ),
                        )
                    })
                    .when(shown.is_empty() && self.typing.is_none(), |d| {
                        d.child(
                            col()
                                .absolute()
                                .inset_0()
                                .items_center()
                                .justify_center()
                                .gap(px(XS))
                                .child(strong(
                                    match self.tool {
                                        Tool::Draw(_) => "Vẽ bất kỳ đâu trên bảng",
                                        _ => "Bảng đang trống. Chọn Bút hoặc một hình để vẽ",
                                    },
                                    LABEL,
                                ))
                                .child(caption(
                                    "Mọi người trong phòng thoại thấy ngay những gì bạn vẽ.",
                                    SMALL,
                                    DIM,
                                )),
                        )
                    })
                    .when(away, |d| {
                        d.child(
                            row()
                                .absolute()
                                .inset_0()
                                .items_center()
                                .justify_center()
                                .child(
                                    Button::new("come-back")
                                        .h(px(TARGET))
                                        .icon(icon(IconName::Scan))
                                        .label("Hình nằm ngoài màn hình · Xem hết")
                                        .on_mouse_down(MouseButton::Left, |_, _, cx| {
                                            cx.stop_propagation()
                                        })
                                        .on_click(cx.listener(|s, _, _, cx| s.see_all(cx))),
                                ),
                        )
                    })
                    .children(typing),
            )
            .child(self.footer(cx))
    }
}

impl Workspace {
    fn can_draw(&self) -> bool {
        self.voice.allowed && self.connected()
    }

    fn aim(&mut self, point: Option<Spot>) {
        if self.can_draw()
            && let Some(say) = self.voice.talk.sheet.aim(point)
        {
            self.voice.line.order(Order::Say(say))
        }
    }

    pub fn sweep_cursors(&mut self) {
        let members = &self.voice.members;
        let present = |from: &str| members.iter().any(|member| member.identity == from);
        self.voice.talk.sheet.sweep(present)
    }

    pub fn showing_board(&self) -> bool {
        self.voice.board_open
            && (self.wide || !self.voice.panel)
            && matches!(self.place, Place::Room(id) if self.voice.call.is_in(id))
    }

    pub fn toggle_board(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(room) = self.voice.call.room() else {
            return;
        };
        if self.showing_board() {
            self.voice.board_open = false;
            self.aim(None);
            w.focus(&self.voice.board_focus, cx);
            return cx.notify();
        }
        if self.voice.talk.sheet.starter.is_none() && !self.can_draw() {
            return;
        }
        let name = self
            .data
            .as_ref()
            .map(|data| data.profile.full_name.clone());
        let name = talk::cut(&name.unwrap_or_default());
        if let Some(say) = self.voice.talk.sheet.start(name) {
            self.voice.line.order(Order::Say(say))
        }
        if !self.wide {
            self.voice.panel = false
        }
        if !self.wide || self.voice.panel {
            self.members = false
        }
        if self.place != Place::Room(room) {
            self.open(Place::Room(room), w, cx)
        }
        self.voice.board_open = true;
        let workspace = cx.entity();
        let board = self
            .voice
            .board
            .get_or_insert_with(|| cx.new(|cx| Board::new(workspace, cx)));
        board.update(cx, |board, _| board.text_status = None);
        let focus = board.read(cx).focus.clone();
        w.focus(&focus, cx);
        cx.notify()
    }

    pub fn board_toggle(&self, cx: &mut Context<Self>) -> Button {
        let on = self.showing_board();
        let tip = match (on, &self.voice.talk.sheet.starter) {
            (true, _) => "Ẩn bảng trắng, giữ nội dung trong phòng",
            (_, None) => "Mở bảng trắng và mời mọi người cùng vẽ",
            (_, Some(_)) => "Vào bảng trắng đang mở của phòng",
        };
        Button::new("board-toggle")
            .ghost()
            .when(!on || self.wide, |b| b.icon(icon(IconName::Presentation)))
            .h(px(AIR))
            .px(px(S))
            .label(match (on, self.wide) {
                (true, _) => "Ẩn bảng",
                (_, true) if self.voice.talk.sheet.starter.is_some() => "Mở lại bảng",
                (_, true) => "Bảng trắng",
                _ => "Bảng",
            })
            .accessibility_label(tip)
            .tooltip(tip)
            .track_focus(&self.voice.board_focus)
            .when(on, |b| b.border_2().border_color(rgb(INK)).bg(rgb(PICK)))
            .on_click(cx.listener(|s, _, w, cx| s.toggle_board(w, cx)))
    }

    pub fn board_invite(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let name = self.voice.talk.sheet.invitation.clone()?;
        Some(
            row()
                .id("board-invite")
                .role(gpui::Role::Region)
                .aria_label("Lời mời bảng trắng")
                .flex_shrink_0()
                .w_full()
                .gap(px(M))
                .px(px(L))
                .py(px(S))
                .border_t_1()
                .border_color(rgb(LINE))
                .bg(rgb(PAPER))
                .child(icon(IconName::Presentation))
                .child(
                    LiveRegion::new(
                        "invitation",
                        format!("{name} mời bạn cùng vẽ trên bảng trắng."),
                    )
                    .flex_1()
                    .min_w_0()
                    .text_size(px(LABEL)),
                )
                .child(
                    Button::new("join-board")
                        .primary()
                        .h(px(AIR))
                        .label("Vào bảng trắng")
                        .on_click(cx.listener(|s, _, w, cx| s.toggle_board(w, cx))),
                )
                .child(
                    Button::new("skip-board")
                        .h(px(AIR))
                        .label("Bỏ qua")
                        .tooltip("Vẫn vào được sau bằng nút Bảng trắng trong phòng")
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.voice.talk.sheet.invitation = None;
                            cx.notify()
                        })),
                ),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn element(kind: &str, more: Value) -> Element {
        let mut raw = json!({
            "id": "a", "type": kind, "version": 1, "versionNonce": 1, "isDeleted": false,
            "x": 10, "y": 20, "width": 100, "height": 50
        });
        let more = more.as_object().unwrap().clone();
        raw.as_object_mut().unwrap().extend(more);
        Element::read(raw).unwrap()
    }

    fn read(raw: Raw) -> Element {
        Element::read(Value::Object(raw)).unwrap()
    }

    #[test]
    fn resizing_keeps_the_opposite_corner_still() {
        let shape = element("rectangle", json!({}));
        let bigger = read(resize(&shape, [210., 120.], [true, true]));
        assert_eq!(bigger.bounds(), [10., 20., 210., 120.]);
        let smaller = read(resize(&shape, [60., 45.], [false, false]));
        assert_eq!(smaller.bounds(), [60., 45., 110., 70.]);
        let crossed = read(resize(&shape, [-50., -50.], [true, true]));
        assert_eq!(crossed.bounds(), [10., 20., 14., 24.]);
        let line = element("line", json!({"points": [[0, 0], [-100, 50]]}));
        let wider = read(resize(&line, [110., 70.], [true, true]));
        assert_eq!(wider.bounds(), [-90., 20., 110., 70.]);
    }

    #[test]
    fn windows_clipboard_bitmap_becomes_a_board_png() {
        let mut bmp = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(7, 4)
            .write_to(&mut bmp, image::ImageFormat::Bmp)
            .unwrap();
        let png = clipboard_png(bmp.get_ref()).unwrap();
        assert_eq!(image::load_from_memory(&png).unwrap().width(), 7);
        assert!(Picture::new(png).is_some());
        assert!(clipboard_png(b"BM").is_none());
    }

    #[test]
    fn pictures_and_text_keep_their_shape() {
        let photo = element("image", json!({"fileId": "f"}));
        let bigger = read(resize(&photo, [210., 120.], [true, true]));
        assert_eq!((bigger.width, bigger.height), (200., 100.));
        let words = element("text", json!({"fontSize": 20, "text": "chào"}));
        let bigger = read(resize(&words, [210., 120.], [true, true]));
        assert_eq!(bigger.amount("fontSize"), Some(40.));
    }

    #[test]
    fn embedded_pages_and_pictures_without_bytes_are_refused() {
        let clip = |elements: Value, files: Value| {
            let whole = json!({"type": CLIPBOARD, "elements": elements, "files": files});
            pasted(&whole.to_string())
        };
        let shape = || Value::Object(element("rectangle", json!({})).raw);
        assert!(pasted("chào").is_none());
        assert!(
            matches!(clip(json!([shape()]), json!({})), Some(Ok((raws, _))) if raws.len() == 1)
        );
        let mut page = shape();
        page["type"] = json!("iframe");
        assert!(matches!(
            clip(json!([shape(), page]), json!({})),
            Some(Err(_))
        ));
        let broken = json!({"f": {"id": "f", "mimeType": "image/gif"}});
        assert!(matches!(clip(json!([shape()]), broken), Some(Err(_))));
    }

    #[test]
    fn copies_get_their_own_names_and_keep_their_label() {
        let shape = element(
            "rectangle",
            json!({"boundElements": [{"type": "text", "id": "b"}], "groupIds": ["g"]}),
        );
        let label = element(
            "text",
            json!({"id": "b", "containerId": "a", "groupIds": ["g"]}),
        );
        let copies = renewed(vec![shape.raw, label.raw], [5., 0.]);
        assert_ne!(copies[0]["id"], "a");
        assert_eq!(copies[0]["boundElements"][0]["id"], copies[1]["id"]);
        assert_eq!(copies[1]["containerId"], copies[0]["id"]);
        assert_eq!(copies[0]["groupIds"], copies[1]["groupIds"]);
        assert_ne!(copies[0]["groupIds"][0], "g");
        assert_eq!(copies[0]["x"], 15);
    }
}
