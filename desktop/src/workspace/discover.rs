use super::parts::{Off, icon, tab, title_bar, tool};
use super::*;
use axum::http::Method;
use gpui_component::input::Input;
use gpui_kit_assets::IconName;
use serde_json::{Value, json};

#[derive(Default)]
pub(super) struct Discovery {
    path: String,
    data: Value,
    offset: usize,
    undo: Option<String>,
    tags: Option<Entity<InputState>>,
    seen: std::rc::Rc<std::cell::RefCell<HashSet<String>>>,
}

impl Discovery {
    pub(super) fn images(&self) -> impl Iterator<Item = String> + '_ {
        std::iter::once(&self.data)
            .chain(self.data["items"].as_array().into_iter().flatten())
            .flat_map(|item| {
                ["background_url", "icon_url", "avatar_url"]
                    .into_iter()
                    .filter_map(move |key| item[key].as_str().map(str::to_owned))
            })
    }
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

fn discovery_button(id: impl Into<gpui::ElementId>) -> Button {
    Button::new(id).large().h(px(AIR))
}

fn row() -> Div {
    div().flex().flex_wrap().items_center().gap(px(S))
}
fn column() -> Div {
    div().flex().flex_col().gap(px(M))
}
fn small(t: String) -> Div {
    div().text_color(rgb(DIM)).text_size(px(SMALL)).child(t)
}

struct Interests {
    workspace: gpui::WeakEntity<Workspace>,
    catalog: Vec<String>,
    selected: Vec<String>,
    suggest_me: bool,
    first: bool,
    saving: bool,
    error: Option<String>,
}

impl Interests {
    fn save(&mut self, skip: bool, w: &mut Window, cx: &mut Context<Self>) {
        if self.saving {
            return;
        }
        let Some(workspace) = self.workspace.upgrade() else {
            return;
        };
        let auth = workspace.read(cx).auth.clone();
        let topics = if skip { vec![] } else { self.selected.clone() };
        let popular = !topics.is_empty();
        let body = json!({"topics":topics,"suggest_me":self.suggest_me});
        self.saving = true;
        self.error = None;
        cx.notify();
        let task = net::spawn(async move {
            auth.call::<Value>(Method::PUT, "discovery/preferences", Some(body))
                .await
        });
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| {
                s.saving = false;
                if let Err(error) = result {
                    s.error = Some(error.message);
                    cx.notify();
                    return;
                }
                w.close_dialog(cx);
                workspace.update(cx, |ws, cx| {
                    if ws.personal_page.is_some() && ws.place != Place::Discover {
                        ws.notice = Some("Đã lưu sở thích và quyền riêng tư.".into());
                        cx.notify();
                    } else if popular {
                        ws.discover("discovery/popular".into(), 0, w, cx);
                    } else if ws.place == Place::Discover {
                        ws.discover("discovery/feed".into(), 0, w, cx);
                    }
                });
            })
            .ok();
        })
        .detach();
    }
}

