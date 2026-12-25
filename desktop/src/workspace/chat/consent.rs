use super::{Chat, Id, Value, net};
use crate::design::*;
use crate::model::RoomKind;
use gpui::{AnyElement, Context, prelude::*, px};
use gpui_component::{
    Disableable,
    button::{Button, ButtonVariants},
    input::InputEvent,
};

fn expense_amount(raw: &str) -> Option<u64> {
    let raw = raw.trim();
    let kilo = raw.ends_with(['k', 'K']);
    let digits = if kilo { raw[..raw.len() - 1].trim_end() } else { raw };
    if digits.contains('.') {
        let mut groups = digits.split('.');
        if kilo || !(1..=3).contains(&groups.next()?.len()) || groups.any(|g| g.len() != 3) {
            return None;
        }
    }
    let digits = digits.replace('.', "");
    if !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let amount = digits.parse::<u64>().ok()?.checked_mul(if kilo { 1000 } else { 1 })?;
    (1..=1_000_000_000_000).contains(&amount).then_some(amount)
}

#[test]
fn expense_input_formats() {
    for s in ["500000", "500.000", "500k", "500 K"] {
        assert_eq!(expense_amount(s), Some(500000));
    }
    for s in ["500.00", "1.5k", "1.200k", "0", "500kk", "1000000000001"] {
        assert_eq!(expense_amount(s), None);
    }
}

#[derive(Default)]
pub(super) struct Panel {
    open: bool,
    busy: bool,
    error: bool,
    serial: u64,
    state: Value,
    expense: Option<[gpui::Entity<gpui_component::input::InputState>; 2]>,
    folded: bool,
    focus_place: bool,
    confirm: Option<&'static str>,
    dismissed: bool,
    input: Option<gpui::Entity<gpui_component::input::InputState>>,
    question: Value,
    answer: Option<gpui::Entity<gpui_component::input::InputState>>,
    question_timer: Option<gpui::Task<()>>,
    qty: u32,
    stream: Option<gpui::Task<()>>,
    expiry: Option<gpui::Task<()>>,
}

#[cfg(feature = "qa")]
impl Panel {
    pub(super) fn fixture(&mut self) {
        self.open = true;
        if let Ok(sample) = std::env::var("SPACELESS_QA_SHADOW") {
            self.state = serde_json::from_str(&sample).unwrap();
            self.question = self.state["question"].take();
            return;
        }
        self.state = serde_json::json!({"manager":true,"enabled":true,"count":1,"total":2,"used":0,"limit":100});
    }
}

impl Panel {
    fn clear_question(&mut self) {
        self.question = Value::Null;
        self.answer = None;
        self.question_timer = None;
    }

    pub(super) fn pause(&mut self) {
        self.clear_question();
        self.expense = None;
        self.stream = None;
        self.expiry = None;
        self.serial += 1;
        self.busy = false;
        self.focus_place = false;
        self.state = Value::Null;
        self.confirm = None;
        self.input = None;
    }
}
impl Chat {
    fn available(&self) -> bool {
        self.info().is_some_and(|r| {
            r.kind == RoomKind::Text && !r.is_private && r.channel_id.is_some() && !r.is_read_only
        })
    }

    pub(super) fn watch_living(&mut self, cx: &mut Context<Self>) {
        if !self.visible || !self.available() || self.consent.stream.is_some() {
            return;
        }
        let (tx, mut rx) = tokio::sync::watch::channel(None);
        let auth = self.auth.clone();
        let room = self.room;
        net::spawn(async move { auth.watch_living(room, tx).await });
        self.consent.stream = Some(cx.spawn(async move |this, cx| {
            while rx.changed().await.is_ok() {
                let state = rx.borrow_and_update().clone();
                if this
                    .update(cx, |s, cx| {
                        if let Some(state) = state {
                            s.receive_living(state, "stream", None, cx)
                        } else {
                            s.consent.error = true;
                            s.consent.state = Value::Null;
                            s.consent.expiry = None;
                            s.suggestion = None;
                        }
                        cx.notify()
                    })
                    .is_err()
                {
                    break;
                }
            }
        }));
    }

