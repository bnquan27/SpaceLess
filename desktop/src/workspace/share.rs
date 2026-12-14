use std::{collections::HashMap, sync::Arc};

use gpui::{
    Context, Entity, FocusHandle, ObjectFit, RenderImage, ScrollHandle, Window, div, img,
    prelude::*, px,
};
use gpui_component::{
    Disableable, Selectable, Sizable, WindowExt,
    button::{Button, ButtonVariants},
    live_region::LiveRegion,
    radio::{Radio, RadioGroup},
    slider::{Slider, SliderEvent, SliderState},
    spinner::Spinner,
};
use gpui_kit_assets::IconName;

use super::{Workspace, act::form, parts::*};
use crate::{
    design::*,
    model::Snapshot,
    net,
    password_form::alert,
    voice::{
        Kind, Member, Order, Shared, Source, Switch,
        share::{self, Choice, Offer, Origin, Quality},
    },
};

pub(super) const AUDIO_STOPPED: &str = "Âm thanh nguồn đã dừng.";
const PICKER: f32 = 700.;
const THUMB: f32 = 200.;
const SEAT: f32 = 148.;
const VIDEO_ASPECT: f32 = 16. / 9.;
const MAX_VIDEO_WIDTH: f32 = 960.;
const MIN_VIDEO_HEIGHT: f32 = 180.;

fn viewer_width(height: f32, sharing: bool, alone: bool) -> f32 {
    let controls = ENTRY + L + 1.;
    let seats = SEAT * 9. / 16. + GUTTER;
    let footer = AIR + 2. * XS + 2.;
    let reserved = HEADER
        + controls
        + seats
        + footer
        + 2. * PAD
        + L
        + if sharing { MARK } else { 0. }
        + if alone { LABEL * 1.5 + L } else { 0. };
    ((height - reserved).max(MIN_VIDEO_HEIGHT) * VIDEO_ASPECT).min(MAX_VIDEO_WIDTH)
}

#[test]
fn viewer_tracks_the_room_height_within_limits() {
    let width = |height| viewer_width(height, true, true);
    assert!(width(790.) < width(889.));
    assert!(width(790.) < viewer_width(790., false, false));
    assert_eq!(width(400.), 320.);
    assert_eq!(width(1600.), MAX_VIDEO_WIDTH);
}
const LOUDNESS: f32 = 112.;

enum Found {
    Looking,
    Failed(String),
    Ready(Vec<Choice>),
}

enum Thumb {
    Loading,
    Missing,
    Denied,
    Ready(Arc<RenderImage>),
}

pub struct Picker {
    workspace: Entity<Workspace>,
    found: Found,
    thumbs: HashMap<Origin, Thumb>,
    turn: u64,
    chosen: Option<Origin>,
    monitors: bool,
    quality: Quality,
    sound: bool,
    scroll: ScrollHandle,
    stay: FocusHandle,
}

impl Picker {
    fn look(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.turn += 1;
        self.chosen = None;
        self.found = Found::Looking;
        self.forget(w);
        self.scroll.set_offset(Default::default());
        let turn = self.turn;
        let task = net::spawn(async { tokio::task::spawn_blocking(share::list).await });
        cx.spawn(async move |this, cx| {
            let found = match task.await {
                Ok(Ok(found)) => found,
                _ => Err("Không tìm được nội dung để chia sẻ. Hãy tải lại.".into()),
            };
            this.update(cx, |s, cx| {
                if s.turn != turn {
                    return;
                }
                s.found = match found {
                    Ok(choices) => Found::Ready(choices),
                    Err(message) => Found::Failed(message),
                };
                s.peek(cx);
                cx.notify()
            })
            .ok();
        })
        .detach();
        cx.notify()
    }

    fn forget(&mut self, w: &mut Window) {
        for (_, thumb) in self.thumbs.drain() {
            if let Thumb::Ready(image) = thumb {
                let _ = w.drop_image(image);
            }
        }
    }

