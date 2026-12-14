use std::sync::Mutex;

use gpui::{App, Div, FontWeight, Hsla, Rgba, div, prelude::*, px};
use gpui_component::{Theme, ThemeMode};
use serde::{Deserialize, Serialize};
use windows::Win32::UI::WindowsAndMessaging::{
    SPI_GETCLIENTAREAANIMATION, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SystemParametersInfoW,
};

pub const INK: u32 = 0x171717;
pub const PAPER: u32 = 0xffffff;
pub const PANEL: u32 = 0xf7f7f7;
pub const DIM: u32 = 0x595959;
pub const LINE: u32 = 0xdedede;
pub const BORDER: u32 = 0x818181;
pub const HOVER: u32 = 0xeeeeee;
pub const SELECTION: u32 = 0x909090;
pub const PICK: u32 = 0xe3e3e3;
pub const DARK: u32 = 0x333333;
pub const BLACK: u32 = 0;
pub const FONT: &str = "Segoe UI";
pub const TIME: f32 = 12.;
pub const SMALL: f32 = 13.;
pub const LABEL: f32 = 14.;
pub const BODY: f32 = 15.;
pub const TITLE: f32 = 18.;
pub const DISPLAY: f32 = 32.;
pub const XS: f32 = 4.;
pub const S: f32 = 8.;
pub const M: f32 = 12.;
pub const L: f32 = 16.;
pub const XL: f32 = 20.;
pub const PAD: f32 = 24.;
pub const GUTTER: f32 = 32.;
pub const AIR: f32 = 40.;
pub const RADIUS: f32 = 8.;
pub const BOX: f32 = 12.;
pub const TARGET: f32 = 44.;
pub const SIDE: f32 = 232.;
pub const RAIL: f32 = 92.;
pub const ENTRY: f32 = 64.;
pub const DIALOG: f32 = 480.;
pub const FORM: f32 = 356.;
pub const REGISTER: f32 = 600.;
pub const WIDE: f32 = 940.;
pub const THREAD: f32 = 904.;
pub const HEADER: f32 = 68.;
pub const MARK: f32 = 36.;
pub const ICON: f32 = 18.;
pub const MIN_W: f32 = 760.;
pub const MIN_H: f32 = 700.;
pub const CHOICE: f32 = 96.;
pub const WIDTH: f32 = 1100.;
pub const HEIGHT: f32 = 790.;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Looks {
    pub condensed: bool,
    pub large: bool,
    pub still: bool,
    pub contrast: bool,
    pub unchecked: bool,
    pub english_preview: bool,
    pub halves: bool,
    pub month_first: bool,
    pub zone: usize,
}

static LOOKS: Mutex<Looks> = Mutex::new(Looks {
    condensed: false,
    large: false,
    still: false,
    contrast: false,
    unchecked: false,
    english_preview: false,
    halves: false,
    month_first: false,
    zone: 0,
});

pub fn looks() -> Looks {
    *LOOKS.lock().unwrap()
}

pub fn set_looks(looks: Looks) {
    *LOOKS.lock().unwrap() = looks
}

pub fn speech() -> f32 {
    if looks().large { 18. } else { BODY }
}

pub fn strength(color: u32, contrast: bool) -> u32 {
    match color {
        DIM if contrast => DARK,
        BORDER if contrast => INK,
        LINE if contrast => BORDER,
        _ => color,
    }
}

pub fn rgb(color: u32) -> Rgba {
    gpui::rgb(strength(color, looks().contrast))
}

fn system_is_still() -> bool {
    let mut moving = windows::core::BOOL(1);
    let read = unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            Some((&raw mut moving).cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    };
    read.is_ok() && !moving.as_bool()
}

pub fn row() -> Div {
    div().flex().items_center()
}
pub fn col() -> Div {
    div().flex().flex_col()
}
pub fn caption(label: impl Into<gpui::SharedString>, font: f32, color: u32) -> Div {
    div()
        .text_size(px(font))
        .text_color(rgb(color))
        .child(label.into())
}

