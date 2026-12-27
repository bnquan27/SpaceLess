use super::*;
use crate::workspace::chat::Chat;
use gpui::{TestAppContext, Window};
use gpui_component::Root;
use std::time::Instant;

struct Frame(gpui::AnyView);

impl Render for Frame {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        col().w(px(680.)).h(px(720.)).child(self.0.clone())
    }
}

#[test]
#[ignore]
fn large_list_frames() {
    for n in [1000, 10000] {
        for inbox in [false, true] {
            let mut app = TestAppContext::single();
            app.update(|cx| {
                gpui_component::init(cx);
                crate::design::apply(cx);
            });
            let mut panel = None;
            let mut history = None;
            let (_root, cx) = app.add_window_view(|w: &mut Window, cx| {
                let workspace = cx.new(|cx| Workspace::new(Default::default(), w, cx));
                let view: gpui::AnyView = if inbox {
                    let time = Utc::now();
                    workspace.update(cx, |s, _| {
                        s.notices.page = Some(
                            Page {
                                items: (1..=n)
                                    .map(|i| Notice {
                                        id: Id(i),
                                        room_id: Id(2),
                                        kind: RoomKind::Text,
                                        sender: "Test".into(),
                                        target: Some("Room".into()),
                                        text: format!("Thông báo **{i}**"),
                                        time,
                                        unread: true,
                                    })
                                    .collect(),
                                unread_count: n as u32,
                                through: None,
                            }
                            .into(),
                        );
                    });
                    let view = cx.new(|cx| Inbox::new(workspace, cx));
                    let stay = view.read(cx).stay.clone();
                    w.focus(&stay, cx);
                    panel = Some(view.clone());
                    view.into()
                } else {
                    let view = cx.new(|cx| Chat::large_fixture(workspace, n, w, cx));
                    history = Some(view.read(cx).fixture_list());
                    view.into()
                };
                Root::new(cx.new(|_| Frame(view)), w, cx)
            });
            let mut samples = Vec::new();
            for _ in 0..8 {
                cx.update(|w, cx| {
                    w.refresh();
                    super::super::ROWS_DRAWN.with_borrow_mut(Vec::clear);
                    let start = Instant::now();
                    w.draw(cx).clear(cx);
                    let rows = super::super::ROWS_DRAWN.with_borrow(Vec::len);
                    assert!((1..64).contains(&rows), "inbox={inbox} n={n} rows={rows}");
                    eprint!("{rows} ");
                    samples.push(start.elapsed().as_micros());
                });
            }
            samples.remove(0);
            samples.sort();
            eprintln!(
                "inbox={inbox} n={n} median_us={} samples={samples:?}",
                samples[3]
            );
            let list = history.unwrap_or_else(|| {
                cx.update(|_, cx| panel.as_ref().unwrap().read(cx).listed.clone())
            });
            assert_eq!(list.item_count(), n as usize);
            list.pause_following_tail();
            for item_ix in [0, n as usize / 2, n as usize - 1] {
                list.scroll_to(gpui::ListOffset {
                    item_ix,
                    offset_in_item: px(0.),
                });
                cx.update(|w, cx| {
                    w.refresh();
                    super::super::ROWS_DRAWN.with_borrow_mut(Vec::clear);
                    w.draw(cx).clear(cx);
                    assert!((1..64).contains(&super::super::ROWS_DRAWN.with_borrow(Vec::len)));
                    super::super::ROWS_DRAWN.with_borrow(|rows| {
                        assert!(
                            rows.contains(&item_ix),
                            "inbox={inbox} target={item_ix} rows={rows:?}"
                        );
                    });
                });
            }
            if let Some(panel) = panel {
                cx.update(|w, cx| {
                    let panel = panel.read(cx);
                    panel.listed.scroll_to(gpui::ListOffset::default());
                    let stay = panel.stay.clone();
                    w.focus(&stay, cx);
                });
                cx.update(|w, cx| w.draw(cx).clear(cx));
                cx.simulate_keystrokes("shift-tab");
                for _ in 0..3 {
                    cx.update(|w, cx| {
                        w.draw(cx).clear(cx);
                        w.simulate_next_frame(cx);
                    });
                    cx.run_until_parked();
                }
                cx.update(|w, cx| assert!(panel.read(cx).rows.last().unwrap().1.is_focused(w)));
                list.scroll_to(gpui::ListOffset::default());
                cx.update(|w, cx| {
                    w.refresh();
                    super::super::ROWS_DRAWN.with_borrow_mut(Vec::clear);
                    w.draw(cx).clear(cx);
                    super::super::ROWS_DRAWN.with_borrow(|rows| {
                        assert!(rows.contains(&0) && rows.contains(&(n as usize - 1)));
                    });
                });
                cx.simulate_keystrokes("tab");
                cx.update(|w, cx| assert!(panel.read(cx).stay.is_focused(w)));
            }
        }
    }
}
