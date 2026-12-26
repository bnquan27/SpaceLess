use std::{ops::Range, rc::Rc, sync::Arc};

use chrono::{DateTime, Utc};
use gpui::{
    Anchor, AnyElement, Context, Div, FontStyle, FontWeight, HighlightStyle, Image,
    InteractiveText, StyledText, UnderlineStyle, WeakEntity, Window, div, img, prelude::*, px,
};
use gpui_component::{
    Disableable, Sizable, WindowExt,
    button::{Button, ButtonVariants},
    menu::{ContextMenuExt, PopupMenu},
};
use gpui_kit_assets::IconName;

use super::{
    Chat, Goal,
    outbox::Delivery,
    plan::{Content, Key, Row, Source},
};
use crate::{
    design::*,
    markup::{Rich, Style},
    model::{Id, Person},
    net::{self, files},
    thread::{Attachment, Message, Quote, day_name},
    workspace::{Picture, Workspace, image_format, parts::*},
};

const PICTURE: u64 = 25_000_000;

pub const REACTIONS: [(&str, &str); 5] = [
    ("👍", "Thích"),
    ("❤️", "Yêu thích"),
    ("😂", "Buồn cười"),
    ("🔥", "Tuyệt vời"),
    ("🎉", "Chúc mừng"),
];

pub fn clock(time: DateTime<Utc>) -> String {
    crate::clock::hour(time)
}

fn highlight_opacity(seconds: f32) -> Option<f32> {
    if seconds < 3. {
        Some(0.7 + 0.3 * (seconds * std::f32::consts::TAU).cos())
    } else if seconds < 3.5 {
        Some((3.5 - seconds) * 2.)
    } else {
        None
    }
}

#[test]
fn message_row_pulses_then_fades() {
    assert_eq!(highlight_opacity(0.), Some(1.));
    assert!(highlight_opacity(0.5).unwrap() < 0.5);
    assert_eq!(highlight_opacity(3.), Some(1.));
    assert_eq!(highlight_opacity(3.25), Some(0.5));
    assert_eq!(highlight_opacity(3.5), None);
}

fn marked(rich: &Rich, query: Option<&str>) -> StyledText {
    if query.is_none() && rich.styles.is_empty() && rich.links.is_empty() {
        return StyledText::new(rich.text.clone());
    }
    let hits = query
        .map(|q| crate::model::spans(q, &rich.text))
        .unwrap_or_default();
    let mut cuts: Vec<usize> = vec![0, rich.text.len()];
    let edges = |range: &Range<usize>| [range.start, range.end];
    cuts.extend(rich.styles.iter().flat_map(|(range, _)| edges(range)));
    cuts.extend(rich.links.iter().flat_map(|(range, _)| edges(range)));
    cuts.extend(hits.iter().flat_map(edges));
    cuts.sort_unstable();
    cuts.dedup();
    let runs: Vec<_> = cuts
        .windows(2)
        .filter_map(|cut| {
            let inside = |range: &Range<usize>| range.contains(&cut[0]);
            let style = rich.styles.iter().find(|(range, _)| inside(range));
            let link = rich.links.iter().any(|(range, _)| inside(range));
            let hit = hits.iter().any(inside);
            (style.is_some() || link || hit).then(|| {
                let style = style.map(|(_, style)| *style);
                let highlight = HighlightStyle {
                    font_weight: (hit || style == Some(Style::Bold)).then_some(FontWeight::BOLD),
                    font_style: (style == Some(Style::Italic)).then_some(FontStyle::Italic),
                    background_color: (style == Some(Style::Code)).then(|| rgb(PICK).into()),
                    underline: link.then(|| UnderlineStyle {
                        thickness: px(1.),
                        ..Default::default()
                    }),
                    ..Default::default()
                };
                (cut[0]..cut[1], highlight)
            })
        })
        .collect();
    let code = rich
        .styles
        .iter()
        .filter(|(_, style)| *style == Style::Code)
        .map(|(range, _)| (range.clone(), "Consolas".into()));
    StyledText::new(rich.text.clone())
        .with_highlights(runs)
        .with_font_family_overrides(code.collect::<Vec<_>>())
}