impl Render for Interests {
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let mut chips = div()
            .grid()
            .grid_cols(if w.viewport_size().width < px(420.) {
                2
            } else {
                3
            })
            .w_full()
            .gap(px(S));
        for (i, topic) in self.catalog.iter().cloned().enumerate() {
            let on = self.selected.contains(&topic);
            chips = chips.child(
                discovery_button(("interest", i))
                    .w_full()
                    .rounded_full()
                    .label(if on {
                        format!("✓  {topic}")
                    } else {
                        topic.clone()
                    })
                    .when(on, |b| b.primary())
                    .on_click(cx.listener(move |s, _, _, cx| {
                        if s.saving {
                            return;
                        }
                        if s.selected.contains(&topic) {
                            s.selected.retain(|t| t != &topic);
                        } else {
                            s.selected.push(topic.clone());
                        }
                        cx.notify();
                    })),
            );
        }
        let prompt = if self.first {
            "Hãy chọn sở thích của bạn để kết nối với nhiều người hơn"
        } else {
            "Chọn chủ đề bạn quan tâm"
        };
        let privacy = if self.suggest_me {
            "Đang bật"
        } else {
            "Đang tắt"
        };
        let mut content = column()
            .gap(px(XL))
            .child(
                div()
                    .id("interests-heading")
                    .role(gpui::Role::Heading)
                    .aria_level(2)
                    .aria_label(prompt)
                    .text_size(px(TITLE))
                    .line_height(px(26.))
                    .child(prompt),
            )
            .child(chips)
            .child(
                row()
                    .pt(px(L))
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .child(
                        div()
                            .flex_1()
                            .min_w(px(180.))
                            .text_size(px(LABEL))
                            .child("Gợi ý tôi cho người có chung kênh công khai"),
                    )
                    .child(
                        discovery_button("suggest-me")
                            .label(privacy)
                            .when(self.suggest_me, |b| b.primary())
                            .on_click(cx.listener(|s, _, _, cx| {
                                if !s.saving {
                                    s.suggest_me = !s.suggest_me;
                                    cx.notify();
                                }
                            })),
                    ),
            );
        if let Some(error) = &self.error {
            content = content.child(error.clone());
        }
        let footer = row()
            .justify_between()
            .child(
                discovery_button("skip-interests")
                    .ghost()
                    .label(if self.first { "Bỏ qua" } else { "Hủy" })
                    .on_click(cx.listener(|s, _, w, cx| {
                        if s.first {
                            s.save(true, w, cx);
                        } else if !s.saving {
                            w.close_dialog(cx);
                        }
                    })),
            )
            .child(
                discovery_button("save-interests")
                    .primary()
                    .loading(self.saving)
                    .label(if self.first {
                        "Khám phá kênh"
                    } else {
                        "Lưu thay đổi"
                    })
                    .on_click(cx.listener(|s, _, w, cx| s.save(false, w, cx))),
            );
        let height: f32 = w.viewport_size().height.into();
        column()
            .gap(px(XL))
            .child(
                div()
                    .id("topics-scroll")
                    .max_h(px((height - 240.).max(134.)))
                    .overflow_y_scroll()
                    .child(content),
            )
            .child(footer)
    }
}

