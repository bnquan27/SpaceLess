use std::{collections::HashMap, sync::Arc};

use gpui::{
    App, Bounds, Corners, Hsla, LineCap, LineJoin, PathBuilder, PathStyle, Pixels, Point,
    RenderImage, StrokeOptions, TextAlign, TextRun, Window, font, point, px, size,
};

use crate::{
    design::{FONT, INK, PAPER, SMALL},
    voice::sheet::{Element, Kind},
};

pub type Spot = [f64; 2];

pub const LEADING: f64 = 1.25;
const COLUMN: f64 = 18.;

#[derive(Clone, Copy, Debug)]
pub struct Lens {
    pub corner: Spot,
    pub zoom: f64,
}

impl Default for Lens {
    fn default() -> Self {
        Self {
            corner: [0.; 2],
            zoom: 1.,
        }
    }
}

impl Lens {
    pub fn inward(&self, at: Point<Pixels>) -> Spot {
        let [x, y] = self.corner;
        [
            x + f64::from(at.x) / self.zoom,
            y + f64::from(at.y) / self.zoom,
        ]
    }

    pub fn outward(&self, [x, y]: Spot) -> Point<Pixels> {
        let place = |value: f64, corner: f64| px(((value - corner) * self.zoom) as f32);
        point(place(x, self.corner[0]), place(y, self.corner[1]))
    }

    pub fn zoom_at(&mut self, at: Point<Pixels>, zoom: f64) {
        let [x, y] = self.inward(at);
        self.zoom = zoom.clamp(0.1, 8.);
        self.corner = [
            x - f64::from(at.x) / self.zoom,
            y - f64::from(at.y) / self.zoom,
        ]
    }
}

pub fn surround(elements: &[Arc<Element>]) -> Option<[f64; 4]> {
    let all = elements.iter().map(|element| element.bounds());
    all.reduce(|[a, b, c, d], [e, f, g, h]| [a.min(e), b.min(f), c.max(g), d.max(h)])
}

fn turned([x, y]: Spot, [cx, cy]: Spot, angle: f64) -> Spot {
    let (sin, cos) = angle.sin_cos();
    let (dx, dy) = (x - cx, y - cy);
    [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]
}

fn middle([left, top, right, bottom]: [f64; 4]) -> Spot {
    [(left + right) / 2., (top + bottom) / 2.]
}

fn angle(element: &Element) -> f64 {
    element.amount("angle").unwrap_or(0.)
}

fn smooth(points: &[Spot]) -> Vec<Spot> {
    let last = points.len() - 1;
    let mut curve = vec![points[0]];
    for at in 0..last {
        let [a, b, c, d] =
            [at.saturating_sub(1), at, at + 1, (at + 2).min(last)].map(|at| points[at]);
        for step in 1..=12 {
            let t = step as f64 / 12.;
            curve.push([0, 1].map(|axis| {
                let [a, b, c, d] = [a, b, c, d].map(|point| point[axis]);
                0.5 * (2. * b
                    + (c - a) * t
                    + (2. * a - 5. * b + 4. * c - d) * t * t
                    + (3. * b - a - 3. * c + d) * t * t * t)
            }))
        }
    }
    curve
}

pub fn outline(element: &Element) -> (Vec<Spot>, bool) {
    let (x, y, w, h) = (element.x, element.y, element.width, element.height);
    let round = element.raw.get("roundness").filter(|r| !r.is_null());
    let arc = |cx: f64, cy: f64, rx: f64, ry: f64, from: f64, to: f64, steps: usize| {
        (0..=steps).map(move |step| {
            let at = from + (to - from) * step as f64 / steps as f64;
            [cx + rx * at.cos(), cy + ry * at.sin()]
        })
    };
    let quarter = std::f64::consts::FRAC_PI_2;
    let line = match element.kind {
        Kind::Arrow | Kind::Line | Kind::Pen => {
            let points: Vec<_> = element.points.iter().map(|[a, b]| [x + a, y + b]).collect();
            let closed = points.len() > 2 && points.first() == points.last();
            let line = match round.is_some() && points.len() > 2 {
                true => smooth(&points),
                false => points,
            };
            return (line, closed);
        }
        Kind::Ellipse => {
            arc(x + w / 2., y + h / 2., w / 2., h / 2., 0., quarter * 4., 64).collect()
        }
        Kind::Diamond => vec![
            [x + w / 2., y],
            [x + w, y + h / 2.],
            [x + w / 2., y + h],
            [x, y + h / 2.],
        ],
        _ => {
            let radius = match (element.kind, round) {
                (Kind::Frame, _) => 8.,
                (_, Some(_)) => (w.abs().min(h.abs()) * 0.25).min(32.),
                _ => 0.,
            };
            let (r, b) = (x + w, y + h);
            match radius > 0. {
                true => [
                    (x + radius, y + radius, 2.),
                    (r - radius, y + radius, 3.),
                    (r - radius, b - radius, 0.),
                    (x + radius, b - radius, 1.),
                ]
                .into_iter()
                .flat_map(|(cx, cy, turn)| {
                    let from = quarter * turn;
                    arc(cx, cy, radius, radius, from, from + quarter, 8)
                })
                .collect(),
                false => vec![[x, y], [r, y], [r, b], [x, b]],
            }
        }
    };
    (line, true)
}