    fn receive_living(
        &mut self,
        mut state: Value,
        op: &str,
        source: Option<Id>,
        cx: &mut Context<Self>,
    ) {
        if !self.visible || !self.available() {
            return;
        }
        if op == "add" {
            self.consent.input = None
        }
        let old = &self.consent.state;
        if state["version"].as_u64() < old["version"].as_u64() {
            return;
        }
        self.consent.error = false;
        if state["active"] != true || state["draft"]["revision"] != old["draft"]["revision"] {
            self.consent.expense = None;
        }
        if op == "change-place" || !state["draft"]["selectingPlaceAt"].is_number() {
            self.consent.focus_place =
                op == "change-place" && state["draft"]["selectingPlaceAt"].is_number();
        }
        if state["draft"]["revision"] != old["draft"]["revision"] {
            self.consent.confirm = None;
            self.consent.dismissed = false;
        }
        if state["draft"]["id"] != old["draft"]["id"]
            || state["draft"]["locked"] != old["draft"]["locked"]
            || state["draft"]["placeReview"] != old["draft"]["placeReview"]
            || state["draft"]["selectingPlaceAt"] != old["draft"]["selectingPlaceAt"]
        {
            self.consent.input = None;
            self.consent.folded = false;
        }
        self.consent.expiry = None;
        if let Some(at) = state["draft"]["expiresAt"].as_i64() {
            let delay = at - chrono::Utc::now().timestamp_millis();
            if delay <= 0 {
                state["draft"] = Value::Null;
            } else {
                self.consent.expiry = Some(cx.spawn(async move |this, cx| {
                    cx.background_executor()
                        .timer(std::time::Duration::from_millis(delay as u64))
                        .await;
                    this.update(cx, |s, cx| {
                        if s.consent.state["draft"]["expiresAt"].as_i64() == Some(at) {
                            s.consent.state["draft"] = Value::Null;
                            s.suggestion = None;
                            cx.notify()
                        }
                    })
                    .ok();
                }));
            }
        }
        let q = &self.consent.question;
        let expired = if q["choices"][0] == "correct" {
            state["feedbackRequest"] != q["id"]
        } else {
            state["draft"]["revision"] != q["revision"]
        };
        if op == "expense" && q["choices"][0] == "correct" && !expired {
            self.consent.open = false;
        }
        if state["active"] != true || expired
        {
            self.consent.clear_question();
        }
        if state["question"].is_object()
            && state["question"]["id"] != self.consent.question["id"]
            && state["question"]["revision"] == state["draft"]["revision"]
            && let Some(expires) = state["question"]["expires"].as_i64()
        {
            self.consent.clear_question();
            self.consent.question = state["question"].take();
            let delay = (expires - chrono::Utc::now().timestamp_millis()).max(0);
            self.consent.question_timer = Some(cx.spawn(async move |this, cx| {
                cx.background_executor()
                    .timer(std::time::Duration::from_millis(delay as u64))
                    .await;
                this.update(cx, |s, cx| {
                    s.consent.clear_question();
                    cx.notify()
                })
                .ok();
            }));
        }
        if state["active"] != true || state["draft"].is_object() {
            self.suggestion = None;
        } else if let Some(id) = source
            && state["suggestion"]["source_id"] == id.to_string()
        {
            self.suggest(&state["suggestion"], cx);
        }
        self.consent.state = state;
    }

    pub(super) fn living_request(
        &mut self,
        op: &'static str,
        source: Option<Id>,
        cx: &mut Context<Self>,
    ) {
        self.send_living(op, source, None, cx)
    }