impl Workspace {
    pub(super) fn interests(&mut self, first: bool, w: &mut Window, cx: &mut Context<Self>) {
        let auth = self.auth.clone();
        let task = net::spawn(async move {
            auth.call::<Value>(Method::GET, "discovery/preferences", None)
                .await
        });
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| {
                let data = match result {
                    Ok(data) => data,
                    Err(e) => {
                        if !first {
                            s.report(&e, cx);
                            s.problem = Some(e.message);
                            cx.notify();
                        }
                        return;
                    }
                };
                if (first && !data["topics"].is_null()) || w.has_active_dialog(cx) {
                    return;
                }
                let workspace = cx.weak_entity();
                let picker = cx.new(|_| Interests {
                    workspace,
                    catalog: strings(&data["catalog"]),
                    selected: strings(&data["topics"]),
                    suggest_me: data["suggest_me"] != false,
                    first,
                    saving: false,
                    error: None,
                });
                let title = if first {
                    "Để bắt đầu..."
                } else {
                    "Sở thích và quyền riêng tư"
                };
                s.dialog_call = false;
                w.open_dialog(cx, move |dialog, w, _| {
                    let width: f32 = w.viewport_size().width.into();
                    let picker = picker.clone();
                    let guard = picker.clone();
                    dialog
                        .title(heading(title, if first { DISPLAY } else { TITLE }, 1))
                        .w(px((width - 32.).min(580.)))
                        .p(px(PAD))
                        .close_button(false)
                        .overlay_closable(false)
                        .on_cancel(move |_, _, cx| !first && !guard.read(cx).saving)
                        .child(picker)
                });
            })
            .ok();
        })
        .detach();
    }

    pub(super) fn discover(
        &mut self,
        path: String,
        offset: usize,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.discover_at(path, offset, None, w, cx);
    }

    fn discover_at(
        &mut self,
        path: String,
        offset: usize,
        cursor: Option<String>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.working {
            return;
        }
        self.go(Place::Discover, w, cx);
        self.discovery.data = Value::Null;
        self.discovery.seen = Default::default();
        self.discovery.path = path.clone();
        self.discovery.offset = offset;
        let auth = self.auth.clone();
        let endpoint = path.clone();
        let work = async move {
            let mut url = format!("{endpoint}?offset={offset}");
            if let Some(cursor) = cursor {
                url.push_str(&format!("&cursor={cursor}"));
                match auth.call::<Value>(Method::GET, &url, None).await {
                    Ok(data) => return Ok((offset, data)),
                    Err(error) if error.status == 409 => {
                        return auth
                            .call::<Value>(Method::GET, &endpoint, None)
                            .await
                            .map(|data| (0, data));
                    }
                    Err(error) => return Err(error),
                }
            }
            auth.call::<Value>(Method::GET, &url, None)
                .await
                .map(|data| (offset, data))
        };
        self.act(false, work, w, cx, move |s, (position, data), w, cx| {
            s.discovery.offset = position;
            if s.place != Place::Discover {
                return;
            }
            s.set_discovery_data(data, w, cx);
        });
    }

    fn set_discovery_data(&mut self, data: Value, w: &mut Window, cx: &mut Context<Self>) {
        self.discovery.tags = self.discovery.path.starts_with("channels/").then(|| {
            cx.new(|cx| {
                InputState::new(w, cx)
                    .placeholder("Ví dụ: Rust, thiết kế")
                    .default_value(strings(&data["tags"]).join(", "))
            })
        });
        self.discovery.data = data;
        if let Some(data) = self.data.clone() {
            self.load_images(&data, cx);
        }
    }

    fn save_listing(&mut self, enabled: bool, w: &mut Window, cx: &mut Context<Self>) {
        let d = &self.discovery;
        let Some(input) = &d.tags else { return };
        let value = input.read(cx).value();
        let tags: Vec<_> = value
            .split(',')
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .collect();
        if tags.len() > 5
            || tags
                .iter()
                .any(|t| t.trim_start_matches('#').is_empty() || t.chars().count() > 32)
        {
            self.problem = Some("Nhập tối đa 5 thẻ, mỗi thẻ từ 1 đến 32 ký tự.".into());
            cx.notify();
            return;
        }
        let body = json!({"topics":d.data["topics"],"tags":tags,"enabled":enabled});
        let path = d.path.clone();
        let was_enabled = d.data["enabled"] == true;
        let auth = self.auth.clone();
        let work = async move { auth.call::<Value>(Method::PUT, &path, Some(body)).await };
        self.act(false, work, w, cx, move |s, data, w, cx| {
            if s.place == Place::Discover {
                s.set_discovery_data(data, w, cx);
                s.notice = Some(
                    match (was_enabled, enabled) {
                        (false, true) => "Đã công bố kênh trong Khám phá.",
                        (true, true) => "Đã lưu thay đổi.",
                        (true, false) => "Đã tắt Khám phá và lưu lại chủ đề, thẻ.",
                        (false, false) => "Đã lưu bản nháp.",
                    }
                    .into(),
                );
            }
        });
    }

    fn toggle_hidden(&mut self, path: String, hide: bool, w: &mut Window, cx: &mut Context<Self>) {
        self.call(
            if hide { Method::PUT } else { Method::DELETE },
            path.clone(),
            None,
            w,
            cx,
            move |s, _, w, cx| {
                s.discovery.undo = hide.then_some(path);
                if s.place == Place::Discover {
                    s.discovery_page_at(s.discovery.offset, w, cx);
                }
            },
        );
    }
    fn discovery_page_at(&mut self, offset: usize, w: &mut Window, cx: &mut Context<Self>) {
        let cursor = self.discovery.data["cursor"].as_str().map(str::to_owned);
        self.discover_at(self.discovery.path.clone(), offset, cursor, w, cx);
    }
    fn discovery_form(&self, cx: &mut Context<Self>) -> Div {
        let d = &self.discovery;
        let v = &d.data;
        let selected = strings(&v["topics"]);
        let enabled = v["enabled"] == true;
        let reasons = strings(&v["reasons"]);
        let ready = reasons.is_empty();
        let status = match (enabled, ready) {
            (true, true) => "Đang hiển thị",
            (true, false) => "Tạm ẩn",
            (false, _) => "Chưa công bố",
        };
        let mut chips = div().grid().grid_cols(3).gap(px(S)).w_full();
        for (i, topic) in strings(&v["catalog"]).into_iter().enumerate() {
            let on = selected.contains(&topic);
            chips = chips.child(
                discovery_button(("topic", i))
                    .w_full()
                    .h(px(AIR))
                    .label(if on {
                        format!("✓  {topic}")
                    } else {
                        topic.clone()
                    })
                    .when(on, |b| b.primary())
                    .off(self.working || (!on && selected.len() == 3))
                    .on_click(cx.listener(move |s, _, _, cx| {
                        let mut values = strings(&s.discovery.data["topics"]);
                        if on {
                            values.retain(|t| t != &topic);
                        } else {
                            values.push(topic.clone());
                        }
                        s.discovery.data["topics"] = json!(values);
                        cx.notify();
                    })),
            );
        }
        let mut header = row()
            .gap(px(M))
            .pb(px(L))
            .border_b_1()
            .border_color(rgb(LINE));
        if let Ok(id) = serde_json::from_value::<Id>(v["channel_id"].clone())
            && let Some(channel) = self.data.as_ref().and_then(|data| data.channel(id))
        {
            header = header
                .child(self.mark(channel, TARGET))
                .child(
                    col()
                        .flex_1()
                        .min_w_0()
                        .child(strong(channel.channel_name.clone(), TITLE).truncate())
                        .child(caption(status, LABEL, DIM)),
                )
                .child(
                    discovery_button("channel-settings")
                        .label("Cài đặt kênh")
                        .on_click(
                            cx.listener(move |s, _, w, cx| s.manage(id, Section::General, w, cx)),
                        ),
                );
        }
        let mut form = col()
            .w_full()
            .max_w(px(REGISTER))
            .gap(px(XL))
            .child(header)
            .when(!ready, |d| {
                d.child(
                    col()
                        .gap(px(XS))
                        .p(px(L))
                        .rounded(px(BOX))
                        .bg(rgb(PANEL))
                        .child(strong("Điều kiện còn thiếu", LABEL))
                        .children(
                            reasons
                                .into_iter()
                                .map(|reason| caption(format!("•  {reason}"), LABEL, DIM)),
                        ),
                )
            })
            .child(
                column()
                    .child(
                        row()
                            .child(heading("Chủ đề", TITLE, 2).flex_1())
                            .child(caption(format!("{}/3 đã chọn", selected.len()), LABEL, DIM)),
                    )
                    .child(caption(
                        "Chọn từ 1 đến 3 chủ đề phù hợp với kênh.",
                        LABEL,
                        DIM,
                    ))
                    .child(chips),
            );
        if let Some(tags) = &d.tags {
            form = form.child(
                col()
                    .gap(px(S))
                    .child(heading("Thẻ chủ đề", TITLE, 2))
                    .child(caption(
                        "Tối đa 5 thẻ, cách nhau bằng dấu phẩy.",
                        LABEL,
                        DIM,
                    ))
                    .child(Input::new(tags).large().disabled(self.working)),
            );
        }
        if let Some(problem) = &self.problem {
            form = form.child(LiveRegion::new("publish-error", problem.clone()).assertive());
        }
        form.child(
            row()
                .pt(px(L))
                .border_t_1()
                .border_color(rgb(LINE))
                .child(
                    discovery_button("publish-save")
                        .primary()
                        .label(if enabled {
                            "Lưu thay đổi"
                        } else {
                            "Bật Khám phá"
                        })
                        .off(self.working || selected.is_empty() || !ready)
                        .on_click(cx.listener(|s, _, w, cx| s.save_listing(true, w, cx))),
                )
                .child(
                    discovery_button("publish-off")
                        .label(if enabled {
                            "Tắt Khám phá"
                        } else {
                            "Lưu bản nháp"
                        })
                        .off(self.working)
                        .on_click(cx.listener(|s, _, w, cx| s.save_listing(false, w, cx))),
                ),
        )
    }

    fn channel_tile(&self, item: &Value) -> Div {
        let name = item["name"].as_str().unwrap_or_default();
        let initials = name
            .split_whitespace()
            .filter_map(|word| word.chars().next())
            .take(2)
            .collect::<String>()
            .to_uppercase();
        let palette = [
            (0x223C52, 0x365C70, 0x629497),
            (0x4C345B, 0x70577C, 0xAB87A2),
            (0x214D4A, 0x327367, 0x77B198),
            (0x344071, 0x5365A0, 0x939ED9),
            (0x783E34, 0xA85E43, 0xE4A269),
        ];
        let seed = name.bytes().map(usize::from).sum::<usize>();
        let (base, side, accent) = palette[seed % palette.len()];
        let image = |key: &str| {
            item[key]
                .as_str()
                .and_then(|url| self.images.get(url))
                .and_then(Picture::image)
                .map(|img| {
                    gpui::img(img)
                        .size_full()
                        .object_fit(gpui::ObjectFit::Cover)
                })
        };
        let mut cover = div()
            .relative()
            .overflow_hidden()
            .rounded_t(px(13.))
            .h(px(134.))
            .w_full()
            .flex_shrink_0()
            .bg(rgb(base));
        if let Some(photo) = image("background_url") {
            cover = cover.child(photo.absolute().inset_0().rounded_t(px(13.)));
        } else {
            cover = cover
                .child(
                    div()
                        .absolute()
                        .size(px(224.))
                        .rounded_full()
                        .right(px(-30.))
                        .top(px(-95.))
                        .bg(rgb(side)),
                )
                .child(
                    div()
                        .absolute()
                        .size(px(146.))
                        .rounded_full()
                        .right(px(44.))
                        .top(px(46.))
                        .bg(rgb(accent)),
                )
                .child(
                    div()
                        .absolute()
                        .size(px(190.))
                        .rounded_full()
                        .right(px(94.))
                        .top(px(72.))
                        .bg(rgb(base)),
                );
        }
        let mut avatar = div()
            .size(px(56.))
            .flex()
            .items_center()
            .justify_center()
            .overflow_hidden()
            .rounded(px(14.))
            .bg(rgb(base))
            .text_color(rgb(PAPER))
            .text_size(px(20.))
            .font_weight(gpui::FontWeight::SEMIBOLD);
        avatar = if let Some(icon) = image("icon_url") {
            avatar.child(icon.rounded(px(14.)))
        } else {
            avatar.child(initials)
        };
        let labels = strings(&item["topics"]).join(" · ");
        let reason = item["reason"].as_str().unwrap_or_default();
        let members = item["members"].as_u64().unwrap_or_default();
        let active = item["active"].as_u64().unwrap_or_default();
        column()
            .min_w_0()
            .gap(px(0.))
            .rounded(px(14.))
            .overflow_hidden()
            .bg(rgb(PAPER))
            .border_1()
            .border_color(rgb(LINE))
            .child(cover)
            .child(
                div()
                    .ml(px(M))
                    .mt(px(-36.))
                    .p(px(4.))
                    .w(px(64.))
                    .rounded(px(18.))
                    .bg(rgb(PAPER))
                    .child(avatar),
            )
            .child(
                column()
                    .px(px(L))
                    .pt(px(XS))
                    .gap(px(S))
                    .child(strong(name.to_owned(), TITLE).truncate())
                    .child(small(format!("{reason} · {labels}")).truncate())
                    .child(
                        div()
                            .text_size(px(LABEL))
                            .line_height(px(20.))
                            .h(px(60.))
                            .overflow_hidden()
                            .line_clamp(3)
                            .child(item["description"].as_str().unwrap_or("").to_owned()),
                    )
                    .child(
                        row()
                            .gap(px(XS))
                            .child(icon(IconName::Users).size(px(LABEL)))
                            .child(small(format!(
                                "{members} thành viên · {active} hoạt động trong 7 ngày"
                            ))),
                    ),
            )
    }

    fn suggestion(&self, person: Person, cx: &mut Context<Self>) -> impl IntoElement {
        let id = person.user_id;
        let name = person.full_name.clone();
        let who = self
            .who(&person)
            .on_click(cx.listener(move |s, _, w, cx| s.profile(person.clone(), w, cx)));
        people::line(("suggestion", id.0), format!("Gợi ý kết bạn với {name}"))
            .flex_wrap()
            .gap(px(S))
            .py(px(S))
            .child(who)
            .child(
                tool(
                    ("friend", id.0),
                    IconName::UserPlus,
                    format!("Kết bạn với {name}"),
                )
                .primary()
                .off(self.working)
                .on_click(cx.listener(move |s, _, w, cx| {
                    s.call(
                        Method::POST,
                        "friends/requests".into(),
                        Some(json!({"target_user_id":id,"from_discovery":true})),
                        w,
                        cx,
                        |s, _, w, cx| {
                            s.notice = Some("Đã gửi lời mời kết bạn".into());
                            if s.place == Place::Discover {
                                s.discover("discovery/people".into(), 0, w, cx);
                            }
                        },
                    );
                })),
            )
            .child(
                tool(
                    ("remove-suggestion", id.0),
                    IconName::X,
                    format!("Ẩn gợi ý kết bạn với {name}"),
                )
                .off(self.working)
                .on_click(cx.listener(move |s, _, w, cx| {
                    s.toggle_hidden(format!("discovery/hidden/people/{id}"), true, w, cx)
                })),
            )
    }

    pub(super) fn discovery_page(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let d = &self.discovery;
        let v = &d.data;
        let mut tabs = row();
        let people = d.path == "discovery/people";
        for (name, path, selected) in [
            ("Kênh", "discovery/feed", !people),
            ("Gợi ý kết bạn", "discovery/people", people),
        ] {
            tabs = tabs.child(
                tab(name, name, selected)
                    .on_click(cx.listener(move |s, _, w, cx| s.discover(path.into(), 0, w, cx))),
            );
        }
        let settings = d.path.starts_with("channels/");
        let header = title_bar(PAD)
            .child(
                heading(
                    if settings {
                        "Cài đặt Khám phá"
                    } else {
                        "Khám phá"
                    },
                    TITLE,
                    1,
                )
                .flex_1(),
            )
            .when(!settings, |d| {
                d.child(
                    tool(
                        "interests",
                        IconName::SlidersHorizontal,
                        "Sở thích và quyền riêng tư",
                    )
                    .on_click(cx.listener(|s, _, w, cx| s.interests(false, w, cx))),
                )
            });
        let mut body = column().p(px(PAD)).when(!settings, |d| d.child(tabs));
        if d.path == "discovery/popular" {
            body = body
                .child(heading("Kênh phổ biến theo sở thích", TITLE, 2))
                .child(small(format!(
                    "{} · Nhiều thành viên nhất trước",
                    strings(&v["topics"]).join(" · ")
                )));
        }
        if let Some(path) = d.undo.clone().filter(|_| !settings) {
            body = body.child(row().child(small("Đã ẩn gợi ý".into())).child(
                discovery_button("undo").label("Hoàn tác").on_click(
                    cx.listener(move |s, _, w, cx| s.toggle_hidden(path.clone(), false, w, cx)),
                ),
            ));
        }
        if let Some(problem) = self.problem.clone().filter(|_| !settings || v.is_null()) {
            body = body.child(problem);
        }
        if v.is_null() {
            body = body.child(if self.working {
                "Đang tải…"
            } else {
                "Chọn một mục để tải lại."
            });
        } else if settings {
            body = body.child(self.discovery_form(cx));
        } else if let Some(items) = v["items"].as_array() {
            if items.is_empty() {
                body = body.child(small(
                    if people {
                        "Chưa có gợi ý. Hãy tham gia kênh công khai để gặp thêm bạn."
                    } else {
                        "Chưa có kênh phù hợp. Hãy thử lại sau."
                    }
                    .into(),
                ));
            }
            let width: f32 = window.viewport_size().width.into();
            let columns = (((width - RAIL - 2. * PAD + L) / (292. + L)).floor() as u16).clamp(1, 4);
            let mut grid = if people {
                col().w_full().max_w(px(THREAD))
            } else {
                div().grid().grid_cols(columns).gap(px(L)).w_full()
            };
            for (i, item) in items.iter().enumerate() {
                if people {
                    if let Ok(user_id) = serde_json::from_value::<Id>(item["id"].clone()) {
                        let person = Person {
                            user_id,
                            username: item["username"].as_str().unwrap_or_default().into(),
                            full_name: item["name"].as_str().unwrap_or_default().into(),
                            avatar_url: item["avatar_url"].as_str().map(str::to_owned),
                            original: None,
                        };
                        grid = grid.child(self.suggestion(person, cx));
                    }
                    continue;
                }
                let id = item["id"].as_str().unwrap_or_default().to_owned();
                let name = item["name"].as_str().unwrap_or_default();
                let hide = format!("discovery/hidden/channels/{id}");
                let mut card = self.channel_tile(item);
                let action = {
                    let seen = d.seen.clone();
                    let channel = id.clone();
                    let auth = self.auth.clone();
                    let generation = item["generation"].clone();
                    card = card.relative().child(gpui::canvas(move |bounds, w, _| {
                        if w.is_window_active() && bounds.intersects(&w.content_mask().bounds)
                            && seen.borrow_mut().insert(channel.clone()) {
                            let body = json!({"shown":[{"channel_id":channel,"generation":generation}]});
                            drop(net::spawn(async move {
                                let _ = auth.call::<Value>(Method::POST,"discovery/events",Some(body)).await;
                            }));
                        }
                    }, |_,_,_,_|{}).absolute().inset_0().size_full());
                    tool(
                        ("preview", i),
                        IconName::Eye,
                        format!("Xem trước kênh {name}"),
                    )
                    .on_click(cx.listener(move |s, _, w, cx| {
                        s.discover(format!("discovery/channels/{id}"), 0, w, cx)
                    }))
                };
                grid = grid.child(card.child(div().flex_1()).child(
                    row().justify_end().p(px(S)).child(action).child(
                        tool(("hide", i), IconName::X, format!("Ẩn gợi ý kênh {name}")).on_click(
                            cx.listener(move |s, _, w, cx| {
                                s.toggle_hidden(hide.clone(), true, w, cx)
                            }),
                        ),
                    ),
                ));
            }
            body = body.child(grid.id("discovery-results").role(gpui::Role::List));
            let mut pages = row();
            for (label, image, offset, show) in [
                (
                    "Trang trước",
                    IconName::ChevronLeft,
                    d.offset.saturating_sub(10),
                    d.offset > 0,
                ),
                (
                    "Trang sau",
                    IconName::ChevronRight,
                    d.offset + 10,
                    v["more"] == true,
                ),
            ] {
                if show {
                    pages = pages.child(tool(label, image, label).on_click(
                        cx.listener(move |s, _, w, cx| s.discovery_page_at(offset, w, cx)),
                    ));
                }
            }
            body = body.child(pages);
        } else {
            let path = format!("{}/join", d.path);
            let generation = v["generation"].clone();
            for key in ["background_url", "icon_url"] {
                if let Some(image) = v[key]
                    .as_str()
                    .and_then(|url| self.images.get(url))
                    .and_then(Picture::image)
                {
                    body = body.child(
                        gpui::img(image)
                            .rounded_lg()
                            .object_fit(gpui::ObjectFit::Cover)
                            .when(key == "background_url", |img| img.w_full().h(px(150.)))
                            .when(key == "icon_url", |img| img.size(px(64.))),
                    );
                }
            }
            body = body
                .child(
                    div()
                        .text_size(px(TITLE))
                        .child(v["channel_name"].as_str().unwrap_or("").to_owned()),
                )
                .child(summary(v))
                .child(small(
                    strings(&v["topics"])
                        .into_iter()
                        .chain(strings(&v["tags"]))
                        .collect::<Vec<_>>()
                        .join(" · "),
                ));
            if let Some(n) = v["online"].as_u64() {
                body = body.child(small(format!("{n} đang trực tuyến")));
            }
            body = body.child(
                row().child(
                    discovery_button("join-discovery")
                        .primary()
                        .label("Tham gia kênh")
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.call(
                                Method::POST,
                                path.clone(),
                                Some(json!({"generation":generation})),
                                w,
                                cx,
                                |s, res, w, cx| {
                                    if let Ok(id) =
                                        serde_json::from_value::<Id>(res["channel_id"].clone())
                                    {
                                        s.go(Place::Channel(id), w, cx);
                                    }
                                },
                            );
                        })),
                ),
            );
        }
        col().size_full().child(header).child(
            div()
                .id("discovery-scroll")
                .flex_1()
                .min_h_0()
                .overflow_y_scroll()
                .child(body),
        )
    }
}
fn summary(v: &Value) -> Div {
    column()
        .child(v["description"].as_str().unwrap_or_default().to_owned())
        .child(small(format!(
            "{} thành viên · {} người hoạt động trong 7 ngày",
            v["members"], v["active"]
        )))
}
