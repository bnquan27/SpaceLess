use super::dates::DateRule;
use super::*;
use crate::model::Person;
use gpui::Div;

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Field {
    From,
    Has,
    Mention,
}

impl Field {
    fn prefix(self) -> &'static str {
        match self {
            Self::From => "từ:",
            Self::Has => "có:",
            Self::Mention => "đề cập:",
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Data {
    Image,
    Video,
    Link,
    File,
    Forward,
}

impl Data {
    fn label(self) -> &'static str {
        match self {
            Self::Image => "hình ảnh",
            Self::Video => "video",
            Self::Link => "link",
            Self::File => "tệp",
            Self::Forward => "chuyển tiếp",
        }
    }
    fn icon(self) -> IconName {
        match self {
            Self::Image => IconName::Image,
            Self::Video => IconName::Video,
            Self::Link => IconName::Link,
            Self::File => IconName::File,
            Self::Forward => IconName::Forward,
        }
    }
    fn accepts(self, item: &Message, rich: &markup::Rich) -> bool {
        match self {
            Self::Link => !rich.links.is_empty(),
            Self::Forward => item.forward_context.is_some(),
            _ => item.attachments.iter().any(|file| {
                self == match attachment_kind(file) {
                    Kind::Media => Self::Image,
                    Kind::Video => Self::Video,
                    _ => Self::File,
                }
            }),
        }
    }
}

#[derive(Clone, PartialEq, Default)]
pub(super) struct Filters {
    from: Vec<Id>,
    has: Vec<Data>,
    mentions: Vec<String>,
    pub(super) dates: Vec<DateRule>,
}

fn mentions(rich: &markup::Rich, username: &str) -> bool {
    if username.is_empty() {
        return false;
    }
    let name_char = |c: char| c.is_alphanumeric() || matches!(c, '_' | '-' | '.');
    rich.text.match_indices('@').any(|(at, _)| {
        if rich.text[..at].ends_with(name_char)
            || rich.links.iter().any(|(range, _)| range.contains(&at))
        {
            return false;
        }
        let token = rich.text[at + 1..]
            .split(|c| !name_char(c))
            .next()
            .unwrap_or_default();
        let token = token.to_lowercase();
        let username = username.to_lowercase();
        token == username || token.trim_end_matches('.') == username
    })
}

impl Filters {
    fn for_tab(&self, kind: Kind) -> Self {
        let mut draft = self.clone();
        let data = match kind {
            Kind::Messages => return draft,
            Kind::Media => Data::Image,
            Kind::Video => Data::Video,
            Kind::Links => Data::Link,
            Kind::Files => Data::File,
        };
        draft.has = vec![data];
        draft
    }