fn movie(picture: Option<Arc<Image>>) -> Div {
    div()
        .relative()
        .w(px(336.))
        .max_w_full()
        .h(px(189.))
        .rounded(px(RADIUS))
        .overflow_hidden()
        .bg(rgb(0x171717))
        .when_some(picture, |d, p| {
            d.child(img(p).size_full().object_fit(gpui::ObjectFit::Contain))
        })
        .child(
            div()
                .absolute()
                .inset_0()
                .flex()
                .items_center()
                .justify_center()
                .child(super::player::disc(false, 54.)),
        )
}
fn divider(label: String, strong: bool) -> Div {
    let line = || {
        div()
            .flex_1()
            .h(px(1.))
            .bg(rgb(if strong { INK } else { LINE }))
    };
    row()
        .gap(px(M))
        .py(px(if looks().condensed { XS } else { M }))
        .child(line())
        .child(
            caption(label, SMALL, if strong { INK } else { DIM }).font_weight(match strong {
                true => FontWeight::SEMIBOLD,
                false => FontWeight::NORMAL,
            }),
        )
        .child(line())
}

pub fn quote(title: String, quote: &Quote) -> Div {
    let text = Rich::parse(&quote.text).text;
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let text = match text.as_str() {
        "" if quote.has_attachments => "Tệp đính kèm".into(),
        "" => "Tin nhắn".into(),
        _ => text,
    };
    col()
        .min_w_0()
        .max_w_full()
        .pl(px(M))
        .border_l_2()
        .border_color(rgb(BORDER))
        .child(clipped(title, SMALL, DIM).font_weight(FontWeight::SEMIBOLD))
        .child(clipped(text, SMALL, DIM))
}

struct Shown {
    key: Key,
    person: Person,
    time: DateTime<Utc>,
    leads: bool,
    edited: bool,
}

impl Chat {
    pub fn row(
        &mut self,
        at: usize,
        reader: bool,
        menu_offset: gpui::Pixels,
        hide_reactions: bool,
        rest: Option<(bool, bool)>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let Some(row) = self.rows.get(at).cloned() else {
            return div().into_any_element();
        };
        let today = crate::clock::today();
        let body = match row.source {
            Source::Sent(at) => {
                let item = self.thread.items[at].clone();
                self.sent(
                    &row,
                    item,
                    reader,
                    menu_offset,
                    hide_reactions,
                    rest.is_some_and(|(pinned, _)| pinned),
                    w,
                    cx,
                )
            }
            Source::Waiting(at) => self.outgoing_row(at, &row, reader, w, cx),
        };
        col()
            .w_full()
            .max_w(px(THREAD))
            .when(rest.is_some_and(|(_, partial)| partial) && !reader, |d| {
                d.invisible()
            })
            .px(px(XL))
            .when(at == 0, |d| d.pt(px(L)))
            .when(at + 1 == self.rows.len(), |d| d.pb(px(XS)))
            .children(row.day.map(|date| {
                divider(day_name(date, today), false)
                    .px(px(M))
                    .when(rest.is_some(), |d| d.invisible())
            }))
            .when(row.fresh, |d| {
                d.child(divider("Tin chưa đọc".into(), true).px(px(M)))
            })
            .when(row.leads && row.day.is_none() && !row.fresh, |d| {
                d.pt(px(if looks().condensed { 0. } else { S }))
            })
            .child(body)
            .child({
                let drawn = self.drawn.clone();
                gpui::canvas(
                    move |bounds, _, _| drawn.borrow_mut().push((at, bounds)),
                    |_, _, _, _| {},
                )
                .absolute()
                .top_0()
                .left_0()
                .size_full()
            })
            .into_any_element()
    }