    fn visible(&self) -> Vec<Choice> {
        let Found::Ready(choices) = &self.found else {
            return Vec::new();
        };
        let monitor = |choice: &&Choice| matches!(choice.origin, Origin::Monitor(_));
        choices
            .iter()
            .filter(|choice| monitor(choice) == self.monitors)
            .cloned()
            .collect()
    }

    fn peek(&mut self, cx: &mut Context<Self>) {
        for Choice { origin, .. } in self.visible() {
            if self.thumbs.contains_key(&origin) {
                continue;
            }
            self.thumbs.insert(origin, Thumb::Loading);
            let turn = self.turn;
            let task = net::spawn(async move {
                tokio::task::spawn_blocking(move || share::peek(origin)).await
            });
            cx.spawn(async move |this, cx| {
                let thumb = match task.await {
                    Ok(Ok(Ok(image))) => Thumb::Ready(image),
                    Ok(Ok(Err(reason))) if reason == share::DENIED => Thumb::Denied,
                    _ => Thumb::Missing,
                };
                this.update(cx, |s, cx| {
                    if s.turn == turn {
                        if matches!(thumb, Thumb::Denied) && s.chosen == Some(origin) {
                            s.chosen = None;
                        }
                        s.thumbs.insert(origin, thumb);
                        cx.notify()
                    }
                })
                .ok();
            })
            .detach()
        }
    }

    fn turn_to(&mut self, monitors: bool, cx: &mut Context<Self>) {
        if self.monitors != monitors {
            self.monitors = monitors;
            self.chosen = None;
            self.scroll.set_offset(Default::default());
            self.peek(cx)
        }
        cx.notify()
    }

    fn tab(&self, monitors: bool, cx: &mut Context<Self>) -> Button {
        let (id, image, label) = match monitors {
            false => ("windows", IconName::AppWindow, "Cửa sổ"),
            true => ("monitors", IconName::Monitor, "Toàn màn hình"),
        };
        let picked = self.monitors == monitors;
        Button::new(id)
            .ghost()
            .h(px(TARGET))
            .icon(icon(image))
            .label(label)
            .selected(picked)
            .when(picked, |b| b.border_2().border_color(rgb(INK)))
            .on_click(cx.listener(move |s, _, _, cx| s.turn_to(monitors, cx)))
    }

    fn card(&self, at: usize, choice: Choice, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let picked = self.chosen == Some(choice.origin);
        let origin = choice.origin;
        let picture = match self.thumbs.get(&origin) {
            Some(Thumb::Ready(image)) => img(image.clone())
                .size_full()
                .object_fit(ObjectFit::Contain)
                .into_any_element(),
            Some(Thumb::Denied) => caption("Không có quyền chụp", SMALL, DIM).into_any_element(),
            Some(Thumb::Missing) => {
                caption("Mở cửa sổ rồi bấm Tải lại", SMALL, DIM).into_any_element()
            }
            _ => caption("Đang lấy ảnh…", SMALL, DIM).into_any_element(),
        };
        let denied = matches!(self.thumbs.get(&origin), Some(Thumb::Denied));
        let button = Button::new(("choice", at))
            .disabled(denied)
            .ghost()
            .h_auto()
            .w(px(THUMB))
            .p(px(S))
            .border_2()
            .border_color(if picked { rgb(INK) } else { rgb(PAPER) })
            .selected(picked)
            .tooltip(if denied {
                share::DENIED.to_owned()
            } else {
                choice.name.clone()
            })
            .accessibility_label(match picked {
                _ if denied => format!("{}, {}", choice.name, share::DENIED),
                true => format!("{}, đã chọn", choice.name),
                false => choice.name.clone(),
            })
            .child(
                col()
                    .w(px(THUMB - 2. * S - 4.))
                    .gap(px(S))
                    .child(
                        row()
                            .w_full()
                            .h(px((THUMB - 2. * S - 4.) * 9. / 16.))
                            .justify_center()
                            .overflow_hidden()
                            .rounded(px(RADIUS))
                            .bg(rgb(PANEL))
                            .child(picture),
                    )
                    .child(
                        row()
                            .gap(px(XS))
                            .child(clipped(choice.name, SMALL, INK).flex_1().min_w_0())
                            .when(picked, |d| d.child(icon(IconName::Check).size(px(L)))),
                    ),
            )
            .on_click(cx.listener(move |s, _, _, cx| {
                s.chosen = Some(origin);
                cx.notify()
            }));
        div()
            .w(px(THUMB))
            .child(kept(("keep-choice", at), &self.scroll, false, button))
    }

