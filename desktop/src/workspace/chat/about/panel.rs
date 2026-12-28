use super::*;
use gpui::Div;
use gpui_component::Disableable;

const PAGE: usize = 20;

impl About {
    pub(super) fn panel(&self, w: &Window, cx: &mut Context<Self>) -> Div {
        let query = self.query.read(cx).value();
        let chat = self.chat.read(cx);
        let workspace = chat.workspace.upgrade().unwrap();
        let more = chat.thread.more;
        let loading = matches!(chat.older, Older::Loading);
        let mut lines = self.lines(cx);

        if self.oldest {
            lines.reverse();
        }
        let count = lines.len();
        let selected = self.selected.min(count.saturating_sub(1));
        let page = selected / PAGE;
        let pages = count.div_ceil(PAGE);
        let filters = self.filters.count();
        let summary = self.filters.summary(chat);
        let bold = HighlightStyle {
            font_weight: Some(FontWeight::BOLD),
            ..Default::default()
        };
        let rows: Vec<_> = lines
            .into_iter()
            .enumerate()
            .skip(page * PAGE)
            .take(PAGE)
            .map(|(at, (id, person, time, text, context))| {
                let marks = spans(&query, &text).into_iter().map(|r| (r, bold));
                let line = StyledText::new(text.clone()).with_highlights(marks);
                let selected = at == selected;
                let card = row()
                    .id(("hit", id.0))
                    .role(gpui::Role::Button)
                    .aria_label(format!("{} · {time} · {text}", person.full_name))
                    .items_start()
                    .gap(px(S))
                    .p(px(S))
                    .w_full()
                    .flex_none()
                    .rounded(px(RADIUS))
                    .border_1()
                    .border_color(rgb(LINE))
                    .bg(rgb(if selected { PICK } else { PANEL }))
                    .cursor_pointer()
                    .hover(|d| d.bg(rgb(PICK)))
                    .child(workspace.read(cx).portrait(&person, 32., false))
                    .child(
                        col()
                            .min_w_0()
                            .flex_1()
                            .gap(px(XS))
                            .child(
                                row()
                                    .gap(px(S))
                                    .child(
                                        clipped(person.full_name, LABEL, INK)
                                            .font_weight(FontWeight::SEMIBOLD)
                                            .flex_1(),
                                    )
                                    .child(clipped(time, TIME, DIM)),
                            )
                            .when(!text.is_empty(), |d| {
                                d.child(
                                    div()
                                        .text_size(px(LABEL))
                                        .line_height(px(21.))
                                        .whitespace_normal()
                                        .line_clamp(3)
                                        .child(line),
                                )
                            })
                            .children(self.previews(id, cx))
                            .when_some(context.filter(|_| selected), |d, c| {
                                d.child(clipped(c, TIME, DIM))
                            }),
                    )
                    .on_click(self.reach(id, cx));
                kept(("keep-hit", id.0), &self.result_scroll, selected, card).into_any_element()
            })
            .collect();
        let hunting = self.hunting;

        let width = (w.viewport_size().width * 0.31).clamp(px(300.), px(436.));
        col()
            .w(width)
            .flex_none()
            .h_full()
            .min_h_0()
            .border_l_1()
            .border_color(rgb(LINE))
            .bg(rgb(PAPER))
            .p(px(M))
            .gap(px(S))
            .child(self.toolbar(count, filters, summary, cx))
            .when(count == 0, |d| {
                d.child(
                    LiveRegion::new(
                        "empty",
                        if hunting {
                            "Đang tìm tin cũ hơn…"
                        } else if more {
                            "Chưa có kết quả. Thử tải tin cũ hơn."
                        } else if filters > 0 {
                            "Không có kết quả. Thử bỏ bớt bộ lọc."
                        } else {
                            "Không có kết quả. Thử từ khóa khác."
                        },
                    )
                    .text_size(px(LABEL)),
                )
            })
            .child(
                pane(
                    &self.result_scroll,
                    col()
                        .id("results")
                        .role(gpui::Role::List)
                        .aria_label("Kết quả")
                        .size_full()
                        .gap(px(S))
                        .pr(px(XS))
                        .children(rows),
                )
                .flex_1(),
            )
            .when(more, |d| {
                d.child(
                    Button::new("older")
                        .map(|b| search_control(b, cx))
                        .h(px(MARK))
                        .loading(loading && !hunting)
                        .label(if hunting {
                            "Dừng tìm"
                        } else {
                            "Tải tin cũ hơn"
                        })
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.hunting = false;
                            if !hunting {
                                s.chat.update(cx, |c, cx| c.load_older(w, cx))
                            }
                            cx.notify()
                        })),
                )
            })
            .when(pages > 1, |d| d.child(self.pagination(page, pages, cx)))
    }
    fn previews(&self, id: Id, cx: &mut Context<Self>) -> Option<impl IntoElement + use<>> {
        self.chat.update(cx, |chat, cx| {
            let item = chat.thread.find(id)?;
            let rich = markup::Rich::parse(&item.content);
            let files = item.attachments.clone();
            let mut previews = Vec::new();
            if matches!(self.kind, Kind::Messages | Kind::Links)
                && let Some(link) = chat.preview(id, rich.links.first().map(|(_, url)| url), cx)
            {
                previews.push(link.into_any_element());
            }
            for file in files
                .iter()
                .filter(|f| self.kind == Kind::Messages || attachment_kind(f) == self.kind)
            {
                previews.push(chat.attachment(file, true, cx));
            }
            (!previews.is_empty()).then(|| {
                col()
                    .id(("preview", id.0))
                    .gap(px(XS))
                    .min_w_0()
                    .children(previews)
                    .on_click(|_, _, cx| cx.stop_propagation())
            })
        })
    }

    fn toolbar(&self, count: usize, filters: usize, summary: String, cx: &Context<Self>) -> Div {
        let oldest = self.oldest;
        let tabs = [
            (Kind::Messages, "Tin nhắn"),
            (Kind::Media, "Ảnh"),
            (Kind::Video, "Video"),
            (Kind::Links, "Link"),
            (Kind::Files, "Tệp"),
        ]
        .into_iter()
        .map(|(kind, label)| {
            tab(label, label, self.kind == kind)
                .px(px(XS))
                .on_click(cx.listener(move |s, _, w, cx| {
                    s.kind = kind;
                    s.seek(w, cx)
                }))
        });
        col()
            .gap(px(S))
            .child(
                row()
                    .gap(px(XS))
                    .child(
                        clipped(format!("{count} kết quả"), LABEL, INK)
                            .font_weight(FontWeight::SEMIBOLD)
                            .flex_1(),
                    )
                    .child(
                        Button::new("refine")
                            .map(|b| search_control(b, cx))
                            .h(px(MARK))
                            .label(if filters == 0 {
                                "Bộ lọc".to_owned()
                            } else {
                                format!("Bộ lọc ({filters})")
                            })
                            .on_click(cx.listener(|s, _, w, cx| s.advanced(w, cx))),
                    )
                    .child(
                        Button::new("sort")
                            .map(|b| search_control(b, cx))
                            .h(px(MARK))
                            .label(if oldest { "Cũ nhất" } else { "Mới nhất" })
                            .tooltip("Đổi thứ tự kết quả")
                            .on_click(cx.listener(|s, _, _, cx| {
                                s.oldest = !s.oldest;
                                s.selected = 0;
                                cx.notify()
                            })),
                    ),
            )
            .when(filters == 0, |d| {
                d.child(row().justify_between().children(tabs))
            })
            .when(filters > 0, |d| {
                d.child(row().child(clipped(summary, LABEL, DIM).flex_1()).child(
                    tool("clear-filter", IconName::X, "Xóa bộ lọc").on_click(cx.listener(
                        |s, _, w, cx| {
                            s.filters = Filters::default();
                            s.seek(w, cx)
                        },
                    )),
                ))
            })
    }
    fn pagination(&self, page: usize, pages: usize, cx: &Context<Self>) -> Div {
        row()
            .justify_between()
            .border_t_1()
            .border_color(rgb(LINE))
            .pt(px(S))
            .child(
                tool("previous-page", IconName::ChevronLeft, "Trang trước")
                    .disabled(page == 0)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.selected = page.saturating_sub(1) * PAGE;
                        cx.notify()
                    })),
            )
            .children((page.saturating_sub(2)..pages.min(page + 3)).map(|p| {
                Button::new(("page", p))
                    .ghost()
                    .size(px(MARK))
                    .label((p + 1).to_string())
                    .when(p == page, |b| b.primary())
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.selected = p * PAGE;
                        cx.notify()
                    }))
            }))
            .child(
                tool("next-page", IconName::ChevronRight, "Trang tiếp")
                    .disabled(page + 1 >= pages)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.selected = (page + 1) * PAGE;
                        cx.notify()
                    })),
            )
    }
}
