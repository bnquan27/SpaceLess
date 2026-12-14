use std::{ffi::OsString, path::Path, time::Duration};

use gpui::{App, Entity, EntityInputHandler, Keystroke, Window};
use gpui_component::{WindowExt, input::AnyInputState};

enum Step {
    Key(Keystroke),
    Hover(f32, f32),
    Scroll(f32, f32, f32),
    Click(f32, f32, Option<f32>, usize),
    Drop(gpui::ExternalPaths),
    Compose(Option<String>),
    Sleep(Duration),
    Shot(OsString),
    Quit,
}

fn active() -> bool {
    std::env::var_os("SPACELESS_SCREENSHOT").is_some()
        || std::env::var_os("SPACELESS_QA_KEYS").is_some()
}

fn scale() -> Option<f32> {
    match std::env::var("SPACELESS_QA_SCALE").as_deref() {
        Ok("100") => Some(1.),
        Ok("125") => Some(1.25),
        Ok("150") => Some(1.5),
        _ => None,
    }
}

fn steps() -> Vec<Step> {
    let target = std::env::var_os("SPACELESS_SCREENSHOT");
    let mut steps = Vec::new();
    for token in std::env::var("SPACELESS_QA_KEYS")
        .unwrap_or_default()
        .split_whitespace()
    {
        if token == "quit" {
            steps.push(Step::Quit);
        } else if let Some(text) = token.strip_prefix("mark:") {
            steps.push(Step::Compose(Some(text.to_owned())));
        } else if token == "unmark" {
            steps.push(Step::Compose(None));
        } else if let Some(text) = token.strip_prefix("type:") {
            let text = url::form_urlencoded::parse(format!("v={text}").as_bytes())
                .next()
                .unwrap()
                .1
                .into_owned();
            steps.extend(text.chars().map(|c| {
                Step::Key(Keystroke {
                    key: c.to_lowercase().to_string(),
                    key_char: Some(c.to_string()),
                    ..Default::default()
                })
            }));
        } else if let Some(names) = token.strip_prefix("drop:") {
            let root = std::env::var_os("SPACELESS_QA_DATA").expect("QA data directory");
            let paths = names.split(',').map(|name| {
                let path = Path::new(name);
                assert_eq!(path.file_name(), Some(path.as_os_str()));
                Path::new(&root).join(path)
            });
            steps.push(Step::Drop(gpui::ExternalPaths(paths.collect())));
        } else if let Some(point) = token
            .strip_prefix("click:")
            .or_else(|| token.strip_prefix("double:"))
        {
            let (x, y) = point.split_once(',').unwrap();
            let point = (x.parse().unwrap(), y.parse().unwrap());
            steps.push(Step::Hover(point.0, point.1));
            steps.push(Step::Click(
                point.0,
                point.1,
                None,
                if token.starts_with("double:") { 2 } else { 1 },
            ));
        } else if let Some(coords) = token.strip_prefix("scroll:") {
            let mut parts = coords.split(',').map(|n| n.parse::<f32>().unwrap());
            let (x, y) = (parts.next().unwrap(), parts.next().unwrap());
            steps.push(Step::Hover(x, y));
            steps.push(Step::Scroll(x, y, parts.next().unwrap()));
        } else if let Some(coords) = token.strip_prefix("drag:") {
            let mut parts = coords.split(',').map(|n| n.parse::<f32>().unwrap());
            let (x, y, end) = (
                parts.next().unwrap(),
                parts.next().unwrap(),
                parts.next().unwrap(),
            );
            steps.push(Step::Hover(x, y));
            steps.push(Step::Click(x, y, Some(end), 1));
        } else if let Some(point) = token.strip_prefix("hover:") {
            let (x, y) = point.split_once(',').unwrap();
            steps.push(Step::Hover(x.parse().unwrap(), y.parse().unwrap()));
        } else if let Some(millis) = token.strip_prefix("sleep:") {
            steps.push(Step::Sleep(Duration::from_millis(millis.parse().unwrap())));
        } else if let Some(name) = token.strip_prefix("shot:") {
            let path = Path::new(target.as_ref().unwrap()).with_file_name(format!("{name}.png"));
            steps.push(Step::Shot(path.into_os_string()));
        } else {
            steps.push(Step::Key(
                Keystroke::parse_with_os(token, gpui::OperatingSystem::Windows).unwrap(),
            ));
        }
    }
    if let Some(path) = target {
        steps.extend([Step::Shot(path), Step::Quit]);
    }
    steps
}