    fn includes_day(&self, day: chrono::NaiveDate) -> bool {
        self.dates.iter().all(|r| r.includes(day))
    }
    pub(super) fn line(&self, item: &Message, query: &str) -> Option<String> {
        if !self.from.is_empty() && !self.from.contains(&item.sender_id)
            || (!self.dates.is_empty() && !self.includes_day(clock::day(item.time_created)))
        {
            return None;
        }
        let rich = markup::Rich::parse(&item.content);
        if !self.mentions.is_empty() && !self.mentions.iter().any(|name| mentions(&rich, name))
            || !self.has.is_empty() && !self.has.iter().any(|data| data.accepts(item, &rich))
        {
            return None;
        }
        if !rich.text.is_empty() && matches(query, &rich.text) {
            return Some(rich.text);
        }
        if let Some(source) = &item.forward_context {
            let text = markup::visible(&source.text);
            if matches(query, &text) && (!text.is_empty() || self.has.contains(&Data::Forward)) {
                return Some(if text.is_empty() {
                    "Chuyển tiếp".into()
                } else {
                    format!("Chuyển tiếp · {text}")
                });
            }
        }
        item.attachments
            .iter()
            .any(|file| matches(query, &file.file_name))
            .then_some(rich.text)
    }
    fn labels(&self, field: Field, chat: &Chat) -> String {
        match field {
            Field::From => self
                .from
                .iter()
                .map(|id| chat.person(*id).full_name)
                .collect::<Vec<_>>()
                .join(", "),
            Field::Has => self
                .has
                .iter()
                .map(|v| v.label())
                .collect::<Vec<_>>()
                .join(", "),
            Field::Mention => self
                .mentions
                .iter()
                .map(|name| format!("@{name}"))
                .collect::<Vec<_>>()
                .join(", "),
        }
    }
    pub(super) fn count(&self) -> usize {
        self.from.len() + self.has.len() + self.mentions.len() + self.dates.len()
    }
    pub(super) fn summary(&self, chat: &Chat) -> String {
        let mut labels = Vec::new();
        for field in [Field::From, Field::Has, Field::Mention] {
            let value = self.labels(field, chat);
            if !value.is_empty() {
                labels.push(format!("{} {value}", field.prefix()))
            }
        }
        labels.extend(self.dates.iter().map(DateRule::summary));
        labels.join(" · ")
    }
}

enum OptionRow {
    Person(Person),
    Content(Data),
}

fn toggle<T: PartialEq>(values: &mut Vec<T>, value: T) {
    if let Some(at) = values.iter().position(|v| *v == value) {
        values.remove(at);
    } else {
        values.push(value)
    }
}

impl About {
    fn options(&self, field: Field, cx: &App) -> Vec<OptionRow> {
        let term = self.narrow.read(cx).value();
        if field == Field::Has {
            return [
                Data::Image,
                Data::Video,
                Data::Link,
                Data::File,
                Data::Forward,
            ]
            .into_iter()
            .filter(|v| matches(&term, v.label()))
            .map(OptionRow::Content)
            .collect();
        }
        let chat = self.chat.read(cx);
        let Some(room) = chat.info() else {
            return vec![];
        };
        let mut people: Vec<_> =
            if let Some(channel) = room.channel_id.and_then(|id| chat.data.channel(id)) {
                channel.members.iter().map(|m| &m.person).collect()
            } else {
                room.member_ids
                    .iter()
                    .flatten()
                    .filter_map(|id| chat.data.person(*id))
                    .collect()
            };
        people.sort_by_key(|p| p.full_name.to_lowercase());
        people
            .into_iter()
            .filter(|p| {
                matches(
                    term.trim_start_matches('@'),
                    &format!("{} {}", p.full_name, p.username),
                )
            })
            .cloned()
            .map(OptionRow::Person)
            .collect()
    }

    pub(super) fn choose(&mut self, at: usize, w: &mut Window, cx: &mut Context<Self>) {
        let Some(field) = self.picking else { return };
        let Some(option) = self.options(field, cx).into_iter().nth(at) else {
            return;
        };
        let filters = self.draft.as_mut().unwrap_or(&mut self.filters);
        match option {
            OptionRow::Person(p) if field == Field::From => toggle(&mut filters.from, p.user_id),
            OptionRow::Person(p) => toggle(&mut filters.mentions, p.username),
            OptionRow::Content(v) => toggle(&mut filters.has, v),
        }
        self.picking = None;
        if self.draft.is_none() {
            self.apply(w, cx)
        }
        cx.notify()
    }
    fn apply(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if w.has_active_dialog(cx) {
            w.close_dialog(cx);
            self.refresh_workspace(cx);
        }
        self.kind = Kind::Messages;
        self.query.update(cx, |q, cx| q.focus(w, cx));
        self.seek(w, cx)
    }
    fn pick(&mut self, field: Field, w: &mut Window, cx: &mut Context<Self>) {
        self.picking = Some(field);
        self.choice = 0;
        self.narrow.update(cx, |q, cx| {
            q.set_value("", w, cx);
            q.focus(w, cx)
        });
        cx.notify()
    }

