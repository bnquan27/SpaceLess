use std::{mem, rc::Rc};

use gpui::{
    Anchor, AnyElement, App, Context, Div, ElementId, FocusHandle, ObjectFit, ScrollHandle,
    SharedString, Stateful, Window, canvas, div, img, prelude::*, px,
};
use gpui_component::{
    Disableable, Icon, Sizable, ThemeStyled,
    button::{Button, ButtonVariants},
    checkbox::Checkbox,
    menu::{DropdownMenu, PopupMenu, PopupMenuItem},
    scroll::ScrollableElement,
};
use gpui_kit_assets::IconName;

use super::{Workspace, count};
use crate::{
    design::*,
    model::{Channel, Person, initials},
    sync::Link,
};

pub fn icon(name: IconName) -> Icon {
    Icon::new(name).size(px(ICON))
}

pub fn choice(label: impl Into<SharedString>, image: Option<IconName>) -> PopupMenuItem {
    let label = label.into();
    PopupMenuItem::element({
        let label = label.clone();
        move |_, _| {
            row()
                .relative()
                .min_h(px(AIR))
                .gap(px(M))
                .text_size(px(LABEL))
                .child(Pointer)
                .children(image.clone().map(icon))
                .child(label.clone())
        }
    })
    .accessibility_label(label)
}

#[derive(IntoElement)]
struct Pointer;

impl RenderOnce for Pointer {
    fn render(self, w: &mut Window, _: &mut App) -> impl IntoElement {
        let highlighted = w.text_style().color == rgb(BLACK).into();
        div()
            .absolute()
            .left(px(-XS - 1.))
            .top(px(S))
            .bottom(px(S))
            .w(px(3.))
            .rounded_full()
            .when(highlighted, |d| d.bg(rgb(INK)))
    }
}

pub trait Off {
    fn off(self, off: bool) -> Self;
}

impl Off for Button {
    fn off(self, off: bool) -> Self {
        self.disabled(off).when(off, |b| b.text_color(rgb(DIM)))
    }
}

