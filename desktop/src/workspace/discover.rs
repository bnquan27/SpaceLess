use super::*;
use axum::http::Method;
use gpui_component::input::Input;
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
                ["background_url", "icon_url"]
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
                    if popular {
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
                Button::new(("interest", i))
                    .w_full()
                    .h(px(38.))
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
                        Button::new("suggest-me")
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
                Button::new("skip-interests")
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
                Button::new("save-interests")
                    .primary()
                    .h(px(TARGET))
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
            s.discovery.tags = path.starts_with("channels/").then(|| {
                cx.new(|cx| {
                    InputState::new(w, cx)
                        .placeholder("Ví dụ: rust, thiết kế")
                        .default_value(strings(&data["tags"]).join(", "))
                })
            });
            s.discovery.data = data;
            if let Some(data) = s.data.clone() {
                s.load_images(&data, cx);
            }
        });
    }
    fn discovery_save(
        &mut self,
        path: String,
        body: Value,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let next = path.clone();
        self.call(Method::PUT, path, Some(body), w, cx, move |s, _, w, cx| {
            if s.place == Place::Discover {
                s.discover(next, 0, w, cx);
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
        let mut chips = row();
        for (i, label) in strings(&v["catalog"]).into_iter().enumerate() {
            let on = selected.contains(&label);
            let button = Button::new(("topic", i))
                .label(label.clone())
                .when(on, |b| b.primary());
            chips = chips.child(button.on_click(cx.listener(move |s, _, _, cx| {
                let mut values = strings(&s.discovery.data["topics"]);
                if on {
                    values.retain(|t| t != &label);
                } else if values.len() < 3 {
                    values.push(label.clone());
                }
                s.discovery.data["topics"] = json!(values);
                cx.notify();
            })));
        }
        let mut form = column()
            .child(
                div()
                    .text_size(px(TITLE))
                    .child(format!("Công bố {}", v["name"].as_str().unwrap_or(""))),
            )
            .child(small(
                "Chọn 1–3 chủ đề và tối đa 5 thẻ, ngăn cách bằng dấu phẩy.".into(),
            ))
            .child(chips);
        let enabled = v["enabled"] == true;
        for reason in strings(&v["reasons"]) {
            form = form.child(small(reason));
        }
        if let Some(tags) = &d.tags {
            form = form.child(Input::new(tags));
        }
        return form.child(row().child(Button::new("publish-save").primary().label(if enabled{"Lưu chủ đề và thẻ"}else{"Bật Khám phá"}).on_click(cx.listener(|s,_,w,cx|{
 let tags=s.discovery.tags.as_ref().unwrap().read(cx).value().split(',').map(str::trim).filter(|t|!t.is_empty()).map(str::to_owned).collect::<Vec<_>>();
 s.discovery_save(s.discovery.path.clone(),json!({"topics":s.discovery.data["topics"],"tags":tags,"enabled":true}),w,cx);
 }))).when(enabled,|r|r.child(Button::new("unpublish").label("Tắt Khám phá").on_click(cx.listener(|s,_,w,cx|{
 s.discovery_save(s.discovery.path.clone(),json!({"topics":s.discovery.data["topics"],"enabled":false}),w,cx);
 })))));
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
                            .child(div().size(px(7.)).rounded_full().bg(rgb(DIM)))
                            .child(small(format!(
                                "{members} thành viên · {active} hoạt động trong 7 ngày"
                            ))),
                    ),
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
        for (name, path) in [
            ("Kênh", "discovery/feed"),
            ("Gợi ý kết bạn", "discovery/people"),
        ] {
            tabs = tabs.child(
                Button::new(name)
                    .label(name)
                    .when(path == d.path, |b| b.primary())
                    .on_click(cx.listener(move |s, _, w, cx| s.discover(path.into(), 0, w, cx))),
            );
        }
        tabs = tabs.child(
            Button::new("interests")
                .label("Sở thích và quyền riêng tư")
                .on_click(cx.listener(|s, _, w, cx| s.interests(false, w, cx))),
        );
        let mut body = column()
            .p(px(PAD))
            .child(div().text_size(px(DISPLAY)).child("Khám phá"))
            .child(tabs);
        if d.path == "discovery/popular" {
            body = body
                .child(heading("Kênh phổ biến theo sở thích", TITLE, 2))
                .child(small(format!(
                    "{} · Nhiều thành viên nhất trước",
                    strings(&v["topics"]).join(" · ")
                )));
        }
        if let Some(path) = d.undo.clone() {
            body = body.child(row().child(small("Đã ẩn gợi ý".into())).child(
                Button::new("undo").label("Hoàn tác").on_click(
                    cx.listener(move |s, _, w, cx| s.toggle_hidden(path.clone(), false, w, cx)),
                ),
            ));
        }
        if let Some(problem) = self.problem.clone() {
            body = body.child(problem);
        }
        if v.is_null() {
            body = body.child(if self.working {
                "Đang tải…"
            } else {
                "Chọn một mục để tải lại."
            });
        } else if d.path.starts_with("channels/") {
            body = body.child(self.discovery_form(cx));
        } else if let Some(items) = v["items"].as_array() {
            let people = d.path.ends_with("people");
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
                column()
            } else {
                div().grid().grid_cols(columns).gap(px(L)).w_full()
            };
            for (i, item) in items.iter().enumerate() {
                let id = item["id"].as_str().unwrap_or_default().to_owned();
                let hide = format!(
                    "discovery/hidden/{}/{id}",
                    if people { "people" } else { "channels" }
                );
                let mut card = if people {
                    column().p(px(L)).rounded_lg().bg(rgb(PANEL)).child(
                        div()
                            .text_size(px(TITLE))
                            .child(item["name"].as_str().unwrap_or_default().to_owned()),
                    )
                } else {
                    self.channel_tile(item)
                };
                let action = if people {
                    card = card.child(small(format!("{} kênh công khai chung", item["shared"])));
                    Button::new(("friend", i))
                        .label("Kết bạn")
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
                        }))
                } else {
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
                    Button::new(("preview", i))
                        .label("Xem trước")
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.discover(format!("discovery/channels/{id}"), 0, w, cx)
                        }))
                };
                grid = grid.child(
                    card.child(
                        row().when(!people, |r| r.p(px(L))).child(action).child(
                            Button::new(("hide", i))
                                .ghost()
                                .label("Ẩn")
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    s.toggle_hidden(hide.clone(), true, w, cx)
                                })),
                        ),
                    ),
                );
            }
            body = body.child(grid);
            let mut pages = row();
            for (label, offset, show) in [
                ("Trang trước", d.offset.saturating_sub(10), d.offset > 0),
                ("Trang sau", d.offset + 10, v["more"] == true),
            ] {
                if show {
                    pages = pages.child(Button::new(label).label(label).on_click(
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
                    Button::new("join-discovery")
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
        div()
            .id("discovery-scroll")
            .size_full()
            .overflow_y_scroll()
            .child(body)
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