    pub(super) fn picker(&self, field: Field, height: gpui::Pixels, cx: &Context<Self>) -> Div {
        let options = self.options(field, cx);
        let count = options.len();
        let active = self.draft.as_ref().unwrap_or(&self.filters);
        let workspace = self.chat.read(cx).workspace.upgrade().unwrap();
        let rows = options.into_iter().enumerate().map(|(at, option)| {
            let line = row().gap(px(S)).w_full().min_w_0();
            let (line, checked) = match option {
                OptionRow::Person(p) => {
                    let checked = if field == Field::From {
                        active.from.contains(&p.user_id)
                    } else {
                        active.mentions.contains(&p.username)
                    };
                    (
                        line.child(workspace.read(cx).face(&p, 30.))
                            .child(
                                clipped(p.full_name, LABEL, INK)
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .max_w(px(185.)),
                            )
                            .child(clipped(p.username, LABEL, DIM).flex_1()),
                        checked,
                    )
                }
                OptionRow::Content(v) => (
                    line.child(icon(v.icon()))
                        .child(clipped(v.label(), LABEL, INK).flex_1()),
                    active.has.contains(&v),
                ),
            };
            let selected = self.choice == at;
            let b = Button::new(("option", at))
                .map(|b| search_control(b, cx).border_color(rgb(PAPER)))
                .w_full()
                .h(px(AIR))
                .when(selected, |b| b.border_color(rgb(INK)))
                .child(line.when(checked, |d| d.child(icon(IconName::Check))))
                .on_click(cx.listener(move |s, _, w, cx| s.choose(at, w, cx)));
            kept(("choice", at), &self.scroll, selected, b)
        });
        col()
            .gap(px(M))
            .on_key_down(cx.listener(move |s, e: &gpui::KeyDownEvent, _, cx| {
                if count == 0 {
                    return;
                }
                s.choice = match e.keystroke.key.as_str() {
                    "down" => (s.choice + 1) % count,
                    "up" => (s.choice + count - 1) % count,
                    _ => return,
                };
                cx.stop_propagation();
                cx.notify()
            }))
            .child(edit::field(
                &self.narrow,
                Input::new(&self.narrow)
                    .prefix(
                        div()
                            .rounded(px(XS))
                            .bg(rgb(PICK))
                            .px(px(S))
                            .child(field.prefix()),
                    )
                    .suffix(tool("back", IconName::X, "Quay lại").on_click(cx.listener(
                        |s, _, w, cx| {
                            s.picking = None;
                            s.choice = 0;
                            if s.draft.is_none() {
                                s.query.update(cx, |q, cx| q.focus(w, cx))
                            }
                            cx.notify()
                        },
                    )))
                    .aria_label(field.prefix()),
            ))
            .child(clipped(
                match field {
                    Field::From => "Từ người dùng",
                    Field::Has => "Tin nhắn có chứa",
                    Field::Mention => "Người dùng được đề cập",
                },
                SMALL,
                DIM,
            ))
            .child(pane(
                &self.scroll,
                col()
                    .id("options")
                    .max_h((height * 0.40).clamp(px(224.), px(400.)))
                    .gap(px(XS))
                    .children(rows)
                    .when(count == 0, |d| {
                        d.child(clipped("Không có kết quả. Thử từ khóa khác.", LABEL, DIM))
                    }),
            ))
    }
    pub(super) fn advanced(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.draft = Some(self.filters.for_tab(self.kind));
        self.refresh_workspace(cx);
        Self::popup(cx.entity(), w, cx);
        cx.notify()
    }
    pub(super) fn home(&self, height: gpui::Pixels, cx: &Context<Self>) -> Div {
        let choices = [
            (
                IconName::User,
                "Từ một người dùng cụ thể",
                "từ: người dùng",
                Some(Field::From),
            ),
            (
                IconName::Paperclip,
                "Bao gồm một loại dữ liệu cụ thể",
                "có: ảnh, video, link, tệp…",
                Some(Field::Has),
            ),
            (
                IconName::AtSign,
                "Đề cập một người dùng cụ thể",
                "đề cập: người dùng",
                Some(Field::Mention),
            ),
            (
                IconName::SlidersHorizontal,
                "Thêm bộ lọc",
                "Ngày gửi và các điều kiện khác",
                None,
            ),
        ];
        let chat = self.chat.read(cx);
        let rows = choices
            .into_iter()
            .enumerate()
            .map(|(i, (image, title, hint, field))| {
                Button::new(("filter", i))
                    .large()
                    .map(|b| search_control(b, cx).border_color(rgb(PAPER)))
                    .w_full()
                    .h((height * 0.060).clamp(px(46.), px(52.)))
                    .child(
                        row().w_full().gap(px(S)).child(icon(image)).child(
                            col()
                                .flex_1()
                                .min_w_0()
                                .items_start()
                                .child(clipped(title, LABEL, INK).font_weight(FontWeight::SEMIBOLD))
                                .child(clipped(hint, SMALL, DIM)),
                        ),
                    )
                    .on_click(cx.listener(move |s, _, w, cx| match field {
                        Some(f) => s.pick(f, w, cx),
                        None => s.advanced(w, cx),
                    }))
            });
        let recent = chat.search_history.iter().enumerate().map(|(i, r)| {
            let label = [r.filters.summary(chat), r.query.clone()]
                .into_iter()
                .filter(|v| !v.is_empty())
                .collect::<Vec<_>>()
                .join(" · ");
            let r = r.clone();
            Button::new(("history", i))
                .map(|b| search_control(b, cx).border_color(rgb(PAPER)))
                .w_full()
                .h(px(MARK))
                .child(
                    row()
                        .w_full()
                        .gap(px(M))
                        .child(icon(IconName::Search))
                        .child(clipped(label, LABEL, INK).flex_1()),
                )
                .on_click(cx.listener(move |s, _, w, cx| {
                    s.filters = r.filters.clone();
                    s.kind = r.kind;
                    s.query.update(cx, |q, cx| {
                        q.set_value(r.query.clone(), w, cx);
                        q.focus(w, cx)
                    });
                    s.seek(w, cx)
                }))
        });
        col()
            .gap(px(XS))
            .child(clipped("Bộ lọc", LABEL, DIM))
            .children(rows)
            .when(!chat.search_history.is_empty(), |d| {
                d.child(
                    row()
                        .mt(px(S))
                        .pt(px(S))
                        .border_t_1()
                        .border_color(rgb(LINE))
                        .child(clipped("Lịch sử", LABEL, DIM).flex_1())
                        .child(
                            tool("clear-history", IconName::Trash, "Xóa lịch sử tìm kiếm")
                                .on_click(cx.listener(|s, _, _, cx| {
                                    s.chat.update(cx, |chat, _| chat.search_history.clear());
                                    cx.notify()
                                })),
                        ),
                )
                .child(pane(
                    &self.scroll,
                    col()
                        .id("recent")
                        .max_h((height * 0.14).clamp(px(80.), px(144.)))
                        .children(recent),
                ))
            })
    }
    pub(super) fn modal(&self, draft: &Filters, w: &Window, cx: &Context<Self>) -> Div {
        let fields = [
            (
                Field::From,
                "Từ",
                "Đã gửi bởi bất kỳ người nào được chọn",
                "Chọn người gửi",
            ),
            (
                Field::Has,
                "Có",
                "Bao gồm bất kỳ loại dữ liệu nào được chọn",
                "Nội dung bất kỳ",
            ),
            (
                Field::Mention,
                "Lượt đề cập",
                "Đề cập đến bất kỳ người nào được chọn",
                "Chọn người dùng",
            ),
        ];
        let rows = fields.map(|(field, title, hint, placeholder)| {
            let label = draft.labels(field, self.chat.read(cx));
            col()
                .gap(px(XS))
                .child(clipped(title, BODY, INK).font_weight(FontWeight::SEMIBOLD))
                .child(clipped(hint, LABEL, DIM))
                .child(
                    search_control(Button::new(title), cx)
                        .w_full()
                        .h(px(AIR))
                        .child(
                            row()
                                .w_full()
                                .child(
                                    if label.is_empty() {
                                        clipped(placeholder, LABEL, DIM)
                                    } else {
                                        clipped(label, LABEL, INK)
                                    }
                                    .flex_1(),
                                )
                                .child(icon(IconName::ChevronDown)),
                        )
                        .on_click(cx.listener(move |s, _, w, cx| s.pick(field, w, cx))),
                )
        });
        col()
            .gap(px(M))
            .child(
                row()
                    .child(
                        clipped("Bộ lọc", TITLE, INK)
                            .flex_1()
                            .font_weight(FontWeight::SEMIBOLD),
                    )
                    .child(
                        tool("dismiss", IconName::X, "Hủy bỏ")
                            .on_click(cx.listener(|s, _, w, cx| s.cancel(w, cx))),
                    ),
            )
            .child(pane(
                &self.scroll,
                col()
                    .id("advanced")
                    .max_h((w.viewport_size().height * 0.60).clamp(px(365.), px(490.)))
                    .pr(px(M))
                    .gap(px(M))
                    .children(rows)
                    .child(self.date_controls(&draft.dates, search_width(w, true), cx)),
            ))
            .child(
                row()
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .pt(px(S))
                    .gap(px(S))
                    .child(
                        Button::new("reset")
                            .large()
                            .h(px(AIR))
                            .map(|b| search_control(b, cx).border_color(rgb(PAPER)))
                            .label("Xóa bộ lọc")
                            .on_click(cx.listener(|s, _, _, cx| {
                                s.draft = Some(Filters::default());
                                cx.notify()
                            })),
                    )
                    .child(div().flex_1())
                    .child(
                        search_control(Button::new("cancel"), cx)
                            .large()
                            .h(px(AIR))
                            .min_w(px(84.))
                            .label("Hủy bỏ")
                            .on_click(cx.listener(|s, _, w, cx| s.cancel(w, cx))),
                    )
                    .child(
                        Button::new("apply")
                            .large()
                            .h(px(AIR))
                            .min_w(px(130.))
                            .primary()
                            .label("Áp dụng bộ lọc")
                            .on_click(cx.listener(move |s, _, w, cx| {
                                let draft = s.draft.take().unwrap();
                                if draft == s.filters.for_tab(s.kind) {
                                    return s.cancel(w, cx);
                                }
                                s.filters = draft;
                                s.apply(w, cx)
                            })),
                    ),
            )
    }
    fn cancel(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.draft = None;
        if w.has_active_dialog(cx) {
            w.close_dialog(cx);
            self.refresh_workspace(cx);
        }
        self.query.update(cx, |q, cx| q.focus(w, cx));
        cx.notify()
    }
}

#[test]
fn advanced_filters_inherit_the_active_tab_without_changing_results() {
    let filters = Filters::default();
    for (kind, data) in [
        (Kind::Media, Data::Image),
        (Kind::Video, Data::Video),
        (Kind::Links, Data::Link),
        (Kind::Files, Data::File),
    ] {
        let draft = filters.for_tab(kind);
        assert!(draft.has == [data]);
        assert!(draft.for_tab(Kind::Messages) == draft);
        assert!(filters.has.is_empty());
    }
}

#[test]
fn mentions_use_whole_visible_handles() {
    for text in ["@AN.", "Chào **@an**!", "(@an)"] {
        assert!(mentions(&markup::Rich::parse(text), "an"), "{text}");
    }
    for text in [
        "@anh",
        "@an.le",
        "@an-2",
        "@an_1",
        "foo@an",
        "https://example.org/@an",
    ] {
        assert!(!mentions(&markup::Rich::parse(text), "an"), "{text}");
    }
    assert!(mentions(&markup::Rich::parse("@Bảo.An,"), "bảo.an"));
}

#[test]
fn filters_combine_groups_and_match_visible_content() {
    let item:Message=serde_json::from_value(serde_json::json!({
        "message_id":"10","sender_id":"2","client_id":"filter","room_sequence":"1",
        "time_created":"2026-12-01T20:00:00Z","content":"@An xem https://example.org",
        "attachments":[{"attachment_id":"3","file_name":"Clip.mp4","mime_type":"video/mp4","file_size_bytes":3}]
    })).unwrap();
    let mut f = Filters {
        from: vec![Id(1), Id(2)],
        mentions: vec!["an".into()],
        has: vec![Data::Image, Data::Video],
        dates: vec![DateRule::on(clock::day(item.time_created))],
    };
    assert!(f.line(&item, "clip").is_some());
    assert!(f.line(&item, "khác").is_none());
    f.has = vec![Data::File];
    assert!(f.line(&item, "").is_none());
    f.has = vec![Data::Link];
    assert!(f.line(&item, "xem").is_some());
    f.dates = vec![DateRule::on(
        clock::day(item.time_created).succ_opt().unwrap(),
    )];
    assert!(f.line(&item, "").is_none());
    f.dates.clear();
    f.from = vec![Id(1)];
    assert!(f.line(&item, "").is_none());
    f.from.clear();
    f.mentions = vec!["anna".into()];
    assert!(f.line(&item, "").is_none());
}

#[cfg(test)]
mod regression {
    use super::*;

