use std::collections::BTreeMap;

use super::{Chat, Mode, Stage};
use crate::{
    design::*,
    model::{Id, RoomKind},
    password_form::{alert, limited},
    thread::Message,
    workspace::act::{cancel, confirm, field},
};
use gpui::{AnyElement, Context, Entity, Render, Window, prelude::*, px};
use gpui_component::{
    Disableable, WindowExt,
    button::{Button, ButtonVariants},
    input::{InputEvent, InputState},
};

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Meal,
    Order,
    Split,
}

const KINDS: [Kind; 3] = [Kind::Meal, Kind::Order, Kind::Split];
const PREFIX: &str = "Living Chat · ";
const JOIN: &str = "Mình tham gia";
const LEAVE: &str = "Mình rút khỏi danh sách";
const PICK: &str = "Món của mình: ";

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Meal => "Hẹn ăn",
            Self::Order => "Gom món",
            Self::Split => "Chia tiền",
        }
    }

    fn fields(self) -> [(&'static str, &'static str); 3] {
        match self {
            Self::Meal => [
                ("Tên buổi hẹn", "Cơm tối thứ sáu"),
                ("Thời gian", "Thứ sáu lúc 18:30"),
                ("Địa điểm", "Quán Bếp, tầng 2"),
            ],
            Self::Order => [
                ("Tên đơn", "Trà chiều"),
                ("Quán hoặc thực đơn", "Trà đào, trà vải, ô long"),
                ("Hạn nhận món", "Hôm nay lúc 15:00"),
            ],
            Self::Split => [
                ("Khoản chi", "Tiền ăn trưa"),
                ("Tổng tiền (đồng)", "240000"),
                ("Số người chia đều", "4"),
            ],
        }
    }
}

#[derive(PartialEq, Debug, Clone)]
struct Card {
    kind: Kind,
    values: [String; 3],
}

impl Card {
    fn parse(text: &str) -> Option<Self> {
        let mut lines = text.lines();
        let name = lines.next()?.strip_prefix(PREFIX)?;
        let kind = KINDS.into_iter().find(|k| k.name() == name)?;
        let values = [
            lines.next()?.to_string(),
            lines.next()?.to_string(),
            lines.next()?.to_string(),
        ];
        let card = Self { kind, values };
        (card.valid().is_ok() && card.encode() == text).then_some(card)
    }

    fn encode(&self) -> String {
        format!("{PREFIX}{}\n{}", self.kind.name(), self.values.join("\n"))
    }

    fn valid(&self) -> Result<(), String> {
        for (v, (label, _)) in self.values.iter().zip(self.kind.fields()) {
            if v.trim().is_empty() {
                return Err(format!("Nhập {} để tiếp tục.", label.to_lowercase()));
            }
            if v.chars().count() > 100 || v.chars().any(char::is_control) {
                return Err(format!("Kiểm tra lại phần “{label}”."));
            }
        }
        if self.kind == Kind::Split {
            let [_, money, count] = &self.values;
            let total = money
                .parse::<u64>()
                .ok()
                .filter(|n| (1..=999_999_999_999).contains(n))
                .ok_or("Nhập tổng tiền bằng chữ số, từ 1 đến 999999999999 đồng.")?;
            count
                .parse::<u64>()
                .ok()
                .filter(|n| (2..=1000.min(total)).contains(n))
                .ok_or("Cần ít nhất 2 người, tối đa 1.000 người và mỗi người ít nhất 1 đồng.")?;
        }
        Ok(())
    }

    fn details(&self) -> String {
        let [_, a, b] = &self.values;
        match self.kind {
            Kind::Meal => format!("{a}  ·  {b}"),
            Kind::Order => format!("{a}  ·  Nhận đến {b}"),
            Kind::Split => {
                let (Ok(total), Ok(n)) = (a.parse::<u64>(), b.parse::<u64>()) else {
                    return String::new();
                };
                if n < 2 {
                    return String::new();
                }
                let rest = total % n;
                let share = if rest == 0 {
                    format!("{} đ/người", money(total / n))
                } else {
                    format!(
                        "{} người × {} đ, {} người × {} đ",
                        rest,
                        money(total / n + 1),
                        n - rest,
                        money(total / n)
                    )
                };
                format!("{} đ  ·  {n} người  ·  {share}", money(total))
            }
        }
    }
}