    fn frame(&self, shown: &Shown, pinned: bool, cx: &mut Context<Self>) -> (Div, Div) {
        let face = self
            .workspace
            .upgrade()
            .filter(|_| shown.leads)
            .map(|workspace| workspace.read(cx).face(&shown.person, MARK));
        let side = div()
            .w(px(MARK))
            .flex_shrink_0()
            .children(face)
            .when(pinned, |d| d.invisible());
        let content = col().flex_1().min_w_0().gap(px(XS)).when(shown.leads, |d| {
            d.child(
                row()
                    .when(pinned, |d| d.invisible())
                    .gap(px(S))
                    .child(
                        clipped(shown.person.full_name.clone(), LABEL, INK)
                            .font_weight(FontWeight::SEMIBOLD),
                    )
                    .child(caption(clock(shown.time), TIME, DIM))
                    .when(shown.edited, |d| d.child(caption("Đã sửa", TIME, DIM))),
            )
        });
        (side, content)
    }

    fn body(
        &self,
        key: &Key,
        content: &Rc<Content>,
        query: Option<&str>,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        if content.is_empty() {
            return None;
        }
        let text = marked(&content.rich, query);
        let id = format!("text-{key:?}");
        let body = InteractiveText::new(gpui::ElementId::Name(id.into()), text);
        let body = if content.rich.links.is_empty() {
            body
        } else {
            let ranges = content
                .rich
                .links
                .iter()
                .map(|(range, _)| range.clone())
                .collect();
            let chat = cx.weak_entity();
            let content = Rc::clone(content);
            body.on_click(ranges, move |at, w, cx| {
                let url = content.rich.links[at].1.clone();
                chat.update(cx, |s, cx| s.open_link(url, w, cx)).ok();
            })
        };
        Some(
            div()
                .w_full()
                .text_size(px(speech()))
                .line_height(px(speech() * 1.5))
                .text_color(rgb(INK))
                .child(body)
                .into_any_element(),
        )
    }