    fn start(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(origin) = self.chosen else { return };
        let offer = Offer {
            origin,
            quality: self.quality,
            sound: self.sound,
        };
        let choices = self.visible();
        let name = choices.into_iter().find(|choice| choice.origin == origin);
        let name = name.map_or(String::new(), |choice| choice.name);
        w.close_dialog(cx);
        self.workspace.update(cx, |s, cx| {
            s.voice.source = Some((name, self.sound));
            s.start_share(offer, cx)
        })
    }
}

impl Render for Picker {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let choices = self.visible();
        #[cfg(feature = "qa")]
        if matches!(self.found, Found::Ready(_))
            && std::env::var("SPACELESS_QA_CALL").as_deref() == Ok("sources")
        {
            let tab = if self.monitors { "screens" } else { "windows" };
            eprintln!(
                "QA-PICKER {tab} {} {:?} {}",
                choices.len(),
                self.chosen,
                self.sound
            );
        }
        let centre = || {
            row()
                .w_full()
                .h(px(THUMB))
                .justify_center()
                .gap(px(S))
                .px(px(PAD))
        };
        let body = match &self.found {
            Found::Looking => centre()
                .child(Spinner::new())
                .child(LiveRegion::new("looking", "Đang tìm cửa sổ và màn hình…")),
            Found::Failed(message) => centre().child(alert(message.clone())),
            Found::Ready(_) if choices.is_empty() => centre().child(text(
                match self.monitors {
                    false => "Chưa thấy cửa sổ nào. Mở ứng dụng cần chia sẻ rồi bấm Tải lại.",
                    true => "Chưa thấy màn hình nào. Hãy bấm Tải lại.",
                },
                LABEL,
                DIM,
            )),
            Found::Ready(_) => {
                let cards: Vec<_> = choices
                    .into_iter()
                    .enumerate()
                    .map(|(at, choice)| self.card(at, choice, cx))
                    .collect();
                pane(
                    &self.scroll,
                    row()
                        .id("choices")
                        .role(gpui::Role::List)
                        .aria_label("Nội dung có thể chia sẻ")
                        .w_full()
                        .max_h(px(FORM - PAD))
                        .items_start()
                        .flex_wrap()
                        .gap(px(M))
                        .pr(px(L))
                        .children(cards),
                )
            }
        };
        let quality = RadioGroup::horizontal("quality")
            .gap(px(L))
            .selected_index(Some(self.quality as usize))
            .child(Radio::new(("quality", 0usize)).large().label("720p"))
            .child(Radio::new(("quality", 1usize)).large().label("1080p"))
            .child(Radio::new(("quality", 2usize)).large().label("1440p 60 FPS"))
            .on_click(cx.listener(|s, at: &usize, _, cx| {
                s.quality = [Quality::Sd, Quality::Hd, Quality::Qhd][*at];
                cx.notify()
            }));
        col()
            .font_family(FONT)
            .gap(px(M))
            .child(
                row()
                    .gap(px(S))
                    .child(self.tab(false, cx))
                    .child(self.tab(true, cx))
                    .child(div().flex_1())
                    .child(
                        Button::new("reload")
                            .ghost()
                            .h(px(TARGET))
                            .icon(icon(IconName::RefreshCw))
                            .label("Tải lại")
                            .tooltip("Tìm lại cửa sổ và màn hình đang mở")
                            .disabled(matches!(self.found, Found::Looking))
                            .on_click(cx.listener(|s, _, w, cx| s.look(w, cx))),
                    ),
            )
            .child(body)
            .child(
                row()
                    .items_start()
                    .justify_between()
                    .gap(px(PAD))
                    .pt(px(M))
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .child(
                        col()
                            .flex_1()
                            .gap(px(XS))
                            .child(
                                tick("sound", "Chia sẻ cả âm thanh")
                                    .checked(self.sound)
                                    .on_click(cx.listener(|s, on: &bool, _, cx| {
                                        s.sound = *on;
                                        cx.notify()
                                    })),
                            )
                            .child(text(
                                match (self.sound, self.monitors) {
                                    (false, _) => "Người xem chỉ thấy hình.",
                                    (true, false) => "Chỉ phát âm thanh của ứng dụng đã chọn.",
                                    (true, true) => {
                                        "Phát âm thanh của máy, trừ tiếng cuộc gọi trong SpaceLess."
                                    }
                                },
                                SMALL,
                                DIM,
                            )),
                    )
                    .child(
                        col()
                            .id("quality-group")
                            .role(gpui::Role::Group)
                            .aria_label("Chất lượng hình")
                            .gap(px(XS))
                            .child(quality)
                            .child(caption("1440p 60 FPS cần đường truyền ổn định.", SMALL, DIM)),
                    ),
            )
            .child(
                row()
                    .gap(px(S))
                    .child(div().flex_1().child(text(
                        match (self.chosen.is_some(), self.monitors) {
                            (false, true) => "Chọn màn hình để tiếp tục.",
                            (false, false) => "Chọn cửa sổ để tiếp tục.",
                            (true, _) => {
                                "Cả phòng sẽ thấy nội dung bạn chia sẻ, kể cả người vào sau."
                            }
                        },
                        LABEL,
                        INK,
                    )))
                    .child(
                        Button::new("cancel")
                            .large()
                            .h(px(TARGET))
                            .label("Hủy")
                            .track_focus(&self.stay)
                            .on_click(|_, w, cx| w.close_dialog(cx)),
                    )
                    .child(
                        Button::new("share")
                            .primary()
                            .large()
                            .h(px(TARGET))
                            .label("Chia sẻ")
                            .off(self.chosen.is_none())
                            .on_click(cx.listener(|s, _, w, cx| s.start(w, cx))),
                    ),
            )
    }
}