#[track_caller]
pub fn text(label: impl Into<gpui::SharedString>, font: f32, color: u32) -> Div {
    let label = label.into();
    let place = gpui::ElementId::CodeLocation(*std::panic::Location::caller());
    div()
        .text_size(px(font))
        .text_color(rgb(color))
        .child(gpui::Text::new(
            gpui::ElementId::NamedChild(std::sync::Arc::new(place), label.clone()),
            label,
        ))
}
#[track_caller]
pub fn strong(label: impl Into<gpui::SharedString>, font: f32) -> Div {
    text(label, font, INK).font_weight(FontWeight::SEMIBOLD)
}

pub fn heading(label: &'static str, font: f32, level: usize) -> gpui::Stateful<Div> {
    caption(label, font, INK)
        .font_weight(FontWeight::SEMIBOLD)
        .id(label)
        .role(gpui::Role::Heading)
        .aria_level(level)
        .aria_label(label)
}

pub fn apply(cx: &mut App) {
    cx.set_reduce_motion(looks().still || system_is_still());
    Theme::change(ThemeMode::Light, None, cx);
    Theme::update(cx, |theme| {
        theme.font_family = FONT.into();
        theme.font_size = px(LABEL);
        theme.shadow = false;
        theme.focus_ring = true;
        theme.scrollbar_mode = gpui_component::scroll::ScrollbarMode::Always;
        theme.radius = px(RADIUS);
        theme.radius_lg = px(BOX);
        let c = &mut theme.colors;
        let ink: Hsla = rgb(INK).into();
        let paper: Hsla = rgb(PAPER).into();
        c.background = paper;
        c.foreground = ink;
        c.input = rgb(BORDER).into();
        c.border = rgb(LINE).into();
        c.button = paper;
        c.button_hover = rgb(HOVER).into();
        c.button_active = rgb(PICK).into();
        c.button_foreground = ink;
        c.button_primary = ink;
        c.button_primary_hover = rgb(DARK).into();
        c.button_primary_active = rgb(BLACK).into();
        c.button_primary_foreground = paper;
        c.primary = ink;
        c.primary_foreground = paper;
        c.ring = rgb(BLACK).into();
        c.caret = ink;
        c.scrollbar_thumb = rgb(BORDER).into();
        c.scrollbar_thumb_hover = rgb(DIM).into();
        c.secondary = rgb(HOVER).into();
        c.secondary_foreground = ink;
        c.muted = rgb(PANEL).into();
        c.muted_foreground = rgb(DIM).into();
        c.accent = rgb(HOVER).into();
        c.accent_foreground = rgb(BLACK).into();
        c.link = ink;
        c.link_active = ink;
        c.link_hover = rgb(DARK).into();
        c.selection = rgb(SELECTION).into();
    });
}

#[test]
fn contrast() {
    fn light(color: u32) -> f64 {
        let x = (color & 255) as f64 / 255.;
        if x <= 0.04045 {
            x / 12.92
        } else {
            ((x + 0.055) / 1.055).powf(2.4)
        }
    }
    let ratio = |a, b| (light(a) + 0.05) / (light(b) + 0.05);
    assert!(ratio(PAPER, SELECTION) >= 3.);
    assert!(ratio(SELECTION, INK) >= 4.5);
    assert!(ratio(PICK, DIM) >= 4.5);
    assert!(ratio(PAPER, DARK) >= 4.5);
    assert!(ratio(PANEL, BORDER) >= 3.);
    let strong = |color| strength(color, true);
    assert!(ratio(PICK, strong(DIM)) >= 7.);
    assert!(ratio(PANEL, strong(LINE)) >= 3.);
    assert!(ratio(strong(LINE), INK) >= 4.5);
    assert!(ratio(PAPER, strong(BORDER)) >= 7.);
}