pub fn capture(window: &mut Window) {
    if active() {
        window.on_next_frame(|window, cx| {
            if let Some(scale) = scale() {
                window.set_scale_factor(scale);
            }
            run(window, steps().into_iter(), cx)
        });
    }
}

fn compose<T: EntityInputHandler>(
    input: Entity<T>,
    text: Option<String>,
    w: &mut Window,
    cx: &mut App,
) {
    input.update(cx, |s, cx| match text {
        Some(text) => s.replace_and_mark_text_in_range(None, &text, None, w, cx),
        None => s.unmark_text(w, cx),
    });
}

fn run(w: &mut Window, mut steps: std::vec::IntoIter<Step>, cx: &mut App) {
    if let Some(scale) = scale()
        && std::env::var_os("SPACELESS_QA_ROOM").is_some()
        && w.scale_factor() != scale
    {
        w.set_scale_factor(scale);
    }
    match steps.next() {
        Some(Step::Compose(text)) => w.on_next_frame(move |w, cx| {
            match w.focused_input(cx) {
                Some(AnyInputState::Input(input)) => compose(input, text, w, cx),
                Some(AnyInputState::Textarea(input)) => compose(input, text, w, cx),
                _ => panic!("No focused text input"),
            }
            run(w, steps, cx)
        }),
        Some(Step::Drop(paths)) => w.on_next_frame(move |w, cx| {
            use gpui::{FileDropEvent, PlatformInput::FileDrop};
            let position = w.mouse_position();
            w.dispatch_event(FileDrop(FileDropEvent::Entered { position, paths }), cx);
            w.on_next_frame(move |w, cx| {
                w.dispatch_event(FileDrop(FileDropEvent::Pending { position }), cx);
                w.on_next_frame(move |w, cx| {
                    w.dispatch_event(FileDrop(FileDropEvent::Submit { position }), cx);
                    run(w, steps, cx)
                })
            })
        }),
        Some(Step::Click(x, y, end, click_count)) => w.on_next_frame(move |w, cx| {
            let position = gpui::point(gpui::px(x), gpui::px(y));
            let button = gpui::MouseButton::Left;
            w.dispatch_event(
                gpui::PlatformInput::MouseDown(gpui::MouseDownEvent {
                    button,
                    position,
                    click_count,
                    modifiers: Default::default(),
                    first_mouse: false,
                }),
                cx,
            );
            w.on_next_frame(move |w, cx| {
                let mut position = position;
                if let Some(end) = end {
                    for i in 1..=6 {
                        position.x = gpui::px(x + (end - x) * i as f32 / 6.);
                        w.dispatch_event(
                            gpui::PlatformInput::MouseMove(gpui::MouseMoveEvent {
                                position,
                                pressed_button: Some(button),
                                ..Default::default()
                            }),
                            cx,
                        );
                    }
                }
                w.dispatch_event(
                    gpui::PlatformInput::MouseUp(gpui::MouseUpEvent {
                        button,
                        position,
                        click_count,
                        modifiers: Default::default(),
                    }),
                    cx,
                );
                run(w, steps, cx)
            })
        }),
        Some(Step::Scroll(x, y, delta)) => w.on_next_frame(move |w, cx| {
            use gpui::{PlatformInput, ScrollDelta, ScrollEvent, point, px};
            w.dispatch_event(
                PlatformInput::Scroll(ScrollEvent {
                    position: point(px(x), px(y)),
                    delta: ScrollDelta::Pixels(point(px(0.), px(delta))),
                    ..Default::default()
                }),
                cx,
            );
            run(w, steps, cx)
        }),
        Some(Step::Hover(x, y)) => w.on_next_frame(move |w, cx| {
            w.dispatch_event(
                gpui::PlatformInput::MouseMove(gpui::MouseMoveEvent {
                    position: gpui::point(gpui::px(x), gpui::px(y)),
                    ..Default::default()
                }),
                cx,
            );
            run(w, steps, cx)
        }),
        Some(Step::Key(keystroke)) => w.on_next_frame(move |w, cx| {
            w.dispatch_keystroke(keystroke.clone(), cx);
            w.dispatch_event(
                gpui::PlatformInput::KeyUp(gpui::KeyUpEvent { keystroke }),
                cx,
            );
            run(w, steps, cx)
        }),
        Some(Step::Sleep(duration)) => w
            .spawn(cx, async move |cx| {
                cx.background_executor().timer(duration).await;
                cx.update(|w, cx| run(w, steps, cx)).ok();
            })
            .detach(),
        Some(Step::Shot(path)) => w.on_next_frame(move |w, _| snapshot(w, path, steps, 3)),
        Some(Step::Quit) => cx.quit(),
        None => {}
    }
}