impl Workspace {
    pub fn pick_share(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.voice.trouble = None;
        self.voice.share_ended = None;
        let view = form(cx, |workspace, cx: &mut Context<Picker>| {
            cx.on_release_in(w, |s, w, _| s.forget(w)).detach();
            Picker {
                workspace,
                found: Found::Looking,
                thumbs: HashMap::new(),
                turn: 0,
                chosen: None,
                monitors: false,
                quality: Quality::default(),
                sound: false,
                scroll: ScrollHandle::new(),
                stay: cx.focus_handle(),
            }
        });
        view.update(cx, |s, cx| s.look(w, cx));
        let stay = view.read(cx).stay.clone();
        self.wide_dialog("Chia sẻ màn hình", view.into(), PICKER, w, cx);
        w.focus(&stay, cx)
    }

    fn start_share(&mut self, offer: Offer, cx: &mut Context<Self>) {
        if !self.connected() || self.voice.share != Switch::Off {
            return;
        }
        self.voice.trouble = None;
        self.voice.share = Switch::Starting;
        self.voice.line.order(Order::Share(Some(offer)));
        cx.notify()
    }

    pub fn toggle_share(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        match self.voice.share {
            Switch::Off => self.pick_share(w, cx),
            _ => self.voice.line.order(Order::Share(None)),
        }
    }