fn money(n: u64) -> String {
    let s = n.to_string();
    let mut result = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            result.push('.');
        }
        result.push(c);
    }
    result
}

type Apply = Box<dyn Fn(&str, &mut Window, &mut gpui::App) -> bool>;

struct Editor {
    kind: Kind,
    fields: [[Entity<InputState>; 3]; 3],
    error: Option<String>,
    apply: Apply,
    source: Option<String>,
    editing: bool,
}

impl Editor {
    fn new(
        original: Option<Card>,
        initial: Kind,
        source: Option<String>,
        apply: Apply,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let kind = original.as_ref().map(|c| c.kind).unwrap_or(initial);
        let fields = KINDS.map(|k| {
            std::array::from_fn(|i| {
                let input = cx.new(|cx| {
                    limited(100, false, w, cx).placeholder(format!("Ví dụ: {}", k.fields()[i].1))
                });
                if let Some(old) = original.as_ref().filter(|c| c.kind == k) {
                    input.update(cx, |v, cx| v.set_value(old.values[i].clone(), w, cx));
                }
                cx.subscribe(&input, |s, _, _: &InputEvent, cx| {
                    s.error = None;
                    cx.notify()
                })
                .detach();
                input
            })
        });
        Self {
            kind,
            fields,
            error: None,
            apply,
            source,
            editing: original.is_some(),
        }
    }

    fn card(&self, cx: &gpui::App) -> Card {
        Card {
            kind: self.kind,
            values: self.fields[self.kind as usize]
                .each_ref()
                .map(|v| v.read(cx).value().trim().to_owned()),
        }
    }

    fn apply(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let card = self.card(cx);
        if let Err(error) = card.valid() {
            self.error = Some(error);
        } else if (self.apply)(&card.encode(), w, cx) {
            w.close_dialog(cx);
        } else {
            self.error =
                Some("Tin nhắn hoặc bản nháp đã thay đổi. Hãy đóng thẻ và kiểm tra lại.".into());
        }
        cx.notify();
    }
}

impl Render for Editor {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let draft = self.card(cx);
        let kind = self.kind;
        col()
            .gap(px(M))
            .when_some(self.source.clone(), |d, source| {
                d.child(caption(source, SMALL, DIM).truncate())
            })
            .child(row().gap(px(XS)).children(KINDS.into_iter().map(|k| {
                Button::new(k.name())
                    .flex_1()
                    .h(px(AIR))
                    .label(k.name())
                    .when(k == kind, |b| b.primary())
                    .disabled(self.editing && k != kind)
                    .on_click(cx.listener(move |s, _, w, cx| {
                        s.kind = k;
                        s.error = None;
                        s.fields[k as usize][0].update(cx, |v, cx| v.focus(w, cx));
                        cx.notify();
                    }))
            })))
            .children(
                kind.fields()
                    .into_iter()
                    .enumerate()
                    .map(|(i, (label, _))| {
                        field(&self.fields[kind as usize][i], label, "", None, false)
                    }),
            )
            .when(kind == Kind::Split && draft.valid().is_ok(), |d| {
                d.child(caption(draft.details(), LABEL, INK))
            })
            .children(self.error.clone().map(alert))
            .child(caption(
                if kind == Kind::Split {
                    "Chỉ tính phần chia. Không ghi nhận thanh toán."
                } else {
                    "Bạn có thể xem lại thẻ trước khi gửi."
                },
                SMALL,
                DIM,
            ))
            .child(
                row().justify_end().gap(px(S)).child(cancel(false)).child(
                    confirm("Đưa vào ô soạn", false)
                        .on_click(cx.listener(|s, _, w, cx| s.apply(w, cx))),
                ),
            )
    }
}
pub(super) fn validate_send(content: &str, mode: &Mode) -> Option<&'static str> {
    if content.starts_with(PREFIX) && Card::parse(content).is_none() {
        return Some("Thẻ chưa hợp lệ. Kiểm tra ba dòng thông tin hoặc bỏ tiền tố Living Chat.");
    }
    if let Mode::Reply(q) = mode
        && Card::parse(&q.text).is_some_and(|c| c.kind == Kind::Order)
        && content.trim() == PICK.trim()
    {
        return Some("Nhập tên món sau dấu hai chấm trước khi gửi.");
    }
    None
}