fn distance([x, y]: Spot, [ax, ay]: Spot, [bx, by]: Spot) -> f64 {
    let (dx, dy) = (bx - ax, by - ay);
    let length = dx * dx + dy * dy;
    let along = match length > 0. {
        true => (((x - ax) * dx + (y - ay) * dy) / length).clamp(0., 1.),
        false => 0.,
    };
    (x - ax - along * dx).hypot(y - ay - along * dy)
}

fn inside([x, y]: Spot, line: &[Spot]) -> bool {
    let mut within = false;
    for (at, [ax, ay]) in line.iter().enumerate() {
        let [bx, by] = line[(at + 1) % line.len()];
        if (*ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax {
            within = !within
        }
    }
    within
}

pub fn touches(element: &Element, at: Spot, reach: f64) -> bool {
    let bounds = element.bounds();
    let at = turned(at, middle(bounds), -angle(element));
    let [left, top, right, bottom] = bounds;
    let near = at[0] >= left - reach
        && at[0] <= right + reach
        && at[1] >= top - reach
        && at[1] <= bottom + reach;
    if !near || matches!(element.kind, Kind::Text | Kind::Picture) {
        return near;
    }
    let (line, closed) = outline(element);
    let edges = line.windows(2).map(|pair| distance(at, pair[0], pair[1]));
    let seam = (closed && line.len() > 2).then(|| distance(at, line[line.len() - 1], line[0]));
    let dot = (line.len() == 1).then(|| distance(at, line[0], line[0]));
    let width = element.amount("strokeWidth").unwrap_or(1.);
    let edge = edges.chain(seam).chain(dot).any(|d| d <= reach + width);
    edge || (closed && element.kind != Kind::Frame && filled(element) && inside(at, &line))
}

fn filled(element: &Element) -> bool {
    ink(element.word("backgroundColor"), 1.).is_some()
}

pub fn ink(color: Option<&str>, fade: f32) -> Option<Hsla> {
    let color = color?;
    let digits = color.strip_prefix('#').map(str::to_owned);
    let digits = match digits {
        _ if color == "transparent" => return None,
        Some(short) if short.len() == 3 => short.chars().flat_map(|c| [c, c]).collect(),
        Some(full) => full,
        None => format!("{INK:06x}"),
    };
    let value = |at: usize| u8::from_str_radix(digits.get(at..at + 2)?, 16).ok();
    let part = |at: usize| value(at).unwrap_or(0) as f32 / 255.;
    let alpha = value(6).map_or(1., |alpha| alpha as f32 / 255.) * fade;
    (alpha > 0.).then(|| {
        gpui::Rgba {
            r: part(0),
            g: part(2),
            b: part(4),
            a: alpha,
        }
        .into()
    })
}

fn trace(
    line: &[Point<Pixels>],
    width: f32,
    closed: bool,
    dash: &[f32],
    color: Hsla,
    w: &mut Window,
) {
    let Some(first) = line.first() else { return };
    let mut path = PathBuilder::default().with_style(PathStyle::Stroke(StrokeOptions {
        line_width: width,
        line_cap: LineCap::Round,
        line_join: LineJoin::Round,
        ..Default::default()
    }));
    if !dash.is_empty() {
        let dash: Vec<_> = dash.iter().map(|length| px(*length)).collect();
        path = path.dash_array(&dash)
    }
    path.move_to(*first);
    match line.len() {
        1 => path.line_to(*first + point(px(0.1), px(0.))),
        _ => line[1..].iter().for_each(|at| path.line_to(*at)),
    }
    if closed {
        path.close()
    }
    if let Ok(path) = path.build() {
        w.paint_path(path, color)
    }
}

fn fill(line: &[Point<Pixels>], color: Hsla, w: &mut Window) {
    if line.len() < 3 {
        return;
    }
    let mut path = PathBuilder::fill();
    path.add_polygon(line, true);
    if let Ok(path) = path.build() {
        w.paint_path(path, color)
    }
}

fn head(
    name: &str,
    tip: Spot,
    from: Spot,
    reach: f64,
    place: &impl Fn(Spot) -> Point<Pixels>,
    width: f32,
    color: Hsla,
    w: &mut Window,
) {
    let (dx, dy) = (tip[0] - from[0], tip[1] - from[1]);
    let length = dx.hypot(dy);
    if length == 0. {
        return;
    }
    let long = reach.min(30.);
    let back = [tip[0] - dx / length * long, tip[1] - dy / length * long];
    let wing = |turn: f64| place(turned(back, tip, turn));
    let (left, right) = (wing(0.4), wing(-0.4));
    match name {
        name if name.starts_with("triangle") || name.starts_with("diamond") => {
            fill(&[left, place(tip), right], color, w)
        }
        name if name.starts_with("circle") || name == "dot" => {
            let ring: Vec<_> = (0..16)
                .map(|at| {
                    let at = at as f64 * std::f64::consts::TAU / 16.;
                    place([tip[0] + at.cos() * 6., tip[1] + at.sin() * 6.])
                })
                .collect();
            fill(&ring, color, w)
        }
        "bar" => {
            let side = |turn: f64| {
                let end = [tip[0] - dx / length * 10., tip[1] - dy / length * 10.];
                place(turned(end, tip, turn))
            };
            let quarter = std::f64::consts::FRAC_PI_2;
            trace(
                &[side(quarter), side(-quarter)],
                width,
                false,
                &[],
                color,
                w,
            )
        }
        _ => trace(&[left, place(tip), right], width, false, &[], color, w),
    }
}

fn run(text: &str, family: &'static str, color: Hsla) -> TextRun {
    TextRun {
        len: text.len(),
        font: font(family),
        color,
        background_color: None,
        underline: None,
        strikethrough: None,
    }
}

fn family(element: &Element) -> &'static str {
    match element.amount("fontFamily").unwrap_or(0.) as i64 {
        3 | 8 => "Consolas",
        _ => FONT,
    }
}

