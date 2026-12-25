use gpui::{Context, Focusable, Window, div, prelude::*, px};
use gpui_component::{
    Disableable, Sizable, WindowExt,
    button::{Button, ButtonVariants},
    input::Textarea,
};
use gpui_kit_assets::IconName;

use super::{Chat, Mode, Stage, row::quote};
use crate::{
    design::*,
    markup::{self, Style},
    net::files,
    password_form::alert,
    workspace::parts::*,
};

pub(super) const PAGE: usize = 16;
pub(super) const EMOJI: [(&str, &str); 32] = [
    ("😀", "Cười tươi"),
    ("😂", "Cười chảy nước mắt"),
    ("🥹", "Xúc động"),
    ("😊", "Mỉm cười"),
    ("😍", "Mê tít"),
    ("🤔", "Suy nghĩ"),
    ("😮", "Ngạc nhiên"),
    ("😢", "Buồn"),
    ("❤️", "Trái tim"),
    ("👍", "Thích"),
    ("🙌", "Hoan hô"),
    ("🙏", "Cảm ơn"),
    ("🎉", "Chúc mừng"),
    ("🔥", "Tuyệt vời"),
    ("✨", "Lấp lánh"),
    ("🚀", "Bứt phá"),
    ("🤣", "Cười lăn"),
    ("😅", "Cười ngượng"),
    ("🥰", "Yêu mến"),
    ("😎", "Ngầu"),
    ("😴", "Buồn ngủ"),
    ("😭", "Khóc"),
    ("😡", "Tức giận"),
    ("🤗", "Ôm"),
    ("👏", "Vỗ tay"),
    ("👋", "Chào"),
    ("👌", "Đồng ý"),
    ("💪", "Cố lên"),
    ("🤝", "Bắt tay"),
    ("✅", "Hoàn thành"),
    ("💡", "Ý tưởng"),
    ("☕", "Cà phê"),
];

pub(super) fn emoji_target(at: usize, key: &str) -> Option<usize> {
    let offset = match key {
        "left" => -1,
        "right" => 1,
        "up" => -8,
        "down" => 8,
        "home" => return Some(0),
        "end" => return Some(EMOJI.len() - 1),
        _ => return None,
    };
    Some((at as isize + offset).rem_euclid(EMOJI.len() as isize) as usize)
}

#[test]
fn emoji_navigation_reaches_each_row_and_wraps() {
    assert_eq!(emoji_target(0, "down"), Some(8));
    assert_eq!(emoji_target(8, "right"), Some(9));
    assert_eq!(emoji_target(0, "left"), Some(31));
    assert_eq!(emoji_target(31, "right"), Some(0));
    assert_eq!(emoji_target(7, "up"), Some(31));
    assert_eq!(emoji_target(0, "enter"), None);
}

impl Chat {
    fn mark_up(&mut self, style: Style, w: &mut Window, cx: &mut Context<Self>) {
        self.draft.update(cx, |draft, cx| {
            let range = draft.selected_range();
            let text = draft.value();
            let chosen = text.get(range.clone()).unwrap_or_default();
            if chosen.trim().is_empty() {
                let pair = markup::wrap("x", style).replace('x', "");
                let middle = range.start + pair.len() / 2;
                draft.replace(pair, w, cx);
                draft.set_selected_range(middle..middle, cx);
            } else {
                let next = markup::wrap(chosen, style);
                let end = range.start + next.len();
                draft.replace(next, w, cx);
                draft.set_selected_range(range.start..end, cx);
            }
            draft.focus(w, cx)
        });
        self.keep_draft(cx);
        cx.notify()
    }

    pub fn insert(&mut self, text: &str, w: &mut Window, cx: &mut Context<Self>) {
        self.draft.update(cx, |draft, cx| {
            draft.replace(text.to_owned(), w, cx);
            draft.focus(w, cx)
        });
        self.keep_draft(cx);
        cx.notify()
    }