    fn message() -> Message {
        serde_json::from_value(serde_json::json!({
            "message_id":"10","sender_id":"2","client_id":"test","room_sequence":"1",
            "time_created":"2026-12-01T20:00:00Z","content":"Ghi chú",
            "forward_context":{"message_id":"4","sender_name":"An","text":"Kế hoạch Alpha"},
            "attachments":[{"attachment_id":"3","file_name":"clip.mp4","mime_type":"video/mp4","file_size_bytes":3}]
        })).unwrap()
    }

    #[test]
    fn forwarded_text_and_note_are_searchable() {
        let mut item = message();
        let filters = Filters::default();
        assert_eq!(filters.line(&item, "ghi chu").as_deref(), Some("Ghi chú"));
        for content in ["Ghi chú", ""] {
            item.content = content.into();
            assert!(
                filters
                    .line(&item, "ke hoach")
                    .is_some_and(|line| line.contains("Alpha"))
            );
            assert!(filters.line(&item, "beta").is_none());
        }
    }

    #[test]
    fn captions_survive_filename_and_content_searches() {
        let mut item = message();
        let mut filters = Filters::default();
        for term in ["clip", "ghi chu"] {
            assert_eq!(
                Kind::Video.line(&filters, &item, term).as_deref(),
                Some("Ghi chú")
            );
            assert!(Kind::Files.line(&filters, &item, term).is_none());
        }
        filters.has = vec![Data::Video];
        assert_eq!(filters.line(&item, "clip").as_deref(), Some("Ghi chú"));
        item.forward_context = None;
        item.content.clear();
        assert_eq!(filters.line(&item, "").as_deref(), Some(""));
        item.content = "Xem https://example.org".into();
        assert_eq!(
            Kind::Links.line(&Filters::default(), &item, "xem"),
            Some(item.content)
        );
    }

    #[test]
    fn video_does_not_appear_in_files_when_refreshing() {
        let item = message();
        let mut search = Search {
            query: "clip".into(),
            kind: Kind::Files,
            filters: Filters::default(),
            id: item.message_id,
            oldest: false,
            hits: vec![],
        };
        search.refresh(std::slice::from_ref(&item));
        assert!(search.hits.is_empty());
        search.kind = Kind::Video;
        search.refresh(&[item]);
        assert_eq!(search.hits, vec![Id(10)]);
    }
}