pub fn measure(text: &str, font_size: f64, w: &mut Window) -> (String, f64, f64) {
    let mut long = |line: &str| {
        let runs = [run(line, FONT, gpui::black())];
        let shaped =
            w.text_system()
                .shape_line(line.to_owned().into(), px(font_size as f32), &runs, None);
        f64::from(shaped.width())
    };
    let text = wrap(text, font_size * COLUMN, &mut long);
    let width = text.lines().map(long).fold(10., f64::max).ceil() + 2.;
    let lines = text.split('\n').count().max(1);
    (text, width, lines as f64 * font_size * LEADING)
}

fn wrap(text: &str, room: f64, long: &mut impl FnMut(&str) -> f64) -> String {
    let mut lines: Vec<String> = Vec::new();
    for line in text.split('\n') {
        let mut current = String::new();
        for word in line.split_inclusive(' ') {
            let longer = format!("{current}{word}");
            if !current.is_empty() && long(longer.trim_end()) > room {
                lines.push(current.trim_end().to_owned());
                current = word.to_owned()
            } else {
                current = longer
            }
        }
        lines.push(current)
    }
    lines.join("\n")
}

pub fn label(
    text: &str,
    at: Point<Pixels>,
    color: Hsla,
    behind: Option<Hsla>,
    w: &mut Window,
    cx: &mut App,
) {
    let runs = [run(text, FONT, color)];
    let text = text.to_owned().into();
    let line = w.text_system().shape_line(text, px(SMALL), &runs, None);
    if let Some(behind) = behind {
        let around = Bounds::new(
            at - point(px(6.), px(2.)),
            size(line.width() + px(12.), px(SMALL * 1.5 + 4.)),
        );
        w.paint_quad(gpui::fill(around, behind).corner_radii(px(6.)))
    }
    let _ = line.paint(at, px(SMALL * 1.5), TextAlign::Left, None, w, cx);
}