    fn sent(
        &mut self,
        place: &Row,
        item: Message,
        reader: bool,
        menu_offset: gpui::Pixels,
        hide_reactions: bool,
        pinned: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = item.message_id;
        let person = self.person(item.sender_id);
        let shown = Shown {
            key: place.key.clone(),
            time: item.time_created,
            leads: place.leads,
            edited: item.time_edited.is_some(),
            person,
        };
        let editing = matches!(self.mode, super::Mode::Edit { id: target, .. } if target == id);
        let focused =
            !editing && reader && self.reading.contains_focused(w, cx) && !w.has_active_dialog(cx);
        let active = self.hover.as_ref() == Some(&place.key)
            || (reader && self.reading.contains_focused(w, cx));
        let highlight =
            self.highlight
                .filter(|(target, _)| *target == id)
                .and_then(|(_, start)| {
                    let opacity = highlight_opacity(start.elapsed().as_secs_f32());
                    if opacity.is_some() {
                        w.request_animation_frame();
                    } else {
                        self.highlight = None;
                    }
                    opacity
                });
        let url = place.content.rich.links.first().map(|(_, url)| url);
        let preview = self.preview(id, url, cx);
        let wide = w.viewport_size().width >= px(WIDE);
        let (side, content) = self.frame(&shown, pinned, cx);
        let content = content
            .children(item.reply_context.as_ref().map(|reply| {
                let source = reply.message_id;
                quote(format!("Trả lời {}", reply.sender_name), reply)
                    .id(("source", id.0))
                    .cursor_pointer()
                    .on_click(cx.listener(move |s, _, w, cx| s.seek(Goal::Message(source), w, cx)))
            }))
            .children(
                item.forward_context
                    .as_ref()
                    .map(|source| quote(format!("Chuyển tiếp từ {}", source.sender_name), source)),
            )
            .children(
                self.body(
                    &place.key,
                    &place.content,
                    self.search
                        .as_ref()
                        .filter(|_| reader && self.reading.contains_focused(w, cx))
                        .and_then(|s| s.words(id)),
                    cx,
                ),
            )
            .children(preview)
            .children(item.attachments.iter().map(|file| {
                if let Some((_, mime)) = crate::net::files::media(&file.mime_type) {
                    let audio = file.mime_type == "audio/mpeg";
                    let name = file.file_name.clone();
                    let path = format!("attachments/{}/url", file.attachment_id);
                    let auth = self.auth.clone();
                    if !audio {
                        let picture = self.picture(file, cx);
                        return movie(picture)
                            .id(("movie", file.attachment_id.0))
                            .role(gpui::Role::Button)
                            .aria_label(format!("Phát video {}", name))
                            .cursor_pointer()
                            .on_click(move |_, w, cx| {
                                super::player::open(
                                    auth.clone(),
                                    path.clone(),
                                    name.clone(),
                                    mime,
                                    false,
                                    w,
                                    cx,
                                )
                            })
                            .into_any_element();
                    }
                    return Button::new(("media", file.attachment_id.0))
                        .h(px(72.))
                        .max_w(px(FORM))
                        .child(
                            col()
                                .items_start()
                                .gap(px(XS))
                                .child(strong("▶ Nghe MP3", LABEL))
                                .child(clipped(
                                    format!(
                                        "{} · {}",
                                        file.file_name,
                                        files::size(file.file_size_bytes)
                                    ),
                                    SMALL,
                                    DIM,
                                )),
                        )
                        .on_click(move |_, w, cx| {
                            super::player::open(
                                auth.clone(),
                                path.clone(),
                                name.clone(),
                                mime,
                                false,
                                w,
                                cx,
                            )
                        })
                        .into_any_element();
                }
                let Some(picture) = self.picture(file, cx) else {
                    if matches!(
                        self.pictures.get(&file.attachment_id),
                        Some(Picture::Loading(_))
                    ) {
                        return caption("Đang tải ảnh…", SMALL, DIM).into_any_element();
                    }
                    return self.file(file, cx).into_any_element();
                };
                let attachment = file.clone();
                let this = cx.weak_entity();
                img(picture.clone())
                    .id(("picture", file.attachment_id.0))
                    .role(gpui::Role::Button)
                    .cursor_pointer()
                    .on_click(move |_, w, cx| {
                        let full = picture.clone();
                        let attachment = attachment.clone();
                        let this = this.clone();
                        w.open_dialog(cx, move |dialog, w, _| {
                            let size = w.viewport_size();
                            let file = attachment.clone();
                            let chat = this.clone();
                            let header = row()
                                .w_full()
                                .min_w_0()
                                .pr(px(TARGET))
                                .gap(px(M))
                                .child(
                                    clipped(file.file_name.clone(), LABEL, INK)
                                        .flex_1()
                                        .min_w_0(),
                                )
                                .child(
                                    Button::new("download-picture")
                                        .icon(icon(IconName::Download))
                                        .label("Tải ảnh")
                                        .tooltip("Lưu ảnh vào Downloads")
                                        .on_click(move |_, w, cx| {
                                            chat.update(cx, |chat, cx| {
                                                chat.save_file(&file, false, w, cx)
                                            })
                                            .ok();
                                        }),
                                );
                            dialog.title(header).w(size.width * 0.9).child(
                                img(full.clone())
                                    .w_full()
                                    .h(size.height * 0.72)
                                    .object_fit(gpui::ObjectFit::Contain),
                            )
                        });
                    })
                    .aria_label(format!("Ảnh {}", file.file_name))
                    .max_w(px(FORM))
                    .max_h(px(SIDE))
                    .rounded(px(RADIUS))
                    .into_any_element()
            }))
            .when(!item.reaction_counts.is_empty(), |d| {
                d.child(
                    div()
                        .when(hide_reactions, |d| d.invisible())
                        .child(self.reaction_row(&item, &place.content.rich.text, cx)),
                )
            })
            .when(!shown.leads && shown.edited, |d| {
                d.child(caption("Đã sửa", TIME, DIM))
            })
            .children(place.status.map(|status| {
                row()
                    .gap(px(XS))
                    .child(icon(IconName::Check).size(px(M)).text_color(rgb(DIM)))
                    .child(caption(status, TIME, DIM))
            }));
        let mut spoken = format!(
            "{}, {}. {}",
            shown.person.full_name,
            clock(item.time_created),
            self.spoken(&item, &place.content.rich.text)
        );
        if let Some(status) = place.status {
            spoken = format!("{spoken}. {status}")
        }
        let this = cx.weak_entity();
        let menu = self.menu(&item, &place.content, this);
        let key = place.key.clone();
        row()
            .id(("message", id.0))
            .role(gpui::Role::ListItem)
            .aria_label(spoken)
            .relative()
            .w_full()
            .min_h(px(if looks().condensed { PAD } else { MARK }))
            .items_start()
            .gap(px(M))
            .px(px(M - 2.))
            .py(px(if looks().condensed { 0. } else { XS }))
            .border_2()
            .rounded(px(RADIUS))
            .border_color(rgb(if focused { INK } else { PAPER }))
            .when(active, |d| {
                d.bg(rgb(HOVER))
                    .when(!focused && !reader, |d| d.border_color(rgb(HOVER)))
                    .when(reader, |d| d.border_color(rgb(INK)))
            })
            .when_some(highlight, |d, opacity| d.bg(rgb(0xffe69c).opacity(opacity)))
            .when(editing, |d| {
                d.bg(rgb(PICK))
                    .border_0()
                    .border_l_4()
                    .border_color(rgb(INK))
                    .rounded_none()
            })
            .when(reader, |d| {
                d.child(
                    div()
                        .id(("message-menu-anchor", id.0))
                        .key_context("MessageReader")
                        .absolute()
                        .right(px(176.))
                        .top(menu_offset)
                        .size(px(1.))
                        .track_focus(&self.reading)
                        .tab_index(0)
                        .context_menu(self.menu(&item, &place.content, cx.weak_entity())),
                )
            })
            .on_hover(cx.listener(move |s, over: &bool, _, cx| {
                if *over {
                    s.hover = Some(key.clone())
                } else if s.hover.as_ref() == Some(&key) {
                    s.hover = None
                }
                cx.notify()
            }))
            .child(side)
            .child(content.pr(px(if wide && self.writable() { 200. } else { XS })))
            .when(wide && active && self.writable(), |d| {
                d.child(self.tools(&item, cx))
            })
            .context_menu(menu)
            .into_any_element()
    }