pub(super) fn excerpt(text: &str) -> Option<String> {
    let c = Card::parse(text)?;
    let title = &c.values[0];
    let tail = match c.kind {
        Kind::Order => format!("đến {}", c.values[2]),
        Kind::Meal => c.values[1].clone(),
        Kind::Split => format!("{} người", c.values[2]),
    };
    Some(format!("{} · {title} · {tail}", c.kind.name()))
}

#[derive(Clone)]
pub(super) struct Suggestion {
    source: Id,
    text: String,
    kind: Kind,
    action: String,
    question: Option<&'static str>,
    target: Option<(Id, String)>,
}

impl Chat {
    pub(super) fn suggest(&mut self, data: &serde_json::Value, cx: &mut Context<Self>) {
        if !self.room_for_cards() {
            return;
        }
        let Ok(id) = serde_json::from_value::<Id>(data["source_id"].clone()) else {
            return;
        };
        let Some(m) = self.thread.find(id) else {
            return;
        };
        if m.content.is_empty() || m.time_edited.is_some() {
            return;
        }
        let kind = match data["scenario"].as_str() {
            Some("meal") => Kind::Meal,
            Some("order") => Kind::Order,
            Some("expense") => Kind::Split,
            _ => return,
        };
        let Some(action @ ("create" | "clarify" | "update" | "conflict")) = data["action"].as_str()
        else {
            return;
        };
        let question = (action == "clarify").then(|| match data["missing"].as_str() {
            Some("amount") => "Tổng tiền cần chia là bao nhiêu?",
            Some("time") => "Mình hẹn nhau lúc mấy giờ?",
            Some("item") => "Bạn muốn đặt món nào?",
            Some("quantity") => "Bạn lấy bao nhiêu phần?",
            Some("target") => "Bạn muốn thay đổi thẻ nào?",
            Some("target_item") => "Bạn muốn sửa phần nào, của ai?",
            _ => "Bạn nói rõ hơn được không?",
        });
        let target = if action == "update" {
            let Ok(target) = serde_json::from_value::<Id>(data["target"].clone()) else {
                return;
            };
            let Some(card) = self.thread.find(target) else {
                return;
            };
            if Card::parse(&card.content).is_none_or(|c| c.kind != kind) {
                return;
            }
            Some((target, card.content.clone()))
        } else {
            None
        };
        self.suggestion = Some(Suggestion {
            source: id,
            text: m.content.clone(),
            kind,
            action: action.to_owned(),
            question,
            target,
        });
        cx.notify()
    }

    pub(super) fn hint_card(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let hint = self.suggestion.as_ref()?;
        if !self.can_compose_card() || self.thread.find(hint.source)?.content != hint.text {
            return None;
        }
        let stale = hint
            .target
            .as_ref()
            .is_some_and(|(id, v)| self.thread.find(*id).is_none_or(|m| m.content != *v));
        let source = hint.source;
        let title = if stale {
            "Thẻ đã thay đổi. Kiểm tra lại tin gốc."
        } else if hint.action == "conflict" {
            "Không thể sửa thẻ đã khóa."
        } else if let Some(q) = hint.question {
            q
        } else if hint.target.is_some() {
            "Có yêu cầu thay đổi thẻ."
        } else {
            "Tạo thẻ từ tin nhắn này?"
        };
        let editable = !stale && hint.action != "conflict";
        Some(
            row()
                .gap(px(S))
                .bg(rgb(PANEL))
                .rounded(px(BOX))
                .p(px(S))
                .child(
                    col()
                        .min_w_0()
                        .flex_1()
                        .child(caption(
                            format!("Gợi ý · {}  /  {title}", hint.kind.name()),
                            LABEL,
                            INK,
                        ))
                        .child(caption(hint.text.clone(), SMALL, DIM).truncate()),
                )
                .child(
                    Button::new("living-source")
                        .ghost()
                        .label("Tin gốc")
                        .h(px(AIR))
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.seek(super::Goal::Message(source), w, cx)
                        })),
                )
                .when(editable, |d| {
                    d.child(
                        Button::new("living-use")
                            .label(if hint.question.is_some() {
                                "Soạn câu hỏi"
                            } else if hint.target.is_some() {
                                "Xem thẻ"
                            } else {
                                "Tạo thẻ"
                            })
                            .h(px(AIR))
                            .on_click(cx.listener(move |s, _, w, cx| {
                                let Some(h) = s.suggestion.clone().filter(|h| h.source == source)
                                else {
                                    return;
                                };
                                if let Some((target, _)) = h.target {
                                    s.seek(super::Goal::Message(target), w, cx);
                                    return;
                                }
                                if !s.text(cx).is_empty()
                                    || !s.files.is_empty()
                                    || !matches!(s.mode, Mode::Write)
                                {
                                    s.problem = Some(
                                        "Hoàn tất bản nháp hiện tại trước khi dùng gợi ý.".into(),
                                    );
                                    cx.notify();
                                    return;
                                }
                                s.reply(source, w, cx);
                                if let Some(question) = h.question {
                                    s.set_text(question, w, cx);
                                    s.keep_draft(cx);
                                } else {
                                    s.open_card(w, cx);
                                }
                                s.suggestion = None;
                                cx.notify();
                            })),
                    )
                })
                .child(
                    Button::new("living-dismiss")
                        .ghost()
                        .label("Bỏ qua")
                        .h(px(AIR))
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.suggestion = None;
                            cx.notify()
                        })),
                )
                .into_any_element(),
        )
    }
}