    fn send_living(
        &mut self,
        op: &'static str,
        source: Option<Id>,
        body: Option<Value>,
        cx: &mut Context<Self>,
    ) {
        if !self.available()
            || self.consent.busy
            || (source.is_some() && self.consent.state["agreed"] != true)
        {
            return;
        }
        let room = self.room;
        let auth = self.auth.clone();
        self.consent.serial += 1;
        let serial = self.consent.serial;
        self.consent.busy = !matches!(op, "predict" | "status");
        if matches!(op, "predict" | "resolve" | "withdraw" | "disable" | "feedback-off") {
            self.consent.clear_question();
        }
        if op != "status" {
            self.suggestion = None;
        }
        let task = net::spawn(async move { auth.living(room, op, source, body).await });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            this.update(cx, |s, cx| {
                if serial != s.consent.serial {
                    return;
                }
                s.consent.busy = false;
                if let Ok(Ok(state)) = result {
                    s.receive_living(state, op, source, cx);
                } else {
                    s.consent.error = true;
                    s.suggestion = None;
                    if op != "status" {
                        s.living_request("status", None, cx);
                    }
                }
                cx.notify()
            })
            .ok();
        })
        .detach();
        cx.notify()
    }

    pub(super) fn consent_button(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if !self.available() || !self.can_compose_card() {
            return None;
        }
        let state = &self.consent.state;
        let label = if self.consent.error {
            "AI ?"
        } else if state["limited"] == true {
            "AI · Hết lượt"
        } else if state["active"] == true {
            "AI · Bật"
        } else if state["enabled"] == true {
            "AI · Chờ"
        } else {
            "AI"
        };
        Some(
            Button::new("living-consent")
                .ghost()
                .h(px(AIR))
                .px(px(XS))
                .label(label)
                .tooltip("Living Chat · Quyền phân tích tin nhắn")
                .on_click(cx.listener(|s, _, _, cx| {
                    s.consent.open = !s.consent.open;
                    if s.consent.open {
                        s.living_request("status", None, cx)
                    }
                    cx.notify()
                }))
                .into_any_element(),
        )
    }

    pub(super) fn consent_panel(&mut self, w: &mut gpui::Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        if !self.available() || !self.consent.open {
            return None;
        }
        let state = &self.consent.state;
        let enabled = state["enabled"] == true;
        let agreed = state["agreed"] == true;
        let draft = &state["draft"];
        let creating = draft.is_null();
        let editable = state["shadow"] == true && state["active"] == true && agreed
            && (creating || (draft["scenario"] == "expense" && draft["payer"] == self.me().to_string()
                && draft["locked"] != true && draft["settled"] != true));
        let editor = if editable {
            let fields = self.consent.expense.get_or_insert_with(|| {
                ["amount", "people"].map(|key| {
                    let value = draft[key].as_str().unwrap_or("").trim_end_matches('đ').trim_end_matches(" người");
                    let input = cx.new(|cx| crate::password_form::limited(13, false, w, cx).default_value(value.to_owned()));
                    cx.subscribe(&input, |_, _, event: &InputEvent, cx| {
                        if matches!(event, InputEvent::Change) { cx.notify() }
                    }).detach();
                    input
                })
            });
            let amount = expense_amount(&fields[0].read(cx).value()).unwrap_or(0);
            let people = fields[1].read(cx).value().trim().parse::<u64>().unwrap_or(0);
            let valid = (1..=1_000_000_000_000).contains(&amount) && (1..=999).contains(&people);
            let revision = draft["revision"].clone();
            let changed = draft["amount"] != format!("{amount}đ") || draft["people"] != format!("{people} người");
            let hint = if amount == 0 && !fields[0].read(cx).value().trim().is_empty() {
                "Số tiền không hợp lệ. Nhập 500000, 500.000 hoặc 500k."
            } else if !(1..=999).contains(&people) && !fields[1].read(cx).value().trim().is_empty() {
                "Nhập số người từ 1 đến 999."
            } else {
                "Tổng tiền nhận các dạng 500000, 500.000 hoặc 500k."
            };
            Some(col().gap(px(XS)).child(caption(hint, SMALL, DIM)).child(row().gap(px(S)).items_end()
                .child(col().flex_1().min_w_0().child(caption("Tổng tiền (đ)", SMALL, DIM)).child(gpui_component::input::Input::new(&fields[0])))
                .child(col().flex_1().min_w_0().child(caption("Số người (1–999)", SMALL, DIM)).child(gpui_component::input::Input::new(&fields[1])))
                .child(Button::new("save-expense").primary().label(if creating {"Tạo thẻ chia tiền"} else {"Lưu thay đổi"})
                    .disabled(!valid || !changed || self.consent.busy)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        let body = serde_json::json!({"revision":revision,"amount":amount,"people":people});
                        s.send_living("expense", None, Some(body), cx);
                    })))))
        } else { None };
        let title = if self.consent.error {
            "Không xác minh được quyền. Thử lại để kiểm tra.".to_string()
        } else if state.is_null() {
            "Đang kiểm tra quyền…".to_string()
        } else if !enabled {
            "Living Chat đang tắt · Quản lý có thể mở yêu cầu đồng ý.".to_string()
        } else {
            format!(
                "Living Chat · {}/{} đồng ý · {}/{} lượt hôm nay",
                state["count"], state["total"], state["used"], state["limit"]
            )
        };
        let feedback_build = option_env!("SPACELESS_LIVING_FEEDBACK").is_some();
        let notice = state["notice"].as_str().filter(|s| !s.is_empty());
        let disclosure = if feedback_build {
            state["disclosure"].as_str().filter(|s| !s.is_empty() && notice.is_some())
        } else {
            Some("Khi cả phòng đồng ý, Workers AI đọc tối đa 16 tin mới và tên 4 thẻ. Các trường trích xuất được lưu trên Cloudflare và hiện cho cả phòng. Rút đồng ý sẽ xóa thẻ chung.")
        };
        let button = |op: &'static str, label: &'static str| {
            let body = (feedback_build && op == "accept").then(|| serde_json::json!({"notice":notice}));
            Button::new(op)
                .label(label)
                .h(px(AIR))
                .disabled(self.consent.busy)
                .on_click(cx.listener(move |s, _, _, cx| s.send_living(op, None, body.clone(), cx)))
        };
        Some(col().gap(px(XS)).bg(rgb(PANEL)).rounded(px(BOX)).p(px(S))
            .child(caption(title,LABEL,INK))
            .child(caption(disclosure.unwrap_or("Chưa có thông báo về bên nhận dữ liệu. Không thể đồng ý.").to_owned(),SMALL,DIM))
            .when(state["shadow"]==true,|d|d.child(caption("Chỉ khi bạn bật đánh giá, báo cáo mới đếm gợi ý, phiếu và lần sửa tay. Quản lý xem thống kê theo ngày Việt Nam, không thấy tin nhắn trong báo cáo.",SMALL,DIM)))
            .children(editor)
            .when(state["limited"]==true,|d|d.child(caption("Đã đạt giới hạn AI hôm nay. Bạn vẫn có thể tạo thẻ thủ công.",SMALL,DIM)))
            .child(row().gap(px(XS)).flex_wrap()
                .when(enabled && (agreed || disclosure.is_some()),|d|d.child(if agreed {button("withdraw","Rút đồng ý")} else {button("accept","Tôi đồng ý")}))
                .when(state["shadow"]==true && state["active"]==true && agreed,|d|d.child(if state["feedback"]==true {button("feedback-off","Ngừng đánh giá")} else {button("feedback-on","Nhận câu hỏi đánh giá")}))
                .when(state["manager"]==true,|d|d.child(if enabled {button("disable","Tắt cho phòng")} else {button("enable","Mở yêu cầu")}))
                .child(button("status","Làm mới"))
                .child(Button::new("living-close").ghost().label("Đóng").on_click(cx.listener(|s,_,_,cx|{s.consent.open=false;cx.notify()}))))
            .into_any_element())
    }
}
impl Chat {
    fn update_live(&mut self, op: &'static str, cx: &mut Context<Self>) {
        let mut body = serde_json::json!({"revision":self.consent.state["draft"]["revision"]});
        if matches!(op, "add" | "set-place") {
            let Some(input) = &self.consent.input else {
                return;
            };
            let name = input.read(cx).value().trim().to_string();
            if name.is_empty() {
                return;
            }
            body["name"] = name.into();
            if op == "add" {
                body["qty"] = self.consent.qty.into();
            }
        }
        self.send_living(op, None, Some(body), cx)
    }