    fn spoken(&self, item: &Message, visible: &str) -> String {
        let mut parts = Vec::new();
        if let Some(reply) = &item.reply_context {
            parts.push(format!("Trả lời {}", reply.sender_name))
        }
        if let Some(source) = &item.forward_context {
            let text = Rich::parse(&source.text).text;
            parts.push(format!("Chuyển tiếp từ {}: {text}", source.sender_name))
        }
        if !item.content.is_empty() {
            parts.push(visible.to_owned())
        }
        parts.extend(
            item.attachments
                .iter()
                .map(|file| format!("Tệp {}", file.file_name)),
        );
        if item.time_edited.is_some() {
            parts.push("Đã sửa".into())
        }
        parts.join(". ")
    }

    fn picture(&mut self, file: &Attachment, cx: &mut Context<Self>) -> Option<Arc<Image>> {
        let mime = file.mime_type.clone();
        let video = mime.starts_with("video/");
        if (!video && !file.mime_type.starts_with("image/")) || file.file_size_bytes > PICTURE {
            return None;
        }
        let id = file.attachment_id;
        if let Some(known) = self.pictures.get(&id) {
            return known.image();
        }
        let request = Arc::new(());
        self.pictures.insert(id, Picture::Loading(request.clone()));
        let auth = self.auth.clone();
        let request_guard = Arc::downgrade(&request);
        let task = net::spawn(async move {
            use super::player::DECODERS;
            let _permit = if video {
                Some(DECODERS.acquire().await.ok()?)
            } else {
                None
            };
            if request_guard.strong_count() == 1 {
                return None;
            }
            let bytes = auth.image(&format!("attachments/{id}/url")).await.ok()?;
            if video {
                return tokio::task::spawn_blocking(move || super::player::poster(&bytes, &mime))
                    .await
                    .ok()
                    .flatten();
            }
            let format = image_format(&bytes)?;
            Some(Arc::new(Image::from_bytes(format, bytes)))
        });
        cx.spawn(async move |this, cx| {
            let image = task.await.ok().flatten();
            this.update(cx, |s, cx| {
                if !Picture::finish(s.pictures.get_mut(&id), &request, image) {
                    return;
                }
                s.arrange();
                cx.notify()
            })
            .ok();
        })
        .detach();
        None
    }