fn participants<'a>(kind: Kind, id: Id, rows: &'a [Message]) -> BTreeMap<Id, &'a str> {
    let mut result = BTreeMap::new();
    for m in rows.iter().filter(|m| {
        m.forward_context.is_none() && m.reply_context.as_ref().is_some_and(|r| r.message_id == id)
    }) {
        let text = m.content.trim();
        if text == LEAVE {
            result.remove(&m.sender_id);
        } else if kind == Kind::Meal && text == JOIN {
            result.insert(m.sender_id, "");
        } else if kind == Kind::Order
            && let Some(dish) = text
                .strip_prefix(PICK)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        {
            result.insert(m.sender_id, dish);
        }
    }
    result
}

fn summary(card: &Card) -> gpui::Div {
    col()
        .gap(px(XS))
        .child(caption(
            format!("Living Chat  /  {}", card.kind.name()),
            SMALL,
            DIM,
        ))
        .child(caption(card.values[0].clone(), TITLE, INK).font_weight(gpui::FontWeight::SEMIBOLD))
        .child(caption(card.details(), LABEL, INK))
}

impl Chat {
    fn source(&self) -> Option<(Id, String)> {
        match &self.mode {
            Mode::Reply(q) => Some((q.message_id, q.text.clone())),
            Mode::Edit { id, .. } => Some((*id, self.thread.find(*id)?.content.clone())),
            Mode::Write => None,
        }
    }

    fn room_for_cards(&self) -> bool {
        self.info().is_some_and(|r| r.kind == RoomKind::Text)
    }

    pub(super) fn can_compose_card(&self) -> bool {
        self.room_for_cards()
            && self.writable()
            && !self.saving
            && matches!(self.stage, Stage::Ready)
    }

    pub(super) fn open_card(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let initial = self
            .suggestion
            .as_ref()
            .filter(|s| matches!(&self.mode,Mode::Reply(q) if q.message_id==s.source))
            .map(|s| s.kind)
            .unwrap_or(Kind::Meal);
        let before = self.text(cx);
        let original = Card::parse(&before);
        let edit = matches!(self.mode, Mode::Edit { .. });
        if original.is_none() && (!before.is_empty() || edit) || !self.files.is_empty() {
            self.problem = Some(
                "Ô soạn đang có nội dung. Hãy giữ lại hoặc gửi bản nháp trước khi tạo thẻ.".into(),
            );
            cx.notify();
            return;
        }
        let source = self.source();
        let note = source.as_ref().map(|(_, text)| {
            format!(
                "{}  ·  {}",
                if edit { "Đang sửa" } else { "Trả lời" },
                text.lines().next().unwrap_or_default()
            )
        });
        let chat = cx.weak_entity();
        let apply: Apply = Box::new(move |text, w, cx| {
            chat.update(cx, |s, cx| {
                if !s.visible
                    || !s.can_compose_card()
                    || !s.files.is_empty()
                    || s.text(cx) != before
                    || s.source() != source
                    || edit != matches!(s.mode, Mode::Edit { .. })
                    || source.as_ref().is_some_and(|(id, content)| {
                        s.thread.find(*id).is_none_or(|m| &m.content != content)
                    })
                {
                    return false;
                }
                s.set_text(text, w, cx);
                s.keep_draft(cx);
                cx.notify();
                true
            })
            .unwrap_or(false)
        });
        self.workspace
            .update(cx, |workspace, cx| {
                let title = if original.is_some() {
                    "Sửa thẻ"
                } else {
                    "Tạo thẻ"
                };
                let view = cx.new(|cx| Editor::new(original, initial, note, apply, w, cx));
                let focus = view.read(cx).fields[view.read(cx).kind as usize][0].clone();
                workspace.dialog(title, view.into(), w, cx);
                focus.update(cx, |v, cx| v.focus(w, cx));
            })
            .ok();
    }