    fn resolve_line(&mut self, choice: &str, cx: &mut Context<Self>) {
        let q = &self.consent.question;
        let body =
            serde_json::json!({"request":q["id"], "revision":q["revision"], "choice":choice});
        self.send_living("resolve", None, Some(body), cx)
    }

    fn answer_line(&mut self, cx: &mut Context<Self>) {
        let Some(input) = &self.consent.answer else {
            return;
        };
        let answer = input.read(cx).value().to_string();
        let q = &self.consent.question;
        if q["input"].is_string() {
            if !answer.trim().is_empty() && answer.chars().count() <= 60 {
                let body = serde_json::json!({
                    "request": q["id"], "revision": q["revision"],
                    "choice": "input", "answer": answer.trim()
                });
                self.send_living("resolve", None, Some(body), cx);
            }
            return;
        }
        if let Some(id) = selected_line(
            &self.consent.state["draft"],
            &self.consent.question,
            &answer,
        ) {
            self.resolve_line(&id, cx);
        }
    }

    fn private_question(
        &mut self,
        w: &mut gpui::Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        if self.consent.answer.is_none() {
            let input = cx.new(|cx| {
                crate::password_form::limited(80, false, w, cx)
                    .submit_on_enter(true)
                    .placeholder("Nhập câu trả lời riêng")
            });
            cx.subscribe(&input, |s, _, e: &InputEvent, cx| match e {
                InputEvent::PressEnter { shift: false, .. } => s.answer_line(cx),
                InputEvent::Change => cx.notify(),
                _ => {}
            })
            .detach();
            self.consent.answer = Some(input);
        }
        let panel = &self.consent;
        let q = &panel.question;
        let draft = &panel.state["draft"];
        let mut list = col()
            .id("private-choices")
            .max_h(px(170.))
            .gap(px(S))
            .overflow_y_scroll();
        for (i, choice) in q["choices"].as_array()?.iter().enumerate() {
            let id = choice.as_str()?.to_owned();
            let label = if let Some(label) = q["labels"][id.as_str()].as_str() {
                label.to_owned()
            } else if id == "confirm" {
                "Xác nhận".to_owned()
            } else if id == "all" {
                "Xác nhận xóa phần của tôi".to_owned()
            } else if id == "replace" {
                "Xác nhận thay thẻ".to_owned()
            } else {
                let item = draft["items"]
                    .as_array()?
                    .iter()
                    .find(|t| &t["id"] == choice)?;
                format!(
                    "{}. {} {} × {} {}",
                    i + 1,
                    item["name"].as_str()?,
                    item["size"].as_str().unwrap_or(""),
                    item["qty"],
                    item["notes"].as_str().unwrap_or("")
                )
            };
            list = list.child(
                Button::new(("private-choice", i))
                    .label(label)
                    .disabled(panel.busy)
                    .on_click(cx.listener(move |s, _, _, cx| s.resolve_line(&id, cx))),
            );
        }
        let mut card = col()
            .id("living-private")
            .absolute()
            .top(px(M))
            .right(px(L))
            .w(px(382.))
            .max_w(gpui::relative(0.94))
            .bg(rgb(PAPER))
            .border_1()
            .border_color(rgb(LINE))
            .shadow_md()
            .rounded(px(BOX))
            .p(px(M))
            .gap(px(S))
            .occlude()
            .child(caption("Chỉ bạn thấy", LABEL, INK));
        if let Some(sources) = q["sources"].as_array() {
            let mut evidence = col()
                .id("living-sources")
                .max_h(px(136.))
                .overflow_y_scroll()
                .gap(px(S));
            for (i, source) in sources.iter().enumerate() {
                let label = if i == 0 { "Tin của bạn" } else { "Tin chứa giá trị" };
                evidence = evidence
                    .child(caption(label, SMALL, DIM))
                    .child(caption(source["text"].as_str()?.to_owned(), LABEL, INK));
            }
            card = card.child(evidence);
        }
        card = card
            .child(caption(q["prompt"].as_str()?.to_owned(), TITLE, INK))
            .child(list);
        if !matches!(q["choices"][0].as_str(), Some("replace" | "all" | "confirm" | "correct")) {
            let input = panel.answer.as_ref()?;
            let value = input.read(cx).value();
            let valid = if q["input"].is_string() {
                card = card.child(caption(
                    "Giá trị bạn xác nhận sẽ hiện trên thẻ chung.",
                    SMALL,
                    DIM,
                ));
                !value.trim().is_empty() && value.chars().count() <= 60
            } else {
                selected_line(draft, q, &value).is_some()
            };
            card = card.child(gpui_component::input::Input::new(input)).child(
                Button::new("private-send")
                    .primary()
                    .label(if !value.is_empty() && !valid {
                        "Kiểm tra câu trả lời"
                    } else {
                        "Xác nhận"
                    })
                    .disabled(panel.busy || !valid)
                    .on_click(cx.listener(|s, _, _, cx| s.answer_line(cx))),
            );
        }
        Some(
            card.child(
                Button::new("private-skip")
                    .ghost()
                    .label("Bỏ qua")
                    .on_click(cx.listener(|s, _, _, cx| {
                        s.consent.clear_question();
                        cx.notify()
                    })),
            )
            .into_any_element(),
        )
    }