pub trait Later {
    fn then(self, act: impl Fn(&mut Window, &mut App) + 'static) -> Self;
}

impl Later for PopupMenuItem {
    fn then(self, act: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        let act = Rc::new(act);
        self.on_click(move |_, w, cx| {
            let act = act.clone();
            w.defer(cx, move |w, cx| w.defer(cx, move |w, cx| act(w, cx)))
        })
    }
}

pub fn pane(scroll: &ScrollHandle, body: Stateful<Div>) -> Div {
    let long = scroll.max_offset().y > px(1.);
    let handle = scroll.clone();
    div()
        .relative()
        .min_h_0()
        .child(body.overflow_y_scroll().track_scroll(scroll))
        .when(long, |d| d.vertical_scrollbar(scroll))
        .child(canvas(
            move |_, w, _| {
                if (handle.max_offset().y > px(1.)) != long {
                    w.on_next_frame(|w, _| w.refresh())
                }
            },
            |_, _, _, _| {},
        ))
}

#[derive(IntoElement)]
pub struct Kept {
    id: ElementId,
    scroll: ScrollHandle,
    chosen: bool,
    child: AnyElement,
}

pub fn kept(
    id: impl Into<ElementId>,
    scroll: &ScrollHandle,
    chosen: bool,
    child: impl IntoElement,
) -> Kept {
    Kept {
        id: id.into(),
        scroll: scroll.clone(),
        chosen,
        child: child.into_any_element(),
    }
}

pub fn sought(
    id: impl Into<ElementId>,
    scroll: &ScrollHandle,
    on: bool,
    child: impl IntoElement,
) -> Kept {
    let child = div()
        .mx(px(-S))
        .px(px(S))
        .rounded(px(RADIUS))
        .when(on, |d| d.bg(rgb(PICK)))
        .child(child);
    kept(id, scroll, on, child)
}

impl RenderOnce for Kept {
    fn render(self, w: &mut Window, cx: &mut App) -> impl IntoElement {
        let state = w.use_keyed_state(self.id, cx, |_, cx| {
            (cx.focus_handle().tab_stop(false), (false, None))
        });
        let focus = state.read(cx).0.clone();
        let (scroll, chosen) = (self.scroll, self.chosen);
        div()
            .relative()
            .w_full()
            .flex_shrink_0()
            .track_focus(&focus)
            .child(self.child)
            .child(
                canvas(
                    move |bounds, w, cx| {
                        let place = bounds.top() - scroll.offset().y;
                        let focused = focus.contains_focused(w, cx).then_some(place);
                        let now = (chosen, focused);
                        let before = state.update(cx, |state, _| mem::replace(&mut state.1, now));
                        if !(now.0 && !before.0 || now.1.is_some() && now.1 != before.1) {
                            return;
                        }
                        w.on_next_frame(move |w, _| {
                            let view = scroll.bounds();
                            let mut offset = scroll.offset();
                            if bounds.top() < view.top() + px(S) {
                                offset.y += view.top() + px(S) - bounds.top()
                            } else if bounds.bottom() > view.bottom() - px(S) {
                                offset.y -= bounds.bottom() - view.bottom() + px(S)
                            } else {
                                return;
                            }
                            offset.y = offset.y.clamp(-scroll.max_offset().y, px(0.));
                            scroll.set_offset(offset);
                            w.refresh()
                        })
                    },
                    |_, _, _, _| {},
                )
                .absolute()
                .inset_0(),
            )
    }
}

pub fn tick(id: impl Into<gpui::ElementId>, label: &'static str) -> Checkbox {
    Checkbox::new(id)
        .large()
        .accessibility_label(label)
        .child(div().pb(px(XS)).child(label))
}

pub fn opens(
    button: Button,
    anchor: Anchor,
    menu: impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static,
) -> impl IntoElement {
    watched(button, anchor, |_, _, _| {}, menu)
}

pub fn watched(
    button: Button,
    anchor: Anchor,
    changed: impl Fn(&bool, &mut Window, &mut App) + 'static,
    menu: impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static,
) -> impl IntoElement {
    button
        .on_click(|_, _, _| {})
        .dropdown_menu_with_anchor(anchor, menu)
        .on_open_change(changed)
}

pub fn track(slider: impl IntoElement) -> Div {
    div()
        .relative()
        .child(
            div()
                .absolute()
                .left_0()
                .right_0()
                .top(px(9.))
                .h(px(6.))
                .rounded_full()
                .bg(rgb(BORDER)),
        )
        .child(slider)
}

pub fn tool(
    id: impl Into<gpui::ElementId>,
    name: IconName,
    label: impl Into<SharedString>,
) -> Button {
    let label = label.into();
    Button::new(id)
        .ghost()
        .p_0()
        .child(icon(name))
        .tooltip(label.clone())
        .accessibility_label(label)
        .size(px(AIR))
}

pub fn tab(
    id: impl Into<gpui::ElementId>,
    label: impl Into<SharedString>,
    selected: bool,
) -> Button {
    let label = label.into();
    let shown = |bold: bool| {
        div()
            .when(bold, |d| d.font_weight(gpui::FontWeight::SEMIBOLD))
            .child(label.clone())
    };
    Button::new(id)
        .ghost()
        .large()
        .h(px(AIR))
        .px(px(M))
        .accessibility_label(match selected {
            true => format!("{label}, đang xem").into(),
            false => label.clone(),
        })
        .when(selected, |b| b.bg(rgb(PICK)))
        .child(
            row()
                .relative()
                .h_full()
                .child(shown(true).text_color(gpui::transparent_black()))
                .child(
                    shown(selected)
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center(),
                )
                .when(selected, |d| {
                    d.child(
                        div()
                            .absolute()
                            .bottom_0()
                            .left_0()
                            .right_0()
                            .h(px(2.))
                            .bg(rgb(INK)),
                    )
                }),
        )
}

#[derive(IntoElement)]
pub struct Ring(pub FocusHandle, pub Stateful<Div>);

impl RenderOnce for Ring {
    fn render(self, w: &mut Window, cx: &mut App) -> impl IntoElement {
        let focused = self.0.is_focused(w);
        self.1
            .track_focus(&self.0)
            .when(focused, |d| d.focus_ring_style(w, cx))
    }
}

pub fn badge(unread: u32) -> Option<Div> {
    (unread > 0).then(|| {
        row()
            .flex_shrink_0()
            .justify_center()
            .min_w(px(XL))
            .h(px(XL))
            .px(px(XS + 2.))
            .rounded_full()
            .bg(rgb(INK))
            .child(caption(count(unread), TIME, PAPER).font_weight(gpui::FontWeight::SEMIBOLD))
    })
}

pub fn picked(selected: bool) -> Div {
    div()
        .rounded(px(RADIUS))
        .border_l_2()
        .border_color(rgb(PANEL))
        .when(selected, |d| d.bg(rgb(PICK)).border_color(rgb(INK)))
}

pub fn title_bar(pad: f32) -> Div {
    row()
        .h(px(HEADER))
        .flex_shrink_0()
        .w_full()
        .px(px(pad))
        .gap(px(M))
        .border_b_1()
        .border_color(rgb(LINE))
}

pub fn clipped(label: impl Into<SharedString>, font: f32, color: u32) -> Div {
    caption(label, font, color)
        .line_height(px(font * 1.5))
        .min_w_0()
        .truncate()
}

impl Workspace {
    fn picture(&self, url: Option<&String>) -> Option<gpui::Img> {
        let image = self.images.get(url?)?.image()?;
        Some(
            img(image)
                .absolute()
                .inset_0()
                .size_full()
                .object_fit(ObjectFit::Cover),
        )
    }

