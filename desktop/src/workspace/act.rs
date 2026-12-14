use std::rc::Rc;

use axum::http::Method;
use gpui::{AnyView, Context, Div, Entity, FocusHandle, SharedString, Window, div, prelude::*, px};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    input::{Input, InputEvent, InputState},
};
use serde_json::Value;

use super::{Event, Workspace, parts::Off, voice::Call};
use crate::{
    design::*,
    edit,
    net::{self, workspace::Fault},
    password_form::{alert, limited},
};

type Run = Rc<dyn Fn(&mut Workspace, &mut Window, &mut Context<Workspace>)>;
type Submit = Rc<dyn Fn(&mut Workspace, String, &mut Window, &mut Context<Workspace>)>;

pub fn form<V: 'static>(
    cx: &mut Context<Workspace>,
    build: impl FnOnce(Entity<Workspace>, &mut Context<V>) -> V,
) -> Entity<V> {
    let workspace = cx.entity();
    cx.new(|cx| {
        cx.observe(&workspace, |_, _, cx| cx.notify()).detach();
        build(workspace, cx)
    })
}

pub fn field(
    state: &Entity<InputState>,
    label: &'static str,
    hint: &'static str,
    error: Option<String>,
    working: bool,
) -> Div {
    let wrong = error.is_some();
    let name = edit::spoken(
        label,
        [
            error.as_deref().or((!hint.is_empty()).then_some(hint)),
            None,
        ],
    );
    edit::labelled(
        label,
        hint,
        error.map(Into::into),
        edit::field(
            state,
            edit::marked(Input::new(state), wrong)
                .readonly(working)
                .aria_label(name),
        ),
    )
}

pub const NAME: usize = 100;

pub fn full(state: &Entity<InputState>, cx: &gpui::App) -> &'static str {
    match state.read(cx).value().chars().count() {
        NAME.. => "Đã đủ 100 ký tự, không nhập thêm được.",
        _ => "",
    }
}

pub fn begin(state: &Entity<InputState>, w: &mut Window, cx: &mut gpui::App) {
    state.update(cx, |state, cx| {
        state.focus(w, cx);
        state.select_all(w, cx)
    })
}

pub fn footer(workspace: &Workspace, back: &'static str, confirm: Button) -> Div {
    col()
        .gap(px(M))
        .children(workspace.problem.clone().map(alert))
        .child(
            row()
                .justify_end()
                .gap(px(S))
                .child(cancel(workspace.working).label(back))
                .child(confirm),
        )
}

pub fn cancel(working: bool) -> Button {
    Button::new("cancel")
        .large()
        .h(px(TARGET))
        .label("Hủy")
        .off(working)
        .on_click(|_, w, cx| w.close_dialog(cx))
}

pub fn confirm(label: &'static str, working: bool) -> Button {
    Button::new("confirm")
        .large()
        .primary()
        .h(px(TARGET))
        .loading(working)
        .label(if working { "Đang xử lý…" } else { label })
}

impl Workspace {
    pub fn dialog(
        &mut self,
        title: impl Into<gpui::SharedString>,
        view: AnyView,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.wide_dialog(title, view, DIALOG, w, cx)
    }

    pub fn wide_dialog(
        &mut self,
        title: impl Into<gpui::SharedString>,
        view: AnyView,
        width: f32,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.problem = None;
        self.notice = None;
        self.dialog_call = false;
        let title = title.into();
        let workspace = cx.entity();
        w.open_dialog(cx, move |dialog, _, _| {
            let workspace = workspace.clone();
            dialog
                .title(
                    div()
                        .id("title")
                        .role(gpui::Role::Heading)
                        .aria_level(1)
                        .aria_label(title.clone())
                        .pb(px(S))
                        .text_size(px(TITLE))
                        .child(title.clone()),
                )
                .w(px(width))
                .p(px(PAD))
                .close_button(false)
                .on_cancel(move |_, _, cx| {
                    workspace.update(cx, |s, cx| match s.problem.take() {
                        Some(_) => {
                            cx.notify();
                            false
                        }
                        None => !s.working,
                    })
                })
                .child(
                    div()
                        .id("dialog")
                        .role(gpui::Role::Group)
                        .aria_label(title.clone())
                        .child(view.clone()),
                )
        });
    }