    pub(super) fn live_card(
        &mut self,
        w: &mut gpui::Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let d = &self.consent.state["draft"];
        if !self.available() || self.consent.state["active"] != true {
            return None;
        }
        if self.consent.question.is_object() {
            return self.private_question(w, cx);
        }
        if !d.is_object() {
            return None;
        }
        let channel = self.data.channel(self.info()?.channel_id?)?;
        let order = d["scenario"] == "order";
        let locked = d["locked"] == true;
        let owner = d["owner"] == self.me().to_string() || self.consent.state["manager"] == true;
        let review = d["placeReview"].is_string();
        let selecting = d["selectingPlaceAt"].is_number();
        if selecting && owner && self.consent.input.is_none() {
            let input = cx.new(|cx| {
                crate::password_form::limited(80, false, w, cx)
                    .submit_on_enter(true)
                    .placeholder("Tên quán mới")
            });
            cx.subscribe(&input, |s, _, e: &InputEvent, cx| match e {
                InputEvent::Change => cx.notify(),
                InputEvent::PressEnter { shift: false, .. } if !s.consent.error => {
                    s.update_live("set-place", cx)
                }
                _ => {}
            })
            .detach();
            self.consent.input = Some(input);
        }
        if selecting
            && owner
            && std::mem::take(&mut self.consent.focus_place)
            && let Some(input) = self.consent.input.clone()
        {
            w.defer(cx, move |w, cx| input.update(cx, |v, cx| v.focus(w, cx)));
        }
        let panel = &self.consent;
        let title = d["title"].as_str()?.to_string();
        let mut card = col()
            .id("live-draft")
            .absolute()
            .top(px(M))
            .right(px(L))
            .w(px(if panel.folded { 232. } else { 382. }))
            .max_w(gpui::relative(0.94))
            .bg(rgb(PAPER))
            .border_1()
            .border_color(rgb(LINE))
            .shadow_md()
            .rounded(px(BOX))
            .p(px(M))
            .gap(px(S))
            .occlude()
            .child(
                row()
                    .gap(px(S))
                    .child(
                        caption(title, TITLE, INK)
                            .font_weight(gpui::FontWeight::SEMIBOLD)
                            .min_w_0()
                            .flex_1()
                            .truncate(),
                    )
                    .when(!panel.folded, |r| {
                        r.child(caption(
                            if panel.busy && d["scenario"] == "meal" {
                                "Đang lưu…"
                            } else if locked {
                                "Đã chốt"
                            } else if d["preview"] == true {
                                "Bản nháp"
                            } else if review {
                                "Chờ xác nhận"
                            } else if selecting {
                                "Chờ chọn quán"
                            } else if d["scenario"] == "meal" {
                                "Chưa chốt"
                            } else {
                                "●  Đang cập nhật"
                            },
                            TIME,
                            if locked || review || selecting {
                                DIM
                            } else {
                                0x087657
                            },
                        ))
                    })
                    .child(
                        Button::new("fold-live")
                            .ghost()
                            .label(if panel.folded { "Mở" } else { "Thu gọn" })
                            .on_click(cx.listener(|s, _, _, cx| {
                                s.consent.folded = !s.consent.folded;
                                cx.notify()
                            })),
                    ),
            );
        if panel.folded {
            return Some(card.into_any_element());
        }
        let mut list = col()
            .id("live-lines")
            .gap(px(S))
            .max_h(px(182.))
            .overflow_y_scroll();
        if let Some(time) = d["proposedTime"]["time"].as_str() {
            list = list.child(caption(format!("Đề xuất đổi giờ · {time}"), LABEL, INK));
            if let Some(answers) = d["proposedTime"]["answers"].as_object() {
                let yes = answers.values().filter(|v| **v == "yes").count();
                let no = answers.len() - yes;
                list = list.child(caption(format!("{yes} đi được · {no} không đi được"), LABEL, INK));
            }
        }
        if order {
            let items = d["items"].as_array()?;
            let mut people = 0;
            let mut total = 0;
            for member in &channel.members {
                let id = member.person.user_id.to_string();
                let mut chosen = false;
                for item in items.iter().filter(|v| v["owner"] == id) {
                    let n = item["qty"].as_u64().unwrap_or(1);
                    total += n;
                    let text = ["name", "size", "notes"]
                        .iter()
                        .filter_map(|k| item[*k].as_str())
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join(" · ");
                    list = list.child(
                        row()
                            .gap(px(S))
                            .child(
                                caption(
                                    if chosen {
                                        String::new()
                                    } else {
                                        member.person.full_name.clone()
                                    },
                                    SMALL,
                                    INK,
                                )
                                .w(px(96.))
                                .truncate(),
                            )
                            .child(caption(text, SMALL, INK).min_w_0().flex_1())
                            .child(caption(format!("×{n}"), LABEL, INK)),
                    );
                    chosen = true;
                }
                if chosen {
                    people += 1
                } else if !locked {
                    list = list.child(
                        row()
                            .gap(px(S))
                            .child(
                                caption(member.person.full_name.clone(), SMALL, INK)
                                    .w(px(96.))
                                    .truncate(),
                            )
                            .child(caption("Chưa chọn", SMALL, DIM)),
                    );
                }
            }
            let unit = if d["title"] == "Đơn trà sữa" {
                "ly"
            } else {
                "phần"
            };
            card = card.child(list).child(
                caption(format!("{people} người · {total} {unit}"), LABEL, INK)
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .pt(px(S)),
            );
        } else {
            let fields = if selecting && d["previousPlace"].is_string() {
                [("Thời gian", "time"), ("Quán cũ", "previousPlace")]
            } else if d["scenario"] == "meal" {
                [("Thời gian", "time"), ("Địa điểm", "place")]
            } else {
                [("Tổng tiền", "amount"), ("Chia cho", "people")]
            };
            for (label, key) in fields {
                list = list.child(
                    row()
                        .gap(px(S))
                        .child(caption(label, SMALL, DIM).w(px(90.)))
                        .child(
                            caption(d[key].as_str().unwrap_or("Chưa rõ").to_owned(), LABEL, INK)
                                .flex_1(),
                        ),
                );
            }
            card = card.child(list);
            if d["scenario"] == "expense" {
                card = card.child(caption("Không ghi nhận thanh toán", TIME, DIM))
            }
        }
        if review || selecting {
            let message = match (review, owner) {
                (true, true) => "Nhóm vừa đổi món. Vẫn giữ quán này?",
                (true, false) => "Nhóm vừa đổi món. Chủ thẻ hoặc quản lý cần xác nhận lại quán.",
                (false, true) => "Nhập tên quán mới hoặc nhắn trong phòng.",
                (false, false) => "Chủ thẻ hoặc quản lý sẽ chọn quán mới.",
            };
            card = card.child(
                caption(message, LABEL, INK)
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .pt(px(S)),
            );
        }
        if panel.error {
            card = card.child(caption("Chưa đồng bộ được. Đang kiểm tra lại…", SMALL, DIM))
        }
        let pending = panel.confirm.or_else(|| {
            if panel.dismissed {
                None
            } else {
                match d["pending"].as_str() {
                    Some("close") => Some("close"),
                    Some("remove") => Some("remove"),
                    _ => None,
                }
            }
        });
        let cancel = Button::new("live-back")
            .ghost()
            .label("Quay lại")
            .on_click(cx.listener(|s, _, _, cx| {
                s.consent.input = None;
                s.consent.confirm = None;
                s.consent.dismissed = true;
                cx.notify()
            }));
        let mut actions = row().gap(px(XS)).flex_wrap();
        if let Some(op) = pending.filter(|_| owner) {
            actions = actions.child(cancel).child(
                Button::new("live-confirm")
                    .primary()
                    .label(if op == "close" {
                        "Xác nhận chốt"
                    } else {
                        "Xác nhận bỏ thẻ"
                    })
                    .disabled(panel.busy || panel.error)
                    .on_click(cx.listener(move |s, _, _, cx| s.update_live(op, cx))),
            );
        } else if order && let Some(input) = &panel.input {
            card = card.child(gpui_component::input::Input::new(input));
            actions = actions
                .child(
                    Button::new("minus-live")
                        .ghost()
                        .label("−")
                        .disabled(panel.qty <= 1)
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.consent.qty -= 1;
                            cx.notify()
                        })),
                )
                .child(caption(panel.qty.to_string(), LABEL, INK))
                .child(
                    Button::new("plus-live")
                        .ghost()
                        .label("+")
                        .disabled(panel.qty >= 50)
                        .on_click(cx.listener(|s, _, _, cx| {
                            s.consent.qty += 1;
                            cx.notify()
                        })),
                )
                .child(cancel)
                .child(
                    Button::new("add-live")
                        .primary()
                        .label("Thêm")
                        .disabled(panel.busy || panel.error)
                        .on_click(cx.listener(|s, _, _, cx| s.update_live("add", cx))),
                );
        } else {
            if order && !locked {
                actions = actions.child(Button::new("live-item").label("+ Thêm món").on_click(
                    cx.listener(|s, _, w, cx| {
                        let input = cx.new(|cx| {
                            crate::password_form::limited(80, false, w, cx)
                                .placeholder("Tên món, size, ghi chú")
                        });
                        input.update(cx, |v, cx| v.focus(w, cx));
                        s.consent.input = Some(input);
                        s.consent.qty = 1;
                        cx.notify()
                    }),
                ));
            }
            if owner {
                let choice = |op: &'static str, label: &'static str| {
                    let body = serde_json::json!({"revision":d["revision"]});
                    Button::new(op)
                        .label(label)
                        .disabled(panel.busy || panel.error)
                        .on_click(cx.listener(move |s, _, _, cx| {
                            s.send_living(op, None, Some(body.clone()), cx)
                        }))
                };
                if review {
                    actions = actions
                        .child(choice("keep-place", "Giữ nguyên").primary())
                        .child(choice("change-place", "Chọn quán khác"));
                }
                if selecting && let Some(input) = &panel.input {
                    card = card.child(gpui_component::input::Input::new(input));
                    let ready =
                        !panel.busy && !panel.error && !input.read(cx).value().trim().is_empty();
                    actions = actions.child(
                        Button::new("set-place")
                            .primary()
                            .child(caption(
                                "Lưu địa điểm",
                                SMALL,
                                if ready { PAPER } else { DIM },
                            ))
                            .accessibility_label("Lưu địa điểm")
                            .disabled(!ready)
                            .on_click(cx.listener(|s, _, _, cx| s.update_live("set-place", cx))),
                    );
                    if d["previousPlace"].is_string() {
                        actions = actions.child(choice("keep-place", "Dùng lại quán cũ"));
                    }
                }
                actions = actions.child(Button::new("drop-live").ghost().label("Bỏ thẻ").on_click(
                    cx.listener(|s, _, _, cx| {
                        s.consent.confirm = Some("remove");
                        cx.notify()
                    }),
                ));
                if !locked && !review && !selecting {
                    actions = actions.child(
                        Button::new("lock-live")
                            .primary()
                            .label(if order { "Chốt đơn" } else { "Chốt" })
                            .disabled(order && d["items"].as_array().is_none_or(Vec::is_empty))
                            .on_click(cx.listener(|s, _, _, cx| {
                                s.consent.confirm = Some("close");
                                cx.notify()
                            })),
                    );
                }
            }
        }
        if panel.state["canUndo"] == true && panel.confirm.is_none() && !locked {
            let body = serde_json::json!({"revision": d["revision"]});
            actions = actions.child(
                Button::new("undo-living")
                    .ghost()
                    .label("Hoàn tác")
                    .disabled(panel.busy || panel.error)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.send_living("undo", None, Some(body.clone()), cx)
                    })),
            );
        }
        card = card.child(actions);
        if d["scenario"] == "meal" {
            let participants = d["participants"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default();
            let me = self.me().to_string();
            let joined = participants
                .iter()
                .any(|id| id.as_str() == Some(me.as_str()));
            let names = channel
                .members
                .iter()
                .filter(|member| {
                    let id = member.person.user_id.to_string();
                    participants.iter().any(|p| p.as_str() == Some(id.as_str()))
                })
                .map(|member| member.person.full_name.as_str())
                .collect::<Vec<_>>();
            let label = if names.is_empty() {
                "Chưa có ai tham gia".to_string()
            } else {
                format!("{} người tham gia", names.len())
            };
            let mut attendance = col()
                .border_t_1()
                .border_color(rgb(LINE))
                .pt(px(S))
                .gap(px(XS))
                .child(
                    row()
                        .gap(px(S))
                        .child(caption(label, SMALL, DIM).flex_1())
                        .when(!locked, |r| {
                            let op = if joined { "leave" } else { "join" };
                            r.child(
                                Button::new("meal-participation")
                                    .label(if joined { "Rút tên" } else { "Tham gia" })
                                    .disabled(panel.busy || panel.error)
                                    .on_click(
                                        cx.listener(move |s, _, _, cx| s.update_live(op, cx)),
                                    ),
                            )
                        }),
                );
            if !names.is_empty() {
                attendance = attendance.child(
                    col()
                        .id("meal-names")
                        .max_h(px(72.))
                        .overflow_y_scroll()
                        .child(caption(names.join(" · "), LABEL, INK)),
                );
            }
            card = card.child(attendance);
        }
        Some(card.into_any_element())
    }
}