    fn tools(&self, item: &Message, cx: &mut Context<Self>) -> impl IntoElement {
        let id = item.message_id;
        let small = |name: &'static str, image, label: &'static str| {
            Button::new((name, id.0))
                .ghost()
                .h(px(GUTTER - 2.))
                .px(px(XS))
                .icon(icon(image))
                .label(label)
                .tooltip(label)
        };
        row()
            .absolute()
            .top(px(0.))
            .right(px(XS))
            .rounded(px(RADIUS))
            .border_1()
            .border_color(rgb(BORDER))
            .bg(rgb(PAPER))
            .child(
                small("react", IconName::FaceSlightlySmilingPlus, "Thả cảm xúc")
                    .on_click(cx.listener(move |s, _, w, cx| s.pick_reaction(id, w, cx))),
            )
            .child(
                small("reply", IconName::Reply, "Trả lời")
                    .on_click(cx.listener(move |s, _, w, cx| s.reply(id, w, cx))),
            )
    }

    fn menu(
        &self,
        item: &Message,
        content: &Rc<Content>,
        this: WeakEntity<Self>,
    ) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static {
        let writable = self.writable();
        let own = item.sender_id == self.me();
        let delete = writable && (own || self.moderates());
        let item = item.clone();
        let content = Rc::clone(content);
        move |menu, _, _| {
            let id = item.message_id;
            let act =
                |label: &'static str,
                 image: IconName,
                 run: fn(&mut Self, Id, &mut Window, &mut Context<Self>)| {
                    let this = this.clone();
                    choice(label, Some(image)).then(move |w, cx| {
                        this.update(cx, |s, cx| run(s, id, w, cx)).ok();
                    })
                };
            let copy = |label: &'static str, image, text: String, notice: &'static str| {
                let this = this.clone();
                choice(label, Some(image)).then(move |_, cx| {
                    let text = text.clone();
                    this.update(cx, |s, cx| s.tell(|s, cx| s.copy(text, notice, cx), cx))
                        .ok();
                })
            };
            let excerpt = content
                .rich
                .text
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            let context = if excerpt.is_empty() {
                format!("Tin #{}", item.room_sequence)
            } else {
                excerpt.chars().take(28).collect()
            };
            menu.label(context)
                .when(writable, |menu| {
                    menu.item(act("Trả lời", IconName::Reply, Self::reply))
                        .when(item.attachments.is_empty(), |menu| {
                            menu.item(act("Chuyển tiếp…", IconName::Forward, Self::forward))
                        })
                        .when_some(item.reply_context.as_ref(), |menu, reply| {
                            let (this, source) = (this.clone(), reply.message_id);
                            menu.item(choice("Tới tin gốc", Some(IconName::CornerLeftUp)).then(
                                move |w, cx| {
                                    let goal = Goal::Message(source);
                                    this.update(cx, |s, cx| s.seek(goal, w, cx)).ok();
                                },
                            ))
                        })
                        .when(own && item.forward_context.is_none(), |menu| {
                            menu.item(act("Sửa tin", IconName::Pencil, Self::edit))
                        })
                        .item(act(
                            "Thả cảm xúc…",
                            IconName::FaceSlightlySmilingPlus,
                            Self::pick_reaction,
                        ))
                })
                .when(!item.reaction_counts.is_empty(), |menu| {
                    menu.item(act(
                        "Xem biểu cảm",
                        IconName::FaceSlightlySmilingPlus,
                        Self::show_reactions,
                    ))
                })
                .when(!item.content.is_empty(), |menu| {
                    menu.item(copy(
                        "Sao chép nội dung",
                        IconName::Copy,
                        content.rich.text.clone(),
                        "Đã sao chép nội dung tin.",
                    ))
                })
                .when(!own, |menu| {
                    menu.item(act("Hồ sơ người gửi", IconName::User, Self::sender))
                })
                .when(delete, |menu| {
                    menu.separator()
                        .item(act("Xóa tin nhắn…", IconName::Trash, Self::delete))
                })
                .label("↑ ↓ chọn · Enter mở · Esc đóng")
        }
    }

