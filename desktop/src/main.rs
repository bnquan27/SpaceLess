#![windows_subsystem = "windows"]

use gpui::{
    App, Bounds, Context, Entity, Window, WindowBounds, WindowOptions, div, prelude::*, px, rgb,
    size,
};
use gpui_component::{
    Root,
    button::{Button, ButtonVariants},
    input::{Input, InputState, Textarea, TextareaState},
};
use std::{io::Write, sync::mpsc};

const MODES: [&str; 4] = [
    "UniKey · Telex",
    "UniKey · VNI",
    "Windows · Vietnamese Telex",
    "Windows · Vietnamese Number Key-Based",
];

fn matches_sample(name: &str, message: &str) -> (bool, bool) {
    (name == "Tiếng Việt", message == "Tiếng Việt\nDòng hai")
}

struct TypingProbe {
    name: Entity<InputState>,
    message: Entity<TextareaState>,
    step: usize,
    results: mpsc::Sender<String>,
}

impl TypingProbe {
    fn check(&self, cx: &App) -> (bool, bool) {
        matches_sample(&self.name.read(cx).value(), &self.message.read(cx).value())
    }

    fn record(&mut self, skip: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(mode) = MODES.get(self.step) else {
            return;
        };
        let (name, message) = self.check(cx);
        let state = if skip { "skipped" } else { "checked" };
        let _ = self.results.send(format!(
            "{mode} | {state} | name={name} | message={message}"
        ));
        self.step += 1;
        self.message
            .update(cx, |input, cx| input.set_value("", window, cx));
        self.name.update(cx, |input, cx| {
            input.set_value("", window, cx);
            input.focus(window, cx);
        });
        cx.notify();
    }
}

impl Render for TypingProbe {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let page = div()
            .size_full()
            .flex()
            .flex_col()
            .bg(rgb(0xffffff))
            .text_color(rgb(0x171717))
            .p_8()
            .gap_3();
        let Some(mode) = MODES.get(self.step) else {
            window.set_window_title("SpaceLess · Đã kết thúc");
            return page
                .child(div().text_2xl().child("Đã ghi nhận 4 lượt"))
                .child(
                    "Chuyển về ENG và trả UniKey về kiểu gõ ban đầu. Bạn có thể đóng cửa sổ này.",
                );
        };
        let (name, message) = self.check(cx);
        let matched = name && message;
        let note = if self.step < 2 {
            "Chọn ENG trên Windows. Bật UniKey và chọn đúng kiểu gõ ở trên."
        } else {
            "Tắt chế độ gõ tiếng Việt của UniKey. Chọn bộ gõ trên thanh tác vụ Windows."
        };
        window.set_window_title(&format!("SpaceLess · {mode} · {}/4", self.step + 1));
        page.child(format!("KIỂM TRA BỘ GÕ    {}/4", self.step + 1))
            .child(div().text_2xl().child(*mode))
            .child(note)
            .child("Gõ trực tiếp theo mẫu, không dán. Ở ô thứ hai, nhấn Enter giữa hai dòng.")
            .child(div().mt_2().child(if name {
                "Tên hiển thị   ·   Khớp"
            } else {
                "Tên hiển thị   ·   Tiếng Việt"
            }))
            .child(Input::new(&self.name).aria_label("Tên hiển thị"))
            .child(div().mt_2().child(if message {
                "Tin nhắn   ·   Khớp"
            } else {
                "Tin nhắn   ·   Dòng 1 “Tiếng Việt”   /   Dòng 2 “Dòng hai”"
            }))
            .child(
                Textarea::new(&self.message)
                    .aria_label("Tin nhắn")
                    .h(px(92.)),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_3()
                    .child(
                        Button::new("save")
                            .primary()
                            .label(if matched {
                                "Xác nhận đúng cả hai ô"
                            } else {
                                "Ghi nhận chưa khớp"
                            })
                            .on_click(
                                cx.listener(|this, _, window, cx| this.record(false, window, cx)),
                            ),
                    )
                    .child(Button::new("skip").label("Bỏ qua lượt này").on_click(
                        cx.listener(|this, _, window, cx| this.record(true, window, cx)),
                    )),
            )
            .child("Chỉ ghi tên bộ gõ và kết quả so khớp. Không lưu chữ đã nhập.")
    }
}

mod board;
mod media;

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--board") {
        return board::run();
    }
    if std::env::args().nth(1).as_deref() == Some("--media") {
        return media::run();
    }
    let (results, rx) = mpsc::channel::<String>();
    let writer = std::thread::spawn(move || {
        let Some(path) = std::env::var_os("SPACELESS_TYPING_REPORT") else {
            return;
        };
        let mut file = std::fs::File::create_new(path).expect("Không tạo được tệp kết quả");
        for result in rx {
            writeln!(file, "{result}").expect("Không lưu được kết quả");
        }
    });
    gpui_platform::application().run(move |cx: &mut App| {
        gpui_component::init(cx);
        cx.on_window_closed(|cx, _| {
            if cx.windows().is_empty() {
                cx.quit();
            }
        })
        .detach();
        let bounds = Bounds::centered(None, size(px(720.), px(580.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                ..Default::default()
            },
            move |window, cx| {
                let view = cx.new(|cx| {
                    let name = cx.new(|cx| InputState::new(window, cx));
                    let message = cx.new(|cx| TextareaState::new(window, cx));
                    cx.observe(&name, |_, _, cx| cx.notify()).detach();
                    cx.observe(&message, |_, _, cx| cx.notify()).detach();
                    name.update(cx, |input, cx| input.focus(window, cx));
                    TypingProbe {
                        name,
                        message,
                        step: 0,
                        results,
                    }
                });
                cx.new(|cx| Root::new(view, window, cx))
            },
        )
        .detach_and_log_err(cx);
        cx.activate(true);
    });
    let _ = writer.join();
}

#[test]
fn check_accents_and_line_breaks_without_trimming_extra_input() {
    assert_eq!(
        matches_sample("Tiếng Việt", "Tiếng Việt\nDòng hai"),
        (true, true)
    );
    assert_eq!(
        matches_sample("Tieng Viet", "Tiếng Việt Dòng hai"),
        (false, false)
    );
    assert_eq!(
        matches_sample("Tiếng Việt ", "Tiếng Việt\nDòng hai"),
        (false, true)
    );
}