fn selected_line(draft: &Value, question: &Value, answer: &str) -> Option<String> {
    let text = answer
        .trim_matches(|c: char| !c.is_alphanumeric())
        .to_lowercase();
    let mut name = text.as_str();
    for suffix in [" nhé", " nha", " ấy", " đó", " đi"] {
        name = name.strip_suffix(suffix).unwrap_or(name).trim_end();
    }
    let name = name.strip_prefix("món ").unwrap_or(name);
    if name.is_empty() {
        return None;
    }
    let choices = question["choices"].as_array()?;
    let ordinal = match name {
        "ly trước" | "ly đầu" | "cái đầu" | "đầu tiên" | "thứ nhất" | "cái thứ nhất" => Some(0),
        "thứ hai" | "cái thứ hai" | "ly thứ hai" => Some(1),
        "ly sau" | "ly cuối" | "cuối" | "cái cuối" | "cuối cùng" => choices.len().checked_sub(1),
        _ => name.parse::<usize>().ok().and_then(|n| n.checked_sub(1)),
    };
    if let Some(i) = ordinal {
        return choices.get(i)?.as_str().map(str::to_owned);
    }
    let mut matches = draft["items"].as_array()?.iter().filter(|item| {
        choices.contains(&item["id"])
            && item["name"]
                .as_str()
                .is_some_and(|n| format!(" {} ", n.to_lowercase()).contains(&format!(" {name} ")))
    });
    let id = matches.next()?["id"].as_str()?.to_owned();
    matches.next().is_none().then_some(id)
}

#[test]
fn private_answer_matches_only_one_offered_line() {
    let draft = serde_json::json!({"items":[{"id":"a","name":"Matcha Latte"},{"id":"b","name":"Trà đào"},{"id":"c","name":"Matcha"}]});
    let q = serde_json::json!({"choices":["a","b"]});
    assert_eq!(selected_line(&draft, &q, "ly sau").as_deref(), Some("b"));
    assert_eq!(selected_line(&draft, &q, "cái thứ hai ấy").as_deref(), Some("b"));
    assert_eq!(selected_line(&draft, &q, "1").as_deref(), Some("a"));
    assert!(selected_line(&draft, &q, "3").is_none());
    assert_eq!(
        selected_line(&draft, &q, "matcha ấy!").as_deref(),
        Some("a")
    );
    assert_eq!(
        selected_line(&draft, &q, "trà đào nhé").as_deref(),
        Some("b")
    );
    assert!(selected_line(&draft, &q, "không phải matcha").is_none());
    assert!(selected_line(&draft, &serde_json::json!({"choices":["a","c"]}), "matcha").is_none());
}