    pub fn act<T: Send + 'static>(
        &mut self,
        reload: bool,
        work: impl Future<Output = Result<T, Fault>> + Send + 'static,
        w: &mut Window,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, T, &mut Window, &mut Context<Self>) + 'static,
    ) {
        if self.working {
            return;
        }
        self.working = true;
        self.problem = None;
        cx.notify();
        let task = net::spawn(work);
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| {
                cx.notify();
                match result {
                    Ok(value) if reload => s.refresh(move |s, w, cx| {
                        s.working = false;
                        done(s, value, w, cx)
                    }),
                    Ok(value) => {
                        s.working = false;
                        done(s, value, w, cx)
                    }
                    Err(fault) => {
                        s.working = false;
                        if matches!(fault.status, 403 | 404 | 409) {
                            s.refresh(|_, _, _| {})
                        }
                        s.report(&fault, cx);
                        s.problem = Some(fault.message)
                    }
                }
            })
            .ok();
        })
        .detach();
    }

    pub fn call(
        &mut self,
        method: Method,
        path: String,
        body: Option<Value>,
        w: &mut Window,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, Value, &mut Window, &mut Context<Self>) + 'static,
    ) {
        let auth = self.auth.clone();
        let reload = method != Method::GET;
        let work = async move { auth.call(method, &path, body).await };
        self.act(reload, work, w, cx, done)
    }

    pub fn may_close(&mut self, w: &mut Window, cx: &mut Context<Self>) -> bool {
        let manage = match self.place {
            super::Place::Manage(id, _) => self.unsaved(id, cx),
            _ => false,
        };
        let line = match (self.personal_edited(cx), manage) {
            (true, _) => "Hồ sơ có thay đổi chưa lưu. Thay đổi này sẽ mất khi đóng ứng dụng.",
            (_, true) => {
                "Cài đặt kênh có thay đổi chưa lưu. Thay đổi này sẽ mất khi đóng ứng dụng."
            }
            _ => return true,
        };
        self.ask(
            "Đóng SpaceLess?".into(),
            vec![line],
            "Bỏ thay đổi và đóng",
            |_, _, cx| cx.quit(),
            w,
            cx,
        );
        false
    }

    pub fn sign_out(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.confirm_sign_out(false, w, cx)
    }

    pub(super) fn confirm_sign_out(&mut self, saved: bool, w: &mut Window, cx: &mut Context<Self>) {
        let unsent: usize = self.saved.outbox.values().map(Vec::len).sum();
        let call = match (&self.voice.call, &self.data) {
            (Call::In(room, _), Some(data)) => data.room(*room).map(|room| room.room_name.clone()),
            _ => None,
        };
        let mut lines = Vec::new();
        if unsent > 0 {
            lines.push(format!(
                "Bạn còn {unsent} tin chưa gửi. Các tin này sẽ mất khi đăng xuất."
            ))
        }
        let edited = self.personal_edited(cx);
        if edited {
            lines.push("Hồ sơ có thay đổi chưa lưu. Thay đổi này sẽ mất khi đăng xuất.".into())
        }
        if let Some(name) = &call {
            lines.push(format!(
                "Bạn đang trong phòng thoại {name}. Đăng xuất sẽ rời cuộc gọi."
            ))
        }
        if lines.is_empty() {
            return cx.emit(Event::SignOut);
        }
        self.ask(
            if saved {
                "Đã lưu hồ sơ. Đăng xuất?"
            } else {
                "Đăng xuất?"
            }
            .into(),
            lines,
            if unsent > 0 {
                "Bỏ tin và đăng xuất"
            } else if edited {
                "Bỏ thay đổi và đăng xuất"
            } else {
                "Rời phòng và đăng xuất"
            },
            |s, w, cx| {
                s.saved.outbox.clear();
                s.keep();
                s.hang_up(w, cx);
                w.close_dialog(cx);
                cx.emit(Event::SignOut)
            },
            w,
            cx,
        )
    }

    pub fn finish(&mut self, notice: String, w: &mut Window, cx: &mut Context<Self>) {
        w.close_dialog(cx);
        self.notice = Some(notice)
    }

    pub fn ask(
        &mut self,
        title: String,
        lines: Vec<impl Into<SharedString>>,
        label: &'static str,
        run: impl Fn(&mut Workspace, &mut Window, &mut Context<Workspace>) + 'static,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let view = form(cx, |workspace, cx| Ask {
            workspace,
            lines: lines.into_iter().map(Into::into).collect(),
            label,
            run: Rc::new(run),
            stay: cx.focus_handle(),
        });
        let stay = view.read(cx).stay.clone();
        self.dialog(title, view.into(), w, cx);
        self.dialog_call = true;
        w.focus(&stay, cx)
    }

    pub fn prompt(
        &mut self,
        title: impl Into<gpui::SharedString>,
        prompt: Prompt,
        run: impl Fn(&mut Workspace, String, &mut Window, &mut Context<Workspace>) + 'static,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let view = form(cx, |workspace, cx| {
            let state =
                cx.new(|cx| limited(NAME, false, w, cx).default_value(prompt.value.clone()));
            cx.subscribe_in(&state, w, |s: &mut Entry, _, e: &InputEvent, w, cx| {
                match e {
                    InputEvent::PressEnter { .. } => s.submit(w, cx),
                    InputEvent::Change => s.error = None,
                    _ => return,
                }
                cx.notify()
            })
            .detach();
            Entry {
                workspace,
                state,
                prompt,
                error: None,
                run: Rc::new(run),
            }
        });
        let state = view.read(cx).state.clone();
        self.dialog(title, view.into(), w, cx);
        begin(&state, w, cx)
    }
}