    fn reaction_row(
        &self,
        item: &Message,
        visible: &str,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let id = item.message_id;
        let context = super::reaction_context(visible, item.room_sequence);
        row().gap(px(S)).pt(px(XS)).child(
            row()
                .flex_wrap()
                .gap(px(XS))
                .children(
                    item.reaction_counts
                        .iter()
                        .enumerate()
                        .map(|(at, (emoji, count))| {
                            let mine = item.my_reaction.as_ref() == Some(emoji);
                            let chosen = emoji.clone();
                            let key = format!("reaction-{id}-{at}");
                            div()
                                .id(gpui::ElementId::Name(key.into()))
                                .tooltip(self.reaction_preview(id, emoji.clone(), *count))
                                .child(
                                    Button::new("react")
                                        .h(px(GUTTER - XS))
                                        .px(px(S))
                                        .when(mine, |b| {
                                            b.border_2().border_color(rgb(INK)).bg(rgb(PICK))
                                        })
                                        .accessibility_label(format!(
                                            "{emoji} {count} lượt cho {context}{}",
                                            if mine {
                                                ", có bạn. Bấm để gỡ"
                                            } else {
                                                ". Bấm để thả"
                                            }
                                        ))
                                        .disabled(!self.writable())
                                        .child(
                                            row()
                                                .gap(px(XS))
                                                .text_color(rgb(INK))
                                                .child(caption(emoji.clone(), LABEL, INK))
                                                .child(caption(count.to_string(), SMALL, INK))
                                                .when(mine && self.writable(), |d| {
                                                    d.child(caption("· Gỡ", TIME, INK))
                                                }),
                                        )
                                        .on_click(cx.listener(move |s, _, _, cx| {
                                            s.react(id, chosen.clone(), cx)
                                        })),
                                )
                        }),
                ),
        )
    }