pub fn paint(
    element: &Element,
    lens: Lens,
    area: Bounds<Pixels>,
    images: &HashMap<String, Arc<RenderImage>>,
    w: &mut Window,
    cx: &mut App,
) {
    let place = |at: Spot| area.origin + lens.outward(at);
    let bounds = element.bounds();
    let (centre, angle) = (middle(bounds), angle(element));
    let width = element.amount("strokeWidth").unwrap_or(1.);
    let margin = (bounds[2] - bounds[0]).max(bounds[3] - bounds[1]) / 2. + width + 40.;
    let spot = |sign: f64| place([centre[0] + sign * margin, centre[1] + sign * margin]);
    let reach = Bounds::from_corners(spot(-1.), spot(1.));
    if !reach.intersects(&area) {
        return;
    }
    let zoom = lens.zoom as f32;
    let fade = element.amount("opacity").unwrap_or(100.) as f32 / 100.;
    let color = ink(element.word("strokeColor"), fade);
    match element.kind {
        Kind::Picture => {
            let around =
                Bounds::from_corners(place([bounds[0], bounds[1]]), place([bounds[2], bounds[3]]));
            let image = element.word("fileId").and_then(|id| images.get(id));
            match image {
                Some(image) => {
                    let corners = Corners::default();
                    let _ = w.paint_image(around, around, corners, image.clone(), 0, false);
                }
                None => w.paint_quad(gpui::fill(around, gpui::rgb(0xeeeeee))),
            }
        }
        Kind::Text => {
            let Some(color) = color else { return };
            let font_size = element.amount("fontSize").unwrap_or(20.);
            if font_size * lens.zoom < 1. {
                return;
            }
            let leading = font_size * element.amount("lineHeight").unwrap_or(LEADING);
            let align = match element.word("textAlign") {
                Some("center") => TextAlign::Center,
                Some("right") => TextAlign::Right,
                _ => TextAlign::Left,
            };
            let text = element.word("text").unwrap_or_default();
            for (at, line) in text.split('\n').enumerate() {
                let runs = [run(line, family(element), color)];
                let line = line.trim_end_matches('\r').replace('\r', " ");
                let runs = [TextRun {
                    len: line.len(),
                    ..runs[0].clone()
                }];
                let shaped = w.text_system().shape_line(
                    line.into(),
                    px(font_size as f32 * zoom),
                    &runs,
                    None,
                );
                let free = (bounds[2] - bounds[0]) as f32 * zoom - f32::from(shaped.width());
                let shift = match align {
                    TextAlign::Center => free / 2.,
                    TextAlign::Right => free,
                    _ => 0.,
                };
                let top = [bounds[0], bounds[1] + at as f64 * leading];
                let origin = place(top) + point(px(shift), px(0.));
                let height = px(leading as f32 * zoom);
                let _ = shaped.paint(origin, height, TextAlign::Left, None, w, cx);
            }
        }
        _ => {
            let (line, closed) = outline(element);
            let turn = |at: Spot| match angle == 0. {
                true => place(at),
                false => place(turned(at, centre, angle)),
            };
            let drawn: Vec<_> = line.iter().map(|at| turn(*at)).collect();
            if element.kind == Kind::Frame {
                trace(&drawn, 1.5, true, &[], gpui::rgb(0x818181).into(), w);
                let name = element.word("name").unwrap_or("Khung");
                let above = place([bounds[0], bounds[1]]) - point(px(0.), px(SMALL * 1.5 + 2.));
                return label(name, above, gpui::rgb(0x595959).into(), None, w, cx);
            }
            if closed && let Some(behind) = ink(element.word("backgroundColor"), fade) {
                fill(&drawn, behind, w)
            }
            let Some(color) = color else { return };
            let thick = match element.kind {
                Kind::Pen => width * 2.2,
                _ => width,
            } as f32
                * zoom;
            let dash = match element.word("strokeStyle") {
                Some("dashed") => vec![8. * zoom, (8. + width as f32) * zoom + thick],
                Some("dotted") => vec![0.1, (5. + width as f32) * zoom + thick],
                _ => Vec::new(),
            };
            trace(&drawn, thick, closed, &dash, color, w);
            if element.kind == Kind::Arrow && line.len() > 1 {
                let span = line
                    .windows(2)
                    .map(|p| distance(p[0], p[1], p[1]))
                    .sum::<f64>();
                let far = |end: usize, inward: bool| {
                    let mut walked = line.iter().rev().collect::<Vec<_>>();
                    if !inward {
                        walked = line.iter().collect()
                    }
                    let tip = line[end];
                    let away = walked.into_iter().find(|at| distance(**at, tip, tip) > 6.);
                    away.copied().unwrap_or(line[line.len() - 1 - end])
                };
                let last = line.len() - 1;
                let ends = [
                    ("endArrowhead", last, far(last, true)),
                    ("startArrowhead", 0, far(0, false)),
                ];
                for (key, end, from) in ends {
                    if let Some(name) = element.word(key) {
                        head(name, line[end], from, span / 2., &turn, thick, color, w)
                    }
                }
            }
        }
    }
}