struct Ask {
    workspace: Entity<Workspace>,
    lines: Vec<SharedString>,
    label: &'static str,
    run: Run,
    stay: FocusHandle,
}

impl Render for Ask {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let working = workspace.working;
        let protect = matches!(self.label, "Bỏ tin" | "Xóa với mọi người");
        col()
            .font_family(FONT)
            .gap(px(L))
            .children(self.lines.iter().map(|line| text(line.clone(), BODY, INK)))
            .children(workspace.problem.clone().map(alert))
            .child(
                row()
                    .justify_end()
                    .gap(px(S))
                    .child(
                        cancel(working)
                            .when(protect, |b| b.primary().label("Giữ tin"))
                            .when(self.label == "Rời phòng và đăng xuất", |b| {
                                b.label("Ở lại cuộc gọi")
                            })
                            .track_focus(&self.stay),
                    )
                    .child(
                        confirm(self.label, working)
                            .when(protect, |b| b.outline())
                            .on_click(cx.listener(|s, _, w, cx| {
                                let run = s.run.clone();
                                s.workspace.update(cx, |s, cx| run(s, w, cx))
                            })),
                    ),
            )
            .children(workspace.dialog_status())
    }
}

pub struct Prompt {
    pub warning: &'static str,
    pub label: &'static str,
    pub value: String,
    pub confirm: &'static str,
    pub exact: Option<String>,
    pub blank: bool,
}

struct Entry {
    workspace: Entity<Workspace>,
    state: Entity<InputState>,
    prompt: Prompt,
    error: Option<String>,
    run: Submit,
}

impl Entry {
    fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let value = self.state.read(cx).value().trim().to_owned();
        self.error = match &self.prompt.exact {
            _ if value.is_empty() && !self.prompt.blank => {
                Some("Nhập tên trước khi tiếp tục.".into())
            }
            Some(exact) if exact.trim().to_lowercase() != value.to_lowercase() => {
                Some("Tên chưa khớp.".into())
            }
            _ => None,
        };
        cx.notify();
        if self.error.is_some() {
            return self.state.update(cx, |state, cx| state.focus(w, cx));
        }
        let run = self.run.clone();
        self.workspace.update(cx, |s, cx| run(s, value, w, cx))
    }
}

impl Render for Entry {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let working = workspace.working;
        col()
            .font_family(FONT)
            .gap(px(M))
            .when(!self.prompt.warning.is_empty(), |d| {
                d.child(text(self.prompt.warning, BODY, INK))
            })
            .child(field(
                &self.state,
                self.prompt.label,
                full(&self.state, cx),
                self.error.clone().or(workspace.problem.clone()),
                working,
            ))
            .child(
                row().justify_end().gap(px(S)).child(cancel(working)).child(
                    confirm(self.prompt.confirm, working)
                        .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
                ),
            )
    }
}