    pub fn share_told(&mut self, switch: Switch, message: Option<String>) {
        let previous = self.voice.share;
        self.voice.share = switch;
        if switch == Switch::Off {
            if matches!(&self.voice.trouble, Some((Kind::Screen, text, _)) if text == AUDIO_STOPPED)
            {
                self.voice.trouble = None;
            }
            if self.notice.as_deref() == Some(AUDIO_STOPPED) {
                self.notice = None;
            }
        }
        if switch == Switch::Off && message.is_none() {
            self.voice.share_ended = match previous {
                Switch::On => Some("Đã dừng chia sẻ màn hình"),
                Switch::Starting => Some("Đã hủy chia sẻ màn hình"),
                Switch::Off => self.voice.share_ended,
            };
        }
        if let Some(message) = message {
            self.voice.share_ended = None;
            let message = match &self.voice.source {
                Some((name, _)) if !name.is_empty() => {
                    format!("Không thể chia sẻ “{name}”. {message}")
                }
                _ => message,
            };
            self.trouble(Kind::Screen, message, false)
        }
    }

    pub fn share_seats(&mut self, shares: Vec<Shared>, w: &mut Window, cx: &mut Context<Self>) {
        let voice = &mut self.voice;
        for key in shares.iter().filter_map(Shared::volume_key) {
            let from = key.to_owned();
            voice.loudness.entry(from.clone()).or_insert_with(|| {
                let slider = cx.new(|_| {
                    let slider = SliderState::new().min(0.).max(100.).step(5.);
                    slider.default_value(100.)
                });
                cx.subscribe(&slider, move |s, _, e: &SliderEvent, cx| {
                    if let SliderEvent::Change(value) = e {
                        s.voice.hear_share(&from, value.start() as u32);
                        cx.notify()
                    }
                })
                .detach();
                slider
            });
        }
        let new = shares
            .iter()
            .find(|share| !voice.shares.iter().any(|old| old.from == share.from));
        if voice.watched().is_none()
            && let Some(new) = new
        {
            voice.watching = Some(new.from.clone())
        }
        let gone = voice.watched().cloned();
        let gone = gone.filter(|old| !old.local && !shares.iter().any(|s| s.from == old.from));
        voice.shares = shares;
        if gone.is_some() {
            voice.watching = voice.shares.first().map(|share| share.from.clone())
        }
        voice.reel(cx);
        if let Some(gone) = gone {
            let data = self.data.as_ref();
            let person = data.and_then(|data| data.person(super::voice::owner(data, &gone.owner)?));
            self.notice = Some(match person {
                Some(person) => format!("{} đã dừng chia sẻ màn hình.", person.full_name),
                None => "Màn hình bạn đang xem đã dừng chia sẻ.".into(),
            })
        }
        let voice = &mut self.voice;
        if voice.watched().is_none() {
            self.shrink(w, cx)
        }
    }

    pub fn magnified(&self) -> bool {
        self.voice.big && self.voice.watched().is_some() && self.connected()
    }

    fn magnify(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.voice.big = true;
        if !w.is_fullscreen() {
            w.toggle_fullscreen()
        }
        w.focus(&self.main, cx);
        cx.notify()
    }

    pub fn shrink(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if !self.voice.big {
            return;
        }
        self.voice.big = false;
        if w.is_fullscreen() {
            w.toggle_fullscreen()
        }
        w.focus(&self.main, cx);
        cx.notify()
    }

    fn mute_share(&mut self, from: String, w: &mut Window, cx: &mut Context<Self>) {
        if self.voice.watched().and_then(Shared::volume_key) != Some(from.as_str()) {
            return;
        }
        let Some(slider) = self.voice.loudness.get(&from).cloned() else {
            return;
        };
        let now = slider.read(cx).value().start() as u32;
        let level = if now == 0 {
            self.voice.last_audible.get(&from).copied().unwrap_or(100)
        } else {
            0
        };
        slider.update(cx, |slider, cx| slider.set_value(level as f32, w, cx));
        self.voice.hear_share(&from, level);
        cx.notify()
    }

