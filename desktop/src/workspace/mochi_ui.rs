use std::sync::LazyLock;

use gpui::{Animation, AnimationExt, img};
use gpui_component::{
    button::ButtonCustomVariant,
    slider::{Slider, SliderEvent, SliderState},
};
use gpui_kit_assets::IconName;

use super::{mochi::Action, parts::tool, *};

pub(super) fn avatar(id: &'static str, size: f32) -> gpui::AnyElement {
    static BODY: LazyLock<Arc<Image>> = LazyLock::new(|| {
        Arc::new(Image::from_bytes(
            ImageFormat::Svg,
            include_bytes!("../mochi-body.svg").to_vec(),
        ))
    });
    let unit = size / 128.;
    let pose = move |d: Div, t: f32| {
        let phase = t * std::f32::consts::TAU;
        let gaze = (2.6 * phase.sin()).tanh();
        let lift = (2. * phase).sin();
        let blink = ((t - 0.73).abs() * 42.).clamp(0.12, 1.);
        d.left(px(3. * gaze * unit))
            .top(px(3. * lift * unit))
            .child(img(BODY.clone()).size(px(size)))
            .children([-1., 1.].map(|side| {
                div()
                    .absolute()
                    .left(px((52. + 14. * side + 8. * gaze) * unit))
                    .top(px((59. + 3. * side + 3. * lift - 10. * blink) * unit))
                    .w(px(10. * unit))
                    .h(px(20. * unit * blink))
                    .rounded_full()
                    .bg(rgb(0x401132))
            }))
    };
    let face = div().relative().flex_none().size(px(size));
    if looks().still {
        pose(face, 0.).into_any_element()
    } else {
        face.with_animation(
            id,
            Animation::new(Duration::from_millis(5100)).repeat(),
            pose,
        )
        .into_any_element()
    }
}

fn card() -> Div {
    col()
        .occlude()
        .bg(rgb(PAPER))
        .border_1()
        .border_color(rgb(LINE))
        .rounded(px(BOX))
        .p(px(L))
        .gap(px(M))
}