    pub(super) fn living(&self, item: &Message, cx: &mut Context<Self>) -> Option<AnyElement> {
        if !self.room_for_cards() || item.forward_context.is_some() || !item.attachments.is_empty()
        {
            return None;
        }
        let card = Card::parse(&item.content)?;
        let id = item.message_id;
        let members = participants(card.kind, id, &self.thread.items);
        let mine = members.get(&self.me());
        let order = card.kind == Kind::Order;
        let answer = if order {
            PICK
        } else if mine.is_some() {
            LEAVE
        } else {
            JOIN
        };
        let respond = |key: &'static str, label: &'static str, body: &'static str| {
            Button::new((key, id.0))
                .h(px(AIR))
                .label(label)
                .on_click(cx.listener(move |s, _, w, cx| {
                    if !s.can_compose_card()
                        || !s.text(cx).is_empty()
                        || !s.files.is_empty()
                        || !matches!(s.mode, Mode::Write)
                    {
                        s.problem =
                            Some("Hoàn tất bản nháp hiện tại trước khi trả lời thẻ.".into());
                        cx.notify();
                        return;
                    }
                    s.reply(id, w, cx);
                    s.set_text(body, w, cx);
                    s.keep_draft(cx);
                    cx.notify();
                }))
        };
        Some(
            col()
                .w_full()
                .bg(rgb(PANEL))
                .rounded(px(BOX))
                .p(px(M))
                .gap(px(S))
                .child(summary(&card))
                .when(card.kind == Kind::Split, |d| {
                    d.child(caption("Tạm tính, chưa xác nhận thanh toán", SMALL, DIM))
                })
                .when(card.kind != Kind::Split, |d| {
                    d.child(caption(
                        format!(
                            "{} người {}{}",
                            members.len(),
                            if order { "đặt món" } else { "tham gia" },
                            if self.thread.more {
                                " · Theo tin đã tải"
                            } else {
                                ""
                            }
                        ),
                        SMALL,
                        DIM,
                    ))
                    .children(members.iter().map(|(id, text)| {
                        let name = self.person(*id).full_name;
                        caption(
                            if order {
                                format!("{name}  ·  {text}")
                            } else {
                                name
                            },
                            LABEL,
                            INK,
                        )
                        .truncate()
                    }))
                    .when(self.can_compose_card(), |d| {
                        d.child(
                            row()
                                .gap(px(S))
                                .child(respond(
                                    "card-join",
                                    match (order, mine.is_some()) {
                                        (true, true) => "Đổi món",
                                        (true, false) => "Ghi món",
                                        (false, true) => "Rút tên",
                                        (false, false) => "Tham gia",
                                    },
                                    answer,
                                ))
                                .when(order && mine.is_some(), |d| {
                                    d.child(respond("card-leave", "Rút tên", LEAVE))
                                }),
                        )
                    })
                })
                .into_any_element(),
        )
    }
}

#[cfg(test)]
#[path = "living_test.rs"]
mod tests;

#[cfg(feature = "qa")]
pub(crate) struct LivingFixture {
    _workspace: Entity<super::Workspace>,
    chat: Entity<Chat>,
}