fn snapshot(w: &Window, path: OsString, steps: std::vec::IntoIter<Step>, retries: u8) {
    w.on_next_frame(move |w, cx| {
        if let Some(scale) = scale()
            && scale != w.scale_factor()
        {
            assert!(retries > 0, "Window scale changed before capture");
            w.set_scale_factor(scale);
            return snapshot(w, path, steps, retries - 1);
        }
        let frame = w.render_to_image().unwrap();
        let scale = w.scale_factor();
        let viewport = w.viewport_size();
        let width = (f32::from(viewport.width) * scale).round() as u32;
        let height = (f32::from(viewport.height) * scale).round() as u32;
        w.spawn(cx, async move |cx| {
            cx.background_executor()
                .spawn(async move {
                    std::fs::write(Path::new(&path).with_extension("scale"), scale.to_string())
                        .unwrap();
                    if width < frame.width() || height < frame.height() {
                        image::imageops::crop_imm(&frame, 0, 0, width, height)
                            .to_image()
                            .save(path)
                            .unwrap();
                    } else {
                        frame.save(path).unwrap();
                    }
                })
                .await;
            cx.update(|w, cx| run(w, steps, cx)).ok();
        })
        .detach();
    })
}
// Record layout only for the synthetic private room, without capturing pixels.
pub fn measure_room(bar: gpui::Div, title: &str, members: bool) -> gpui::Div {
    use crate::design::{FONT, TITLE};
    use gpui::{FontWeight, TextRun, font, px};
    if std::env::var("SPACELESS_QA_ROOM").as_deref() != Ok(title) {
        return bar;
    }
    let text = title.to_owned();
    bar.on_children_prepainted(move |children, w, _| {
        let mut font = font(FONT);
        font.weight = FontWeight::SEMIBOLD;
        let runs = [TextRun {
            len: text.len(),
            font,
            color: gpui::black(),
            background_color: None,
            underline: None,
            strikethrough: None,
        }];
        let line = w
            .text_system()
            .shape_line(text.clone().into(), px(TITLE), &runs, None);
        let size = w.viewport_size();
        let width = children[1].size.width;
        eprintln!(
            "ROOM_LAYOUT {} {} {} {} {} {} {}",
            f32::from(size.width),
            f32::from(size.height),
            w.scale_factor(),
            members,
            f32::from(width),
            f32::from(line.width),
            f32::from(children.last().unwrap().center().x)
        );
    })
}