impl Workspace {
    pub(super) fn mochi_overlay(&mut self, w: &mut Window, cx: &mut Context<Self>) -> Option<Div> {
        if !self.mochi.active {
            self.mochi_speed = None;
            return None;
        }
        let mini = self.mochi.mini;
        let muted = self.mochi.muted;
        let control = |id: &'static str, icon, label: &'static str, active| {
            tool(id, icon, label).rounded(px(BOX)).custom(
                ButtonCustomVariant::new(cx)
                    .color(rgb(if active { DIM } else { 0x383838 }).into())
                    .foreground(rgb(PAPER).into())
                    .hover(rgb(0x595959).into())
                    .active(rgb(DIM).into()),
            )
        };
        let level = if muted {
            0.
        } else {
            self.mochi.level.clamp(0., 1.)
        };
        let bar = row()
            .occlude()
            .bg(rgb(0x242424))
            .p(px(S))
            .gap(px(S))
            .rounded(px(BOX))
            .child(avatar("mochi-call", 34.))
            .child(
                col()
                    .w(px(224.))
                    .child(strong("Mochi", LABEL).text_color(rgb(PAPER)))
                    .child(
                        caption(
                            if muted {
                                "Mic Mochi đã tắt".into()
                            } else {
                                self.mochi.status.clone()
                            },
                            SMALL,
                            PAPER,
                        )
                        .truncate(),
                    ),
            )
            .child(row().gap(px(3.)).mx(px(S)).children(
                [8., 16., 11., 24., 17., 27., 12., 18., 9.].map(|h| {
                    div()
                        .w(px(3.))
                        .h(px(4. + h * level))
                        .rounded_full()
                        .bg(rgb(0xff984e))
                }),
            ))
            .child(
                control(
                    "mochi-settings",
                    IconName::Settings2,
                    "Cài đặt giọng nói Mochi",
                    self.mochi.settings,
                )
                .on_click(cx.listener(|s, _, _, cx| {
                    s.mochi.settings = !s.mochi.settings;
                    cx.notify();
                })),
            )
            .child(
                control(
                    "mochi-chat",
                    IconName::MessageSquare,
                    if mini {
                        "Mở rộng trò chuyện"
                    } else {
                        "Thu nhỏ trò chuyện"
                    },
                    mini,
                )
                .on_click(cx.listener(|s, _, _, cx| {
                    s.mochi.mini = !s.mochi.mini;
                    s.mochi.settings = false;
                    s.mochi_scroll.scroll_to_bottom();
                    cx.notify();
                })),
            )
            .child(
                control(
                    "mochi-mic",
                    if muted {
                        IconName::MicOff
                    } else {
                        IconName::Mic
                    },
                    if muted {
                        "Bật mic Mochi"
                    } else {
                        "Tắt mic Mochi"
                    },
                    muted,
                )
                .on_click(cx.listener(|s, _, w, cx| s.mochi_action(Action::Mic, w, cx))),
            )
            .child(
                tool("mochi-end", IconName::PhoneOff, "Ngắt Mochi")
                    .rounded(px(BOX))
                    .bg(rgb(0xd32f2f))
                    .custom(
                        ButtonCustomVariant::new(cx)
                            .foreground(rgb(PAPER).into())
                            .hover(rgb(0xb91c1c).into())
                            .active(rgb(0x991b1b).into()),
                    )
                    .on_click(cx.listener(|s, _, w, cx| s.mochi_action(Action::Stop, w, cx))),
            );
        Some(
            col()
                .relative()
                .w_full()
                .flex_1()
                .min_h_0()
                .items_center()
                .pt(px(S))
                .child(bar)
                .when(!mini && !self.mochi.settings, |d| {
                    d.child(self.mochi_panel(cx))
                })
                .when(self.mochi.settings, |d| d.child(self.mochi_settings(w, cx))),
        )
    }