pub fn select(bounds: [f64; 4], lens: Lens, area: Bounds<Pixels>, handles: bool, w: &mut Window) {
    let [left, top, right, bottom] = bounds;
    let pad = 6. / lens.zoom;
    let corners = [
        [left - pad, top - pad],
        [right + pad, top - pad],
        [right + pad, bottom + pad],
        [left - pad, bottom + pad],
    ]
    .map(|at| area.origin + lens.outward(at));
    trace(&corners, 1.5, true, &[5., 5.], gpui::rgb(INK).into(), w);
    if handles {
        for corner in corners {
            let half = point(px(5.), px(5.));
            let square = Bounds::new(corner - half, size(px(10.), px(10.)));
            let quad = gpui::fill(square, gpui::rgb(PAPER));
            w.paint_quad(
                quad.border_widths(px(1.5))
                    .border_color(gpui::rgb(INK))
                    .corner_radii(px(2.)),
            )
        }
    }
}

pub fn cursor(at: Point<Pixels>, name: &str, color: Hsla, w: &mut Window, cx: &mut App) {
    let arrow = [(0., 0.), (4., 15.), (7.5, 9.), (14., 7.5)];
    let arrow = arrow.map(|(x, y)| at + point(px(x), px(y)));
    fill(&arrow, color, w);
    trace(&arrow, 1., true, &[], gpui::white(), w);
    let beside = at + point(px(16.), px(14.));
    label(name, beside, gpui::white(), Some(color), w, cx)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn long_words_wrap_between_spaces_and_keep_typed_breaks() {
        let mut long = |line: &str| line.chars().count() as f64;
        let text = wrap("họp nhóm lúc chín giờ\n\nthứ hai", 12., &mut long);
        assert_eq!(text, "họp nhóm lúc\nchín giờ\n\nthứ hai");
        assert_eq!(
            wrap("khôngcókhoảngtrắng", 5., &mut long),
            "khôngcókhoảngtrắng"
        );
    }

    fn element(kind: &str, more: serde_json::Value) -> Element {
        let mut raw = json!({
            "id": "a", "type": kind, "version": 1, "versionNonce": 1, "isDeleted": false,
            "x": 10, "y": 20, "width": 100, "height": 50, "strokeWidth": 2,
            "backgroundColor": "transparent"
        });
        let more = more.as_object().unwrap().clone();
        raw.as_object_mut().unwrap().extend(more);
        Element::read(raw).unwrap()
    }

    #[test]
    fn an_empty_shape_is_picked_by_its_edge_and_a_filled_one_by_its_middle() {
        let empty = element("rectangle", json!({}));
        assert!(touches(&empty, [10., 40.], 4.));
        assert!(!touches(&empty, [60., 45.], 4.));
        let full = element("rectangle", json!({"backgroundColor": "#ffec99"}));
        assert!(touches(&full, [60., 45.], 4.));
        let round = element("ellipse", json!({"backgroundColor": "#ffec99"}));
        assert!(!touches(&round, [12., 22.], 1.));
        let standing = std::f64::consts::FRAC_PI_2;
        let turned = element("rectangle", json!({ "angle": standing }));
        assert!(touches(&turned, [60., -5.], 4.) && !touches(&turned, [10., 45.], 4.));
    }

    #[test]
    fn a_line_is_picked_along_its_points() {
        let line = element("line", json!({"points": [[0, 0], [100, 50]]}));
        assert!(touches(&line, [60., 45.], 4.));
        assert!(!touches(&line, [90., 25.], 4.));
    }

    #[test]
    fn zooming_keeps_the_spot_under_the_pointer() {
        let mut lens = Lens::default();
        let at = point(px(200.), px(120.));
        lens.zoom_at(at, 2.);
        assert_eq!(lens.inward(at), [200., 120.]);
        assert_eq!(lens.outward([200., 120.]), at);
        lens.zoom_at(at, 100.);
        assert_eq!(lens.zoom, 8.);
    }

    #[test]
    fn colours_follow_the_old_notation() {
        assert!(ink(Some("transparent"), 1.).is_none());
        assert_eq!(ink(Some("#f00"), 1.), ink(Some("#ff0000"), 1.));
        assert_eq!(ink(Some("#ff000080"), 1.).unwrap().a, 128. / 255.);
        assert_eq!(ink(Some("tím"), 1.), ink(Some("#171717"), 1.));
    }
}
