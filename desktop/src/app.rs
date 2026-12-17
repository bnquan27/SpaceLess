#![windows_subsystem = "windows"]

mod account;
mod clock;
mod design;
mod edit;
mod login;
mod markup;
mod model;
mod net;
mod password_form;
#[cfg(feature = "qa")]
mod qa;
mod saved;
mod spelling;
mod sync;
mod thread;
mod voice;
mod workspace;
use design::*;
use gpui::{App, Bounds, KeyBinding, NoAction, WindowBounds, WindowOptions, prelude::*, px, size};
use gpui_base::actions::Cancel;
use gpui_component::Root;

fn main() {
    let argument = std::env::args()
        .nth(1)
        .filter(|argument| !argument.starts_with("--"))
        .unwrap_or_default();
    let (links, inbox) = tokio::sync::mpsc::unbounded_channel();
    if !net::block_on(net::links::claim(&argument, links.clone())) {
        return;
    }
    if cfg!(not(feature = "qa")) {
        net::links::hold_installer();
        net::links::register_if_missing();
    }
    design::set_looks(net::block_on(saved::read_looks()));
    if let Some(link) = net::links::parse(&argument) {
        let _ = links.send(link);
    }
    gpui_platform::application()
        .with_assets(gpui_kit_assets::AllAssets)
        .run(move |cx: &mut App| {
            gpui_component::init(cx);
            design::apply(cx);
            cx.bind_keys([
                KeyBinding::new(
                    "enter",
                    gpui_component::menu::ShowContextMenu,
                    Some("MessageReader"),
                ),
                KeyBinding::new("enter", NoAction, Some("Dialog")),
                KeyBinding::new("tab", Cancel, Some("PopupMenu")),
                KeyBinding::new("shift-tab", Cancel, Some("PopupMenu")),
            ]);
            cx.on_window_closed(|cx, _| cx.quit()).detach();
            let compact = std::env::args().any(|arg| arg == "--small");
            let minimum = size(px(MIN_W), px(MIN_H));
            let bounds = Bounds::centered(
                None,
                if compact {
                    minimum
                } else {
                    size(px(WIDTH), px(HEIGHT))
                },
                cx,
            );
            cx.open_window(
                WindowOptions {
                    window_bounds: Some(if std::env::args().any(|arg| arg == "--maximized") {
                        WindowBounds::Maximized(bounds)
                    } else {
                        WindowBounds::Windowed(bounds)
                    }),
                    window_min_size: Some(minimum),
                    ..Default::default()
                },
                move |window, cx| {
                    window.set_window_title("SpaceLess");
                    #[cfg(feature = "qa")]
                    if std::env::var_os("SPACELESS_QA_LIVING").is_some() {
                        let view = cx.new(|cx| workspace::LivingFixture::new(window, cx));
                        qa::capture(window);
                        return cx.new(|cx| Root::new(view, window, cx));
                    }
                    let view = cx.new(|cx| account::Account::new(links, inbox, window, cx));
                    #[cfg(feature = "qa")]
                    qa::capture(window);
                    cx.new(|cx| Root::new(view, window, cx))
                },
            )
            .detach_and_log_err(cx);
            cx.activate(true);
        });
}
