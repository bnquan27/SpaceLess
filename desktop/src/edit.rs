use std::{cell::Cell, rc::Rc};

use crate::design::*;
use gpui::{App, Div, Entity, Point, SharedString, Window, div, prelude::*, px};
use gpui_component::{
    ElementExt, Icon, Sizable,
    input::{
        AnyInputState, Copy, CorrectSpelling, Cut, Enter, Input, InputState, LearnSpelling, Paste,
        SelectAll, Textarea, TextareaState,
    },
    native_menu::NativeMenu,
};
use gpui_kit_assets::IconName;

fn menu(state: &AnyInputState, cx: &App) -> NativeMenu {
    let allowed = match state {
        AnyInputState::Input(input) => input.read(cx).context_menu_capabilities(),
        AnyInputState::Textarea(input) => input.read(cx).context_menu_capabilities(),
        _ => return NativeMenu::new(),
    };
    let editable = !allowed.is_disabled() && !allowed.is_readonly();
    let wrong = match state {
        AnyInputState::Textarea(input) if editable => input.read(cx).context_menu_misspelling(cx),
        _ => None,
    };
    let fixes = match wrong {
        Some(wrong) => wrong
            .guesses
            .into_iter()
            .fold(NativeMenu::new(), |menu, replacement| {
                menu.menu(
                    replacement.clone(),
                    Box::new(CorrectSpelling { replacement }),
                )
            })
            .menu("Thêm vào từ điển", Box::new(LearnSpelling))
            .separator(),
        None => NativeMenu::new(),
    };
    fixes
        .menu_with_disabled("Cắt", !(editable && allowed.is_copyable()), Box::new(Cut))
        .menu_with_disabled("Sao chép", !allowed.is_copyable(), Box::new(Copy))
        .menu_with_disabled("Dán", !editable, Box::new(Paste))
        .separator()
        .menu("Chọn tất cả", Box::new(SelectAll))
}

fn shortcuts(by_key: AnyInputState) -> Div {
    let corner = Rc::new(Cell::new(Point::default()));
    let shown = corner.clone();
    let input = by_key.clone();
    div()
        .w_full()
        .capture_action(move |_: &Enter, _, cx| {
            let composing = match &input {
                AnyInputState::Input(state) => state.read(cx).is_composing(),
                AnyInputState::Textarea(state) => state.read(cx).is_composing(),
                _ => false,
            };
            if composing {
                cx.stop_propagation();
            }
        })
        .on_action(|_: &Enter, _, _| {})
        .on_prepaint(move |bounds, _, _| shown.set(bounds.bottom_left()))
        .on_key_down(move |e, w: &mut Window, cx| {
            if e.keystroke.key == "f10" && e.keystroke.modifiers.shift {
                cx.stop_propagation();
                menu(&by_key, cx).show(corner.get(), w, cx)
            }
        })
}

pub fn area(state: &Entity<TextareaState>, input: Textarea) -> impl IntoElement {
    let by_mouse = AnyInputState::Textarea(state.clone());
    shortcuts(by_mouse.clone()).child(input.context_menu(move |_, _, cx| menu(&by_mouse, cx)))
}

pub fn field(state: &Entity<InputState>, input: Input) -> impl IntoElement {
    let by_mouse = AnyInputState::Input(state.clone());
    shortcuts(by_mouse.clone()).child(
        input
            .large()
            .min_h(px(TARGET))
            .context_menu(move |_, _, cx| menu(&by_mouse, cx)),
    )
}

pub fn marked(input: Input, wrong: bool) -> Input {
    input.when(wrong, |input| input.border_2().border_color(rgb(INK)))
}

pub fn labelled(
    label: &'static str,
    hint: &'static str,
    error: Option<SharedString>,
    input: impl IntoElement,
) -> Div {
    col()
        .gap(px(XS))
        .child(caption(label, LABEL, INK).font_weight(gpui::FontWeight::SEMIBOLD))
        .child(input)
        .child(
            row()
                .min_h(px(XL))
                .line_height(px(XL))
                .items_start()
                .gap(px(XS))
                .map(|d| match error {
                    Some(error) => d
                        .child(
                            div()
                                .pt(px(2.))
                                .child(Icon::new(IconName::CircleAlert).size(px(L))),
                        )
                        .child(
                            caption(error, SMALL, INK)
                                .flex_1()
                                .min_w_0()
                                .font_weight(gpui::FontWeight::SEMIBOLD),
                        ),
                    None => d.child(caption(hint, SMALL, DIM)),
                }),
        )
}

pub fn spoken(label: &str, details: [Option<&str>; 2]) -> String {
    let details: Vec<_> = details.into_iter().flatten().collect();
    if details.is_empty() {
        label.to_owned()
    } else {
        format!("{label}. {}", details.join(" "))
    }
}