#[cfg(feature = "qa")]
impl LivingFixture {
    pub(crate) fn new(w: &mut Window, cx: &mut Context<Self>) -> Self {
        use crate::{model::Snapshot, net::auth::Auth};
        use serde_json::json;
        let auth = Auth::default();
        let workspace = cx.new(|cx| super::Workspace::new(auth.clone(), w, cx));
        if let Ok(user) = std::env::var("SPACELESS_QA_LIVING_USER") {
            assert!(user.starts_with("lcqa_") && std::env::var("SPACELESS_DESKTOP_STAGING").as_deref() == Ok("1"));
            let pass = std::env::var("SPACELESS_QA_LIVING_PASSWORD").unwrap();
            let id = std::env::var("SPACELESS_QA_LIVING_ROOM").unwrap();
            let snapshot: Snapshot = crate::net::block_on(async {
                auth.password_login(user, pass).await.unwrap();
                auth.call(super::Method::GET, "bootstrap", None).await.unwrap()
            });
            let room = snapshot.rooms.iter().find(|r| r.room_id.to_string() == id && r.room_name.starts_with("lcqa_")).unwrap().clone();
            let chat = cx.new(|cx| Chat::new(workspace.downgrade(), auth, &room, snapshot.into(), String::new(), w, cx));
            chat.update(cx, |s, cx| s.show(w, cx));
            return Self { _workspace: workspace, chat };
        }
        let snapshot:Snapshot=serde_json::from_value(json!({
            "profile":{"user_id":"1","full_name":"Minh Anh","username":"minhanh"},
            "channels":[],"categories":[],"rooms":[{"room_id":"10","channel_id":"20","room_name":"Bếp chung","type":"TEXT",
            "is_private":false,"is_read_only":false,"last_message_sequence":"4","last_read_sequence":"4","unread_count":0}],
            "dms":[],"friends":[{"user_id":"2","full_name":"Thu Hà","username":"thuha"}],
            "friend_requests":[],"blocks":[],"invitations":[],"voice_states":[],"revisions":{}
        })).unwrap();
        let room = snapshot.rooms[0].clone();
        let chat=cx.new(|cx|{
            let mut chat=Chat::new(workspace.downgrade(),auth,&room,snapshot.into(),String::new(),w,cx);
            for (i,(sender,body,parent)) in [
                ("2","Mai mình đặt trà cho nhóm nhé?",0),
                ("1","Living Chat · Gom món\nTrà chiều thứ sáu\nTrà đào, ô long và trà vải\n15:00 hôm nay",1),
                ("2","Món của mình: Trà đào ít đá",2),
                ("1","Living Chat · Chia tiền\nBữa trưa ở Bếp Nhỏ\n250000\n3",0),
            ].into_iter().enumerate(){
                let reply=(parent>0).then(||{
                    let first=&chat.thread.items[parent-1];
                    json!({"message_id":first.message_id,"sender_name":chat.person(first.sender_id).full_name,"text":first.content})
                });
                chat.thread.items.push(serde_json::from_value(json!({
                    "message_id":(i+1).to_string(),"room_sequence":(i+1).to_string(),"sender_id":sender,"client_id":i.to_string(),
                    "time_created":format!("2026-12-17T06:0{i}:00Z"),"content":body,"reply_context":reply
                })).unwrap());
            }
            chat.stage=Stage::Ready;
            chat.visible=true;
            if std::env::var_os("SPACELESS_QA_CONSENT").is_some(){
                chat.consent.fixture();
            }
            chat.arrange();
            if let Ok(input)=std::env::var("SPACELESS_QA_SUGGESTION"){
                let data:serde_json::Value=serde_json::from_str(&input).unwrap();
                chat.thread.items[0].content=data["sample"].as_str().unwrap().to_owned();
                chat.thread.items[1].reply_context.as_mut().unwrap().text=data["sample"].as_str().unwrap().to_owned();
                chat.event(&crate::model::Event{kind:"living_chat.suggestion".into(),stream:"room:10".into(),revision:Id(1),data},w,cx);
                chat.arrange();
            }
            chat
        });
        Self {
            _workspace: workspace,
            chat,
        }
    }
}

#[cfg(feature = "qa")]
impl Render for LivingFixture {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        col().size_full().bg(rgb(PAPER)).child(self.chat.clone())
    }
}