    pub fn file(&self, file: &Attachment, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let id = file.attachment_id;
        let saving = self.storing == Some(id);
        let this = cx.weak_entity();
        let chosen = file.clone();
        let size = files::size(file.file_size_bytes);
        let button = Button::new(("file", id.0))
            .h(px(ENTRY - S))
            .max_w(px(FORM))
            .px(px(M))
            .loading(saving)
            .disabled(self.storing.is_some())
            .accessibility_label(format!("Lưu tệp {}, {size}", file.file_name))
            .child(
                row()
                    .w_full()
                    .gap(px(M))
                    .min_w_0()
                    .child(icon(match file.mime_type.starts_with("image/") {
                        true => IconName::Image,
                        false => IconName::File,
                    }))
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .items_start()
                            .child(clipped(file.file_name.clone(), LABEL, INK).max_w_full())
                            .child(caption(
                                match saving {
                                    true => "Đang lưu…".into(),
                                    false => size,
                                },
                                TIME,
                                DIM,
                            )),
                    )
                    .child(icon(IconName::Download)),
            );
        opens(button, Anchor::TopLeft, move |menu, _, _| {
            let save = |label: &'static str, image, choose: bool| {
                let (this, file) = (this.clone(), chosen.clone());
                choice(label, Some(image)).then(move |w, cx| {
                    this.update(cx, |s, cx| s.save_file(&file, choose, w, cx))
                        .ok();
                })
            };
            menu.item(save("Lưu vào Downloads", IconName::Download, false))
                .item(save("Lưu ở nơi khác…", IconName::FolderOpen, true))
        })
    }

    fn outgoing_row(
        &self,
        at: usize,
        place: &Row,
        reader: bool,
        w: &Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let item = &self.waiting[at];
        let shown = Shown {
            key: place.key.clone(),
            person: self.data.profile.clone(),
            time: item.time,
            leads: place.leads,
            edited: false,
        };
        let (side, content) = self.frame(&shown, false, cx);
        let status = match &item.state {
            Delivery::Queued => "Đang chờ gửi".to_owned(),
            Delivery::Uploading => "Đang tải tệp lên…".to_owned(),
            Delivery::Sending => "Đang gửi…".to_owned(),
            Delivery::Failed(reason) => format!("Chưa gửi được. {reason} Bạn có thể gửi lại."),
        };
        let failed = matches!(item.state, Delivery::Failed(_));
        let (again, drop) = (item.client.clone(), item.client.clone());
        let files = item.files.iter().enumerate().map(|(index, file)| {
            if file.mime.starts_with("video/") {
                let picture = self
                    .pending_movies
                    .get(&(item.client.clone(), index))
                    .cloned();
                return movie(picture).into_any_element();
            }
            if file.mime.starts_with("image/") {
                return img(file.path.clone())
                    .max_w(px(FORM))
                    .max_h(px(SIDE))
                    .rounded(px(RADIUS))
                    .into_any_element();
            }
            row()
                .gap(px(S))
                .child(icon(IconName::Paperclip))
                .child(clipped(file.name.clone(), LABEL, INK))
                .child(caption(files::size(file.size), TIME, DIM))
                .into_any_element()
        });
        let content = content
            .children(
                item.reply
                    .as_ref()
                    .map(|reply| quote(format!("Trả lời {}", reply.sender_name), reply)),
            )
            .children(self.body(&shown.key, &place.content, None, cx))
            .children(files)
            .child(
                row()
                    .gap(px(XS))
                    .child(
                        icon(match failed {
                            true => IconName::CircleAlert,
                            false => IconName::Clock,
                        })
                        .size(px(LABEL)),
                    )
                    .child(
                        caption(status.clone(), SMALL, if failed { INK } else { DIM })
                            .min_w_0()
                            .when(failed, |d| d.font_weight(FontWeight::SEMIBOLD)),
                    ),
            )
            .when(failed, |d| {
                d.child(
                    row()
                        .gap(px(S))
                        .child(
                            Button::new(gpui::ElementId::Name(format!("again-{again}").into()))
                                .large()
                                .h(px(MARK))
                                .icon(icon(IconName::RotateCcw))
                                .label("Gửi lại")
                                .when(reader, |b| b.track_focus(&self.retry_focus))
                                .on_click(cx.listener(move |s, _, w, cx| s.retry(&again, w, cx))),
                        )
                        .child(
                            Button::new(gpui::ElementId::Name(format!("drop-{drop}").into()))
                                .large()
                                .ghost()
                                .h(px(MARK))
                                .label("Bỏ tin này…")
                                .on_click(cx.listener(move |s, _, w, cx| s.discard(&drop, w, cx))),
                        ),
                )
            });
        let focused = reader && self.reading.is_focused(w);
        let this = cx.weak_entity();
        let client = item.client.clone();
        row()
            .id(gpui::ElementId::Name(format!("own-{}", item.client).into()))
            .role(gpui::Role::ListItem)
            .aria_label(format!("Bạn. {}. {status}", place.content.rich.text))
            .w_full()
            .min_h(px(if looks().condensed { PAD } else { MARK }))
            .items_start()
            .gap(px(M))
            .px(px(M - 2.))
            .py(px(if looks().condensed { 0. } else { XS }))
            .border_2()
            .rounded(px(RADIUS))
            .border_color(rgb(if focused { INK } else { PAPER }))
            .when(reader, |d| d.track_focus(&self.reading).tab_index(0))
            .child(side)
            .child(content)
            .context_menu(move |menu, _, _| {
                let act = |label: &'static str,
                           image: IconName,
                           run: fn(&mut Self, &str, &mut Window, &mut Context<Self>)| {
                    let (this, client) = (this.clone(), client.clone());
                    choice(label, Some(image)).then(move |w, cx| {
                        this.update(cx, |s, cx| run(s, &client, w, cx)).ok();
                    })
                };
                menu.when(failed, |menu| {
                    menu.item(act("Gửi lại", IconName::RotateCcw, Self::retry))
                        .item(act("Bỏ tin này…", IconName::Trash, Self::discard))
                })
            })
            .into_any_element()
    }
}

impl Workspace {
    pub fn keep_draft(&mut self, room: Id, text: String) {
        let drafts = &mut self.saved.drafts;
        let changed = match text.is_empty() {
            true => drafts.remove(&room).is_some(),
            false => drafts.insert(room, text.clone()).as_ref() != Some(&text),
        };
        if changed {
            self.keep()
        }
    }
}