    pub fn face(&self, person: &Person, size: f32) -> Div {
        self.portrait(person, size, true)
    }
    pub fn portrait(&self, person: &Person, size: f32, show_status: bool) -> Div {
        let picture = self.picture(person.avatar_url.as_ref());
        let (fill, ink) = match person.user_id.0 % 4 {
            0 => (INK, PAPER),
            1 => (DIM, PAPER),
            2 => (LINE, INK),
            _ => (PICK, INK),
        };
        let online = self.data.as_ref().and_then(|data| {
            let me = data.profile.user_id == person.user_id;
            match me && self.link != Link::Ready {
                true => Some(false),
                false => data.online(person.user_id),
            }
        });
        div()
            .relative()
            .flex_shrink_0()
            .size(px(size))
            .child(
                row()
                    .relative()
                    .size_full()
                    .justify_center()
                    .overflow_hidden()
                    .rounded_full()
                    .bg(rgb(fill))
                    .text_size(px(SMALL))
                    .font_weight(gpui::FontWeight::SEMIBOLD)
                    .text_color(rgb(ink))
                    .when(picture.is_none(), |d| d.child(initials(&person.full_name)))
                    .children(picture.map(|image| image.rounded_full())),
            )
            .when_some(online.filter(|_| show_status), |d, online| {
                d.child(
                    div()
                        .absolute()
                        .bottom(px(-1.))
                        .right(px(-1.))
                        .size(px(M))
                        .rounded_full()
                        .border_2()
                        .border_color(rgb(PAPER))
                        .bg(rgb(if online { INK } else { PAPER }))
                        .when(!online, |d| {
                            d.child(
                                div()
                                    .size_full()
                                    .rounded_full()
                                    .border_2()
                                    .border_color(rgb(BORDER)),
                            )
                        }),
                )
            })
    }

    pub fn mark(&self, channel: &Channel, size: f32) -> Div {
        let picture = self.picture(channel.icon_url.as_ref());
        row()
            .relative()
            .flex_shrink_0()
            .size(px(size))
            .justify_center()
            .overflow_hidden()
            .rounded(px(BOX))
            .bg(rgb(PICK))
            .text_size(px(if size > AIR { TITLE } else { LABEL }))
            .font_weight(gpui::FontWeight::SEMIBOLD)
            .text_color(rgb(INK))
            .when(picture.is_none(), |d| {
                d.child(initials(&channel.channel_name))
            })
            .children(picture.map(|image| image.rounded(px(BOX))))
    }
}