    pub fn watched_share(&self, cx: &mut Context<Self>) -> Option<gpui::AnyElement> {
        let share = self.voice.watched()?.clone();
        let film = self.voice.films.get(&share.film()).cloned();
        let name = self.voice_name(&share.owner);
        let title = match share.local {
            true => "Bản xem trước của bạn".to_owned(),
            false => format!("Màn hình của {name}"),
        };
        let big = self.voice.big;
        let width = viewer_width(
            self.viewport_height,
            self.voice.share != Switch::Off || self.voice.share_ended.is_some(),
            self.voice.members.len() == 1,
        );
        let slider = share
            .volume_key()
            .and_then(|key| self.voice.loudness.get(key));
        let sound =
            slider.map(|slider| {
                let level = slider.read(cx).value().start() as u32;
                let (image, label) = match level {
                    0 => (IconName::VolumeX, "Bật tiếng"),
                    _ => (IconName::Volume2, "Tắt tiếng"),
                };
                let from = share.from.clone();
                row()
                    .gap(px(S))
                    .child(
                        Button::new("mute-share")
                            .ghost()
                            .h(px(AIR))
                            .icon(icon(image))
                            .when(self.wide, |b| b.label(label))
                            .accessibility_label(label)
                            .tooltip(format!("{label} màn hình này trên máy bạn"))
                            .on_click(
                                cx.listener(move |s, _, w, cx| s.mute_share(from.clone(), w, cx)),
                            ),
                    )
                    .child(div().w(px(if self.wide { LOUDNESS } else { ENTRY })).child(
                        track(Slider::new(slider).accessibility_label(format!(
                            "Âm lượng màn hình của {name}, {level}%"
                        ))),
                    ))
                    .when(self.wide, |d| {
                        d.child(caption(format!("{level}%"), SMALL, INK).w(px(AIR)))
                    })
            });
        Some(
            col()
                .id("watched")
                .role(gpui::Role::Region)
                .aria_label(title.clone())
                .map(|d| {
                    if big {
                        d.flex_1().w_full().min_h(px(THUMB))
                    } else {
                        d.flex_shrink_0().mx_auto().w(px(width + 2.)).max_w_full()
                    }
                })
                .rounded(px(if big { 0. } else { BOX }))
                .border_1()
                .border_color(rgb(LINE))
                .overflow_hidden()
                .child(
                    div()
                        .w_full()
                        .map(|d| {
                            if big {
                                d.flex_1().min_h_0()
                            } else {
                                d.flex_shrink_0()
                                    .aspect_ratio(VIDEO_ASPECT)
                                    .rounded_t(px(BOX - 1.))
                            }
                        })
                        .bg(rgb(INK))
                        .children(film),
                )
                .child(
                    row()
                        .flex_shrink_0()
                        .flex_wrap()
                        .w_full()
                        .justify_between()
                        .gap(px(S))
                        .px(px(M))
                        .py(px(XS))
                        .bg(rgb(PAPER))
                        .child(
                            clipped(title, LABEL, INK)
                                .flex_1()
                                .min_w(px(AIR * 2.))
                                .font_weight(gpui::FontWeight::SEMIBOLD),
                        )
                        .children(sound)
                        .child(
                            Button::new("magnify")
                                .ghost()
                                .h(px(AIR))
                                .icon(icon(if big {
                                    IconName::Minimize
                                } else {
                                    IconName::Maximize
                                }))
                                .label(if big { "Thu nhỏ · Esc" } else { "Phóng to" })
                                .tooltip(if big {
                                    "Thu nhỏ, vẫn xem trong phòng (Esc)"
                                } else {
                                    "Xem toàn màn hình"
                                })
                                .on_click(cx.listener(|s, _, w, cx| match s.voice.big {
                                    true => s.shrink(w, cx),
                                    false => s.magnify(w, cx),
                                })),
                        ),
                )
                .into_any_element(),
        )
    }