    fn context(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let (body, label) = match &self.mode {
            Mode::Write => return None,
            Mode::Reply(reply) => (
                quote(format!("Trả lời {}", reply.sender_name), reply),
                "Hủy trả lời (Esc)",
            ),
            Mode::Edit { id, .. } => (
                row()
                    .gap(px(S))
                    .child(icon(IconName::Pencil))
                    .child(caption(
                        self.thread.find(*id).map_or_else(
                            || "Đang sửa tin nhắn".to_owned(),
                            |item| format!("Đang sửa tin nhắn #{}", item.room_sequence),
                        ),
                        LABEL,
                        INK,
                    )),
                "Hủy sửa (Esc)",
            ),
        };
        Some(
            row()
                .w_full()
                .gap(px(S))
                .pl(px(S))
                .pb(px(S))
                .child(body.flex_1())
                .child(
                    tool("cancel-context", IconName::X, label)
                        .size(px(GUTTER))
                        .when(matches!(self.mode, Mode::Edit { .. }), |b| {
                            b.w(px(96.)).label("Hủy sửa")
                        })
                        .on_click(cx.listener(|s, _, w, cx| s.cancel(w, cx))),
                ),
        )
    }

    fn attached(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        (!self.files.is_empty()).then(|| {
            row()
                .id("attached")
                .role(gpui::Role::List)
                .aria_label("Tệp sẽ gửi")
                .w_full()
                .flex_wrap()
                .gap(px(S))
                .pb(px(S))
                .children(self.files.iter().enumerate().map(|(at, file)| {
                    row()
                        .id(("attached", at))
                        .role(gpui::Role::ListItem)
                        .aria_label(format!("{}, {}", file.name, files::size(file.size)))
                        .max_w(px(SIDE))
                        .gap(px(S))
                        .pl(px(S))
                        .rounded(px(RADIUS))
                        .border_1()
                        .border_color(rgb(BORDER))
                        .child(icon(IconName::Paperclip))
                        .child(clipped(file.name.clone(), SMALL, INK).flex_1())
                        .child(caption(files::size(file.size), TIME, DIM))
                        .child(
                            tool(("detach", at), IconName::X, format!("Gỡ {}", file.name))
                                .size(px(GUTTER))
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    s.files.remove(at);
                                    s.problem = None;
                                    s.write(w, cx);
                                    cx.notify()
                                })),
                        )
                }))
        })
    }

    fn emoji_button(&self, cx: &mut Context<Self>) -> impl IntoElement {
        Button::new("emoji-button")
            .ghost()
            .h(px(AIR))
            .px(px(XS))
            .icon(icon(IconName::FaceSlightlySmiling))
            .label("Emoji")
            .accessibility_label(if self.emoji_open {
                "Đóng bảng biểu tượng"
            } else {
                "Chèn biểu tượng"
            })
            .when(self.emoji_open, |b| {
                b.bg(rgb(PICK)).border_1().border_color(rgb(INK))
            })
            .on_click(cx.listener(|s, _, w, cx| {
                s.emoji_open = !s.emoji_open;
                if s.emoji_open {
                    s.emoji_page = 0;
                    w.focus(&s.emoji_focus[0], cx)
                } else {
                    s.write(w, cx)
                }
                cx.notify()
            }))
    }

    fn emojis(&self, selected: Option<usize>, cx: &mut Context<Self>) -> impl IntoElement {
        let page = self.emoji_page;
        col()
            .w_full()
            .child(
                row()
                    .id("emojis")
                    .role(gpui::Role::Group)
                    .aria_label("Chèn biểu tượng, Esc để đóng")
                    .w_full()
                    .max_w(px(AIR * 8. + 2.))
                    .mt(px(S))
                    .pt(px(XS))
                    .mx_auto()
                    .flex_wrap()
                    .justify_center()
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .children(EMOJI.iter().enumerate().skip(page * PAGE).take(PAGE).map(
                        |(at, (emoji, name))| {
                            Button::new(*name)
                                .ghost()
                                .size(px(AIR))
                                .tooltip(*name)
                                .accessibility_label(*name)
                                .track_focus(&self.emoji_focus[at])
                                .when(selected == Some(at), |b| {
                                    b.bg(rgb(PICK)).border_2().border_color(rgb(INK))
                                })
                                .child(caption(*emoji, TITLE, INK))
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    s.emoji_open = false;
                                    s.insert(emoji, w, cx)
                                }))
                        },
                    )),
            )
            .child(
                row()
                    .justify_center()
                    .gap(px(S))
                    .child(caption(format!("Trang {}/2", page + 1), TIME, DIM))
                    .child(
                        Button::new("emoji-page")
                            .h(px(MARK - S))
                            .label(if page == 0 {
                                "Trang sau"
                            } else {
                                "Trang trước"
                            })
                            .on_click(cx.listener(|s, _, w, cx| {
                                s.emoji_page = 1 - s.emoji_page;
                                w.focus(&s.emoji_focus[s.emoji_page * PAGE], cx);
                                cx.notify();
                            })),
                    ),
            )
    }

    pub fn composer(
        &mut self,
        name: &str,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        if !self.writable() {
            return row()
                .flex_shrink_0()
                .w_full()
                .max_w(px(THREAD))
                .gap(px(S))
                .px(px(GUTTER))
                .py(px(L))
                .border_t_1()
                .border_color(rgb(LINE))
                .child(icon(IconName::Lock))
                .child(text(self.closed(), LABEL, DIM).flex_1().min_w_0())
                .children(
                    self.info()
                        .and_then(|room| self.data.dm_peer(room))
                        .cloned()
                        .map(|person| {
                            let blocked = self.data.blocks.contains(&person.user_id);
                            Button::new("peer")
                                .large()
                                .h(px(AIR))
                                .label(match blocked {
                                    true => "Bỏ chặn…",
                                    false => "Kết bạn lại…",
                                })
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    s.show_person(person.clone(), w, cx)
                                }))
                        }),
                )
                .into_any_element();
        }
        let content = self.draft.read(cx).value();
        let length = content.chars().count();
        let over = length > markup::LIMIT;
        let editing = matches!(self.mode, Mode::Edit { .. });
        let empty = markup::blank(&content) && (editing || self.files.is_empty());
        let selected = self
            .emoji_focus
            .iter()
            .position(|handle| handle.is_focused(w));
        let dialog = w.has_active_dialog(cx);
        let ready = !dialog
            && selected.is_none()
            && !self.reading.contains_focused(w, cx)
            && matches!(self.stage, Stage::Ready)
            && !empty
            && !over
            && !self.saving;
        let focused = self.draft.focus_handle(cx).is_focused(w);
        let style = |id: &'static str, label: &'static str, style| {
            Button::new(id)
                .ghost()
                .h(px(AIR))
                .px(px(S))
                .accessibility_label(label)
                .child(
                    caption(label, SMALL, INK)
                        .when(id == "bold", |d| d.font_weight(gpui::FontWeight::BOLD))
                        .when(id == "italic", |d| d.italic()),
                )
                .on_click(cx.listener(move |s, _, w, cx| s.mark_up(style, w, cx)))
        };
        let (bold, italic, code) = (
            style("bold", "Đậm", Style::Bold),
            style("italic", "Nghiêng", Style::Italic),
            style("code", "Đoạn mã", Style::Code),
        );
        let problem = match over {
            true => Some(format!(
                "Tin dài {length} ký tự. Rút xuống còn 4000 để gửi."
            )),
            false => self.problem.clone(),
        };
        let reading = self.reading.contains_focused(w, cx);
        let reading = self.position().filter(|_| reading).map(|at| at + 1);
        let in_search = reading.is_some_and(|at| match self.rows[at - 1].source {
            super::Source::Sent(i) => self
                .search
                .as_ref()
                .is_some_and(|search| search.id == self.thread.items[i].message_id),
            _ => false,
        });
        let send = match editing {
            true => "Lưu tin đã sửa (Enter)",
            false => "Gửi tin nhắn (Enter)",
        };
        col()
            .flex_shrink_0()
            .w_full()
            .max_w(px(THREAD))
            .px(px(GUTTER))
            .pb(px(M))
            .gap(px(XS))
            .children(problem.map(alert))
            .children(self.consent_panel(w, cx))
            .when(reading.is_none(), |d| d.children(self.hint_card(cx)))
            .when(reading.is_some(), |d| {
                let pending=reading.is_some_and(|at|matches!(self.rows[at-1].source,super::Source::Waiting(_)));
                let preview = if empty && pending {"Nội dung vẫn được giữ để gửi lại.".to_owned()} else if empty { "Chưa có bản nháp".to_owned() } else if markup::blank(&content) {format!("Bản nháp · {} tệp",self.files.len())} else { format!("Bản nháp · {}",content.lines().next().unwrap_or_default()) };
                d.child(row().w_full().h(px(2. * AIR + XS)).border_t_1().border_color(rgb(LINE)).py(px(S)).gap(px(S))
                    .child(col().flex_1().min_w_0()
                        .child(strong(match reading.map(|i| &self.rows[i-1].source) {
                            _ if in_search => "Đang đọc kết quả tìm kiếm".to_owned(),
                            Some(super::Source::Waiting(_)) => "Tin chưa gửi".to_owned(),
                            _ => "Đang đọc tin nhắn".to_owned(),
                        }, LABEL).truncate())
                        .child(clipped(preview,SMALL,DIM)))
                    .when(pending || self.reading.is_focused(w), |d|d.child(Button::new("back-to-draft").h(px(AIR)).label(if empty {"Về ô soạn (Esc)"} else {"Về bản nháp (Esc)"}).tooltip("Quay lại ô soạn (Esc)").on_click(cx.listener(|s,_,w,cx|{s.cursor=None;s.write(w,cx);cx.notify()})))))
            })
            .when(reading.is_none(),|d|d.child(
                col()
                    .on_action(|_: &gpui_component::input::Enter, _, cx| cx.stop_propagation())
                    .w_full()
                    .rounded(px(BOX))
                    .border_1()
                    .p(px(S))
                    .border_color(rgb(BORDER))
                    .when(focused, |d| {
                        d.border_2().border_color(rgb(INK)).p(px(S - 1.))
                    })
                    .children(self.context(cx))
                    .children(self.attached(cx))
                    .child(
                        div().w_full().px(px(XS)).child(crate::edit::area(
                            &self.draft,
                            Textarea::new(&self.draft)
                                .small()
                                .text_size(px(speech()))
                                .appearance(false)
                                .readonly(self.saving)
                                .aria_label(match editing {
                                    true => "Sửa tin nhắn".to_owned(),
                                    false => format!("Soạn tin nhắn trong {name}"),
                                }),
                        )),
                    )
                    .child(
                        row()
                            .w_full()
                            .pt(px(XS))
                            .when(!editing, |d| {
                                d.child(
                                    Button::new("attach").ghost().h(px(AIR)).px(px(XS)).icon(icon(IconName::Paperclip)).label("Tệp").accessibility_label("Đính kèm tệp")
                                        .on_click(cx.listener(|s, _, w, cx| s.choose_files(w, cx))),
                                )
                            })
                            .children(self.consent_button(cx))
                            .when(self.can_compose_card(), |d|d.child(
                                Button::new("living-card").ghost().h(px(AIR)).px(px(M))
                                    .label(if super::living::excerpt(&content).is_some() {"Sửa thẻ"} else {"Tạo thẻ"}).tooltip("Hẹn ăn, gom món hoặc chia tiền")
                                    .accessibility_label("Thẻ Living Chat")
                                    .on_click(cx.listener(|s,_,w,cx|s.open_card(w,cx))),
                            ))
                            .child(self.emoji_button(cx))
                            .child(bold)
                            .child(italic)
                            .child(code)
                            .child(div().flex_1())
                            .when(length > markup::LIMIT - 400, |d| {
                                d.child(
                                    caption(format!("{length}/4000"), SMALL, DIM)
                                        .pr(px(M))
                                        .when(over, |d| d.text_color(rgb(INK))),
                                )
                            })
                            .when(self.emoji_open,|d|d.child(Button::new("close-emoji").label("Đóng").h(px(AIR)).on_click(cx.listener(|s,_,w,cx|{s.emoji_open=false;s.write(w,cx);cx.notify()}))))
                            .when(!self.emoji_open,|d|d.child(
                                Button::new("send")
                                    .primary()
                                    .size(px(AIR))
                                    .when(editing, |b| b.w(px(76.)).label("Lưu"))
                                    .when(!editing && length <= markup::LIMIT - 400, |b| {
                                        b.w(px(72.)).child(caption("Gửi", SMALL, if ready { PAPER } else { DIM }))
                                    })
                                    .loading(self.saving)
                                    .icon(
                                        icon(match editing {
                                            true => IconName::Check,
                                            false => IconName::Send,
                                        })
                                        .text_color(rgb(if ready { PAPER } else { DIM })),
                                    )
                                    .tooltip(send)
                                    .accessibility_label(send)
                                    .disabled(!ready)
                                    .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
                            )),
                    )
                    .when(self.emoji_open, |d| d.child(self.emojis(selected,cx))),
            ))
            .child(text(
                match (reading, editing) {
                    (Some(at), _) if matches!(self.rows[at-1].source,super::Source::Waiting(_)) => "Tab chọn Gửi lại hoặc Bỏ tin · Enter xác nhận · Esc về ô soạn".into(),
                    _ if reading.is_some()
                        && !self.reading.is_focused(w)
                        && !w.has_active_dialog(cx) =>
                    {
                        String::new()
                    }
                    _ if self.emoji_open => format!("← ↑ ↓ → chọn{} · Esc hủy chọn\nEnter chèn và đóng bảng",selected.map_or_else(String::new,|i|format!(" {}",EMOJI[i].1))),
                    (Some(_), _) if in_search => "Enter mở Thao tác · F3 cũ hơn · Shift+F3 mới hơn".into(),
                    (Some(at), _) => format!(
                        "Tin {at}/{} · ↑ ↓ để chuyển tin · Enter để mở thao tác · Esc để về ô soạn",
                        self.rows.len()
                    ),
                    _ if !matches!(self.stage, Stage::Ready) => {
                        "Chưa tải xong tin nhắn nên chưa gửi được. Chữ bạn gõ vẫn được giữ.".into()
                    }
                    (_, true) if matches!(self.mode, Mode::Edit{id,..} if self.search.as_ref().is_some_and(|s|s.id==id && s.index().is_some())) => "Enter lưu · Esc hủy và về kết quả · Nháp được giữ".into(),
                    (_, true) => "Enter để lưu · Shift+Enter để xuống dòng · Esc để hủy".into(),
                    (_, false)
                        if self
                            .workspace
                            .upgrade()
                            .is_some_and(|s| s.read(cx).link != crate::sync::Link::Ready) =>
                    {
                        "Nếu gửi lỗi, tin được giữ lại. Chọn Gửi lại khi có mạng.".into()
                    }
                    (_, false) => {
                        "Enter gửi · Shift+Enter xuống dòng · F1 trợ giúp".into()
                    }
                },
                TIME,
                DIM,
            ).when(dialog, |d| d.invisible()).min_h(px(20.)))
            .into_any_element()
    }
}