    fn mochi_settings(&mut self, w: &mut Window, cx: &mut Context<Self>) -> Div {
        let speed = self.mochi.speed;
        let slider = self.mochi_speed.get_or_insert_with(|| {
            let slider = cx.new(|_| {
                SliderState::new()
                    .min(0.5)
                    .max(2.)
                    .step(0.1)
                    .default_value(speed)
            });
            cx.subscribe_in(&slider, w, |s, _, event: &SliderEvent, w, cx| {
                if let SliderEvent::Change(value) = event {
                    s.mochi_action(Action::Speed(value.start()), w, cx);
                }
            })
            .detach();
            slider
        });
        card()
            .mt(px(S))
            .w(px(400.))
            .child(caption(
                format!("Giọng của {}", self.mochi.name),
                LABEL,
                INK,
            ))
            .child(
                row().flex_wrap().gap(px(XS)).children(
                    ["Kore", "Puck", "Aoede", "Charon", "Fenrir"]
                        .into_iter()
                        .map(|voice| {
                            Button::new(voice)
                                .large()
                                .h(px(AIR))
                                .label(voice)
                                .when(self.mochi.voice == voice, |b| b.primary())
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    s.mochi_action(Action::Voice(voice.into()), w, cx)
                                }))
                        }),
                ),
            )
            .child(
                Button::new("mochi-review")
                    .large()
                    .h(px(AIR))
                    .label(if self.saved.mochi_review {
                        "Tin web và ảnh · Duyệt trước khi gửi"
                    } else {
                        "Tin web và ảnh · Tự gửi khi lệnh rõ"
                    })
                    .on_click(
                        cx.listener(|s, _, w, cx| s.mochi_action(Action::ToggleReview, w, cx)),
                    ),
            )
            .child(caption(format!("Tốc độ phát  {speed:.1}×"), LABEL, INK))
            .child(
                row()
                    .relative()
                    .h(px(AIR))
                    .child(
                        div()
                            .absolute()
                            .w_full()
                            .h_1p5()
                            .rounded_full()
                            .bg(rgb(BORDER)),
                    )
                    .child(Slider::new(slider).accessibility_label("Tốc độ phát")),
            )
            .child(div().h(px(1.)).bg(rgb(LINE)))
            .child(
                Button::new("mochi-forget")
                    .ghost()
                    .large()
                    .h(px(AIR))
                    .label("Xóa lịch sử Mochi…")
                    .on_click(cx.listener(|s, _, w, cx| {
                        s.ask(
                            "Xóa lịch sử Mochi?".into(),
                            vec!["Tên trợ lý sẽ trở về Mochi và cuộc gọi sẽ kết thúc."],
                            "Xóa lịch sử",
                            |s, w, cx| {
                                w.close_dialog(cx);
                                s.mochi_action(Action::Forget, w, cx)
                            },
                            w,
                            cx,
                        )
                    })),
            )
    }

    fn pick_mochi_photo(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let epoch = self.mochi.epoch;
        let chosen = cx.prompt_for_paths(gpui::PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: None,
        });
        cx.spawn_in(w, async move |this, cx| {
            let Ok(Ok(Some(mut paths))) = chosen.await else {
                return;
            };
            let Some(path) = paths.pop() else { return };
            let photo = net::spawn(async move {
                let file = net::files::Attached::read(path).await.ok()?;
                if !file.mime.starts_with("image/") {
                    return None;
                }
                let data = tokio::fs::read(file.path).await.ok()?;
                if data.len() as u64 != file.size {
                    return None;
                }
                super::mochi::Photo::attachment(data)
            })
            .await
            .unwrap_or_default();
            this.update_in(cx, |s, _, cx| {
                if s.mochi.active && s.mochi.epoch == epoch {
                    s.mochi.status = if photo.is_some() {
                        "Đã chọn ảnh. Bấm Cho Mochi xem để hỏi về ảnh."
                    } else {
                        "Hãy chọn ảnh PNG, JPEG hoặc WebP dưới 25 MB."
                    }
                    .into();
                    s.mochi.attached = photo;
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn mochi_panel(&mut self, cx: &mut Context<Self>) -> Div {
        let m = &self.mochi;
        let lines = m.messages.len() + m.choices.len() + usize::from(m.share);
        if self.mochi_lines != lines {
            self.mochi_lines = lines;
            self.mochi_scroll.scroll_to_bottom();
        }
        let history = col()
            .id("mochi-history")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&self.mochi_scroll)
            .gap(px(M))
            .children(m.messages.iter().enumerate().map(|(i, (user, message))| {
                col()
                    .flex_none()
                    .gap(px(XS))
                    .child(caption(
                        if *user {
                            "Bạn".to_owned()
                        } else {
                            m.name.clone()
                        },
                        TIME,
                        DIM,
                    ))
                    .child(
                        div()
                            .rounded(px(BOX))
                            .bg(rgb(if *user { PANEL } else { 0xfff2e6 }))
                            .p(px(M))
                            .text_size(px(speech()))
                            .child(message.clone()),
                    )
                    .when_some(
                        m.galleries.iter().find(|(index, _, _)| *index == i),
                        |line, (_, images, _)| {
                            line.children(images.iter().map(|image| {
                                img(image.clone())
                                    .w_full()
                                    .h(px(186.))
                                    .flex_none()
                                    .rounded(px(BOX))
                                    .object_fit(gpui::ObjectFit::Contain)
                            }))
                        },
                    )
            }))
            .when_some(m.browser_prompt.clone(), |d, prompt| {
                d.child(div().flex_none().text_size(px(speech())).child(prompt))
            })
            .when_some(
                m.prepared.as_ref().filter(|_| !m.choices.is_empty()),
                |d, item| {
                    d.child(
                        row()
                            .gap(px(XS))
                            .flex_wrap()
                            .children(item.photos.iter().map(|p| {
                                img(p.preview.clone())
                                    .size(px(78.))
                                    .object_fit(gpui::ObjectFit::Contain)
                            })),
                    )
                },
            )
            .children(m.choices.iter().enumerate().map(|(i, label)| {
                Button::new(("mochi-choice", i))
                    .label(label.clone())
                    .when(m.prepared.is_some(), |b| b.primary())
                    .on_click(
                        cx.listener(move |s, _, w, cx| s.mochi_action(Action::Choose(i), w, cx)),
                    )
            }))
            .when(!m.choices.is_empty() || m.prepared.is_some(), |d| {
                d.child(
                    Button::new("mochi-cancel")
                        .ghost()
                        .label("Hủy")
                        .on_click(cx.listener(|s, _, w, cx| s.mochi_action(Action::Cancel, w, cx))),
                )
            })
            .when(m.share, |d| {
                d.child(
                    Button::new("mochi-share")
                        .label("Chọn màn hình để chia sẻ")
                        .on_click(cx.listener(|s, _, w, cx| s.mochi_action(Action::Share, w, cx))),
                )
            });
        let available = (self.viewport_height - 100.).max(0.);
        card()
            .absolute()
            .right(px(L))
            .top(px(AIR + 5. * S))
            .w(px(344.))
            .h(px(available.min(if lines == 0 { 224. } else { 610. })))
            .child(
                col()
                    .relative()
                    .flex_none()
                    .items_center()
                    .w_full()
                    .child(avatar("mochi-panel", 48.))
                    .child(
                        caption(m.name.clone(), TITLE, INK)
                            .font_weight(gpui::FontWeight::SEMIBOLD)
                            .max_w(px(200.))
                            .truncate()
                            .id("mochi-name")
                            .role(gpui::Role::Heading)
                            .aria_level(2)
                            .aria_label(m.name.clone()),
                    )
                    .child(caption(m.status.clone(), SMALL, DIM).text_center())
                    .child(div().absolute().right_0().top_0().child(
                        tool("mochi-resize", IconName::Minimize, "Thu nhỏ trò chuyện").on_click(
                            cx.listener(|s, _, _, cx| {
                                s.mochi.mini = !s.mochi.mini;
                                s.mochi_scroll.scroll_to_bottom();
                                cx.notify();
                            }),
                        ),
                    )),
            )
            .child(div().h(px(1.)).flex_none().bg(rgb(LINE)))
            .when(lines == 0, |d| {
                d.child(caption("Nội dung trò chuyện sẽ hiện ở đây.", LABEL, DIM).text_center())
            })
            .child(history)
            .when(m.choices.is_empty() && m.prepared.is_none(), |d| {
                d.child(
                    row()
                        .gap(px(S))
                        .flex_none()
                        .when_some(m.attached.as_ref(), |r, p| {
                            r.child(
                                img(p.preview.clone())
                                    .size(px(54.))
                                    .object_fit(gpui::ObjectFit::Contain),
                            )
                            .child(
                                Button::new("mochi-view-photo")
                                    .label("Cho Mochi xem")
                                    .tooltip(
                                        "Chia sẻ bản xem trước với Gemini Live trong cuộc gọi này",
                                    )
                                    .on_click(cx.listener(|s, _, w, cx| {
                                        s.mochi_action(Action::ViewPhoto, w, cx)
                                    })),
                            )
                        })
                        .child(
                            if m.attached.is_some() {
                                tool("mochi-photo", IconName::X, "Bỏ ảnh")
                            } else {
                                tool("mochi-photo", IconName::ImagePlus, "Đính kèm ảnh")
                            }
                            .on_click(cx.listener(|s, _, w, cx| {
                                if s.mochi.attached.take().is_none() {
                                    s.pick_mochi_photo(w, cx)
                                } else {
                                    s.mochi.status = "Đã bỏ ảnh đính kèm.".into();
                                    cx.notify()
                                }
                            })),
                        ),
                )
            })
    }
}