    pub fn seat_tile(
        &self,
        data: &Snapshot,
        at: usize,
        member: &Member,
        cx: &mut Context<Self>,
    ) -> gpui::AnyElement {
        let person = self.person_in_call(data, member);
        let name = person
            .as_ref()
            .map_or("Người tham gia".into(), |p| p.full_name.clone());
        let name = match member.local {
            true => format!("Bạn · {name}"),
            false => name,
        };
        let voice = &self.voice;
        let share = voice.shares.iter().find(|s| s.owner == member.identity);
        let from = share.map(|share| share.from.clone());
        let watched = from.is_some() && from == voice.watched().map(|share| share.from.clone());
        let film = match &from {
            Some(_) if !watched => share.and_then(|share| voice.films.get(&share.film())),
            _ => voice.films.get(&member.identity),
        };
        let mic = match (member.speaking, member.microphone) {
            (true, _) => (IconName::AudioLines, "đang nói"),
            (_, true) => (IconName::Mic, "mic bật"),
            _ => (IconName::MicOff, "mic tắt"),
        };
        let seat_width = if self.wide { SEAT } else { SEAT - GUTTER };
        let high = seat_width * 9. / 16.;
        let label = match (&from, watched) {
            (Some(_), _) if member.local => format!("{name}, {}, đang chia sẻ màn hình", mic.1),
            (Some(_), true) => format!("{name}, {}, bạn đang xem màn hình này", mic.1),
            (Some(_), false) => format!("Xem màn hình của {name}, {}", mic.1),
            _ => format!("{name}, {}", mic.1),
        };
        let face = col()
            .w(px(seat_width))
            .gap(px(XS))
            .child(
                row()
                    .relative()
                    .w_full()
                    .h(px(high))
                    .justify_center()
                    .overflow_hidden()
                    .rounded(px(RADIUS))
                    .border_1()
                    .border_color(rgb(LINE))
                    .when(member.speaking || watched, |d| {
                        d.border_2().border_color(rgb(INK))
                    })
                    .bg(rgb(if film.is_some() { INK } else { PANEL }))
                    .map(|d| match (film, &person) {
                        (Some(film), _) => d.child(film.clone()),
                        (None, Some(person)) => d.child(self.portrait(person, MARK, false)),
                        _ => d,
                    })
                    .when(from.is_some(), |d| {
                        d.child(
                            row()
                                .absolute()
                                .left(px(XS))
                                .top(px(XS))
                                .gap(px(XS))
                                .px(px(XS))
                                .rounded(px(XS))
                                .bg(rgb(INK))
                                .child(icon(IconName::Monitor).size(px(M)).text_color(rgb(PAPER)))
                                .child(caption(
                                    match (member.local, watched) {
                                        (true, _) => "Đang chia sẻ",
                                        (_, true) => "Đang xem",
                                        _ => "Xem màn hình",
                                    },
                                    TIME,
                                    PAPER,
                                )),
                        )
                    }),
            )
            .child(
                row()
                    .gap(px(XS))
                    .child(clipped(name, SMALL, INK).flex_1().min_w_0())
                    .child(icon(mic.0).size(px(L))),
            );
        let seat = Button::new(("seat", at))
            .ghost()
            .h_auto()
            .p(px(XS))
            .accessibility_label(label.clone())
            .child(face);
        match (from, person) {
            (Some(from), _) => seat
                .tooltip(if watched {
                    "Bạn đang xem màn hình này"
                } else {
                    "Chuyển sang xem màn hình này"
                })
                .on_click(cx.listener(move |s, _, _, cx| {
                    s.voice.watching = Some(from.clone());
                    cx.notify()
                }))
                .into_any_element(),
            (None, Some(person)) => seat
                .tooltip("Xem hồ sơ")
                .on_click(cx.listener(move |s, _, w, cx| s.profile(person.clone(), w, cx)))
                .into_any_element(),
            _ => seat.into_any_element(),
        }
    }
}

impl super::voice::Voice {
    pub fn watched(&self) -> Option<&Shared> {
        let wanted = |share: &&Shared| Some(&share.from) == self.watching.as_ref();
        self.shares.iter().find(wanted).or(self.shares.first())
    }

    fn hear_share(&mut self, from: &str, level: u32) {
        if level > 0 {
            self.last_audible.insert(from.into(), level);
        }
        let source = Source {
            identity: from.into(),
            screen: true,
        };
        self.line.order(Order::Volume(source, level))
    }
}
