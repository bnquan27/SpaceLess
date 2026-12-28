use super::{About, search_control};
use crate::{
    clock,
    design::*,
    workspace::parts::{clipped, icon, tool},
};
use chrono::{Datelike, Days, Months, NaiveDate};
use gpui::{Anchor, Context, Div, FontWeight, prelude::*, px};
use gpui_component::{
    Disableable,
    button::Button,
    popover::{Popover, PopoverState},
};
use gpui_kit_assets::IconName;

#[derive(Clone, Copy, PartialEq)]
enum When {
    Before,
    After,
    Between,
}

impl When {
    fn label(self) -> &'static str {
        match self {
            Self::Before => "Trước",
            Self::After => "Sau",
            Self::Between => "Trong khoảng",
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(super) struct DateRule {
    when: When,
    start: NaiveDate,
    end: NaiveDate,
}

impl DateRule {
    pub(super) fn on(day: NaiveDate) -> Self {
        Self {
            when: When::Between,
            start: day,
            end: day,
        }
    }
    pub(super) fn includes(&self, day: NaiveDate) -> bool {
        match self.when {
            When::Before => day < self.start,
            When::After => day > self.start,
            When::Between => (self.start..=self.end).contains(&day),
        }
    }
    pub(super) fn summary(&self) -> String {
        let date = clock::date(self.start);
        match self.when {
            When::Between if self.start == self.end => date,
            When::Between => format!("{date} – {}", clock::date(self.end)),
            when => format!("{} {date}", when.label()),
        }
    }
    fn select(&mut self, end: bool, day: NaiveDate) {
        if end {
            self.end = day;
            self.start = self.start.min(day);
        } else {
            self.start = day;
            if self.when == When::Between {
                self.end = self.end.max(day)
            }
        }
    }
}

impl About {
    pub(super) fn date_controls(
        &self,
        rules: &[DateRule],
        width: gpui::Pixels,
        cx: &Context<Self>,
    ) -> Div {
        let date_width = width - px(2. * M + M + 2. + 132. + 2. * S + TARGET);
        let rows = rules.iter().enumerate().map(|(i, rule)| {
            let when = rule.when;
            let view = cx.weak_entity();
            let menu = Popover::new(("date-mode", i))
                .trigger(
                    Button::new(("mode", i))
                        .map(|b| search_control(b, cx))
                        .w(px(132.))
                        .h(px(AIR))
                        .child(clipped(when.label(), LABEL, INK).flex_1())
                        .child(icon(IconName::ChevronDown)),
                )
                .content(move |_, _, cx| {
                    col()
                        .w(px(148.))
                        .children([When::Before, When::After, When::Between].map(|mode| {
                            let view = view.clone();
                            Button::new(mode.label())
                                .map(|b| search_control(b, cx).border_color(rgb(PAPER)))
                                .w_full()
                                .h(px(AIR))
                                .child(clipped(mode.label(), LABEL, INK).flex_1())
                                .when(when == mode, |b| b.child(icon(IconName::Check)))
                                .on_click(cx.listener(move |popup, _, w, cx| {
                                    view.update(cx, |s, cx| {
                                        let rule = &mut s.draft.as_mut().unwrap().dates[i];
                                        if rule.when != mode {
                                            rule.when = mode;
                                            rule.end = rule.start;
                                        }
                                        cx.notify()
                                    })
                                    .ok();
                                    popup.dismiss(w, cx)
                                }))
                        }))
                });
            col()
                .gap(px(XS))
                .child(
                    row()
                        .gap(px(S))
                        .child(menu)
                        .child(self.calendar(i, false, rule.start, date_width, cx))
                        .child(
                            tool(("remove-date", i), IconName::Trash, "Xóa ngày").on_click(
                                cx.listener(move |s, _, _, cx| {
                                    s.draft.as_mut().unwrap().dates.remove(i);
                                    cx.notify()
                                }),
                            ),
                        ),
                )
                .when(when == When::Between, |d| {
                    d.child(
                        row()
                            .gap(px(S))
                            .child(clipped("Đến hết", LABEL, DIM).w(px(132.)))
                            .child(self.calendar(i, true, rule.end, date_width, cx)),
                    )
                })
        });
        col()
            .gap(px(S))
            .child(clipped("Ngày", BODY, INK).font_weight(FontWeight::SEMIBOLD))
            .child(clipped("Khi tin nhắn được gửi", LABEL, DIM))
            .children(rows)
            .child(
                search_control(Button::new("add-date"), cx)
                    .w_full()
                    .h(px(AIR))
                    .child(
                        row()
                            .gap(px(S))
                            .child(icon(IconName::Plus))
                            .child("Thêm ngày"),
                    )
                    .on_click(cx.listener(|s, _, _, cx| {
                        let rules = &mut s.draft.as_mut().unwrap().dates;
                        let when = if rules.iter().any(|r| r.when == When::Before) {
                            When::After
                        } else {
                            When::Before
                        };
                        rules.push(DateRule {
                            when,
                            ..DateRule::on(clock::today())
                        });
                        cx.notify()
                    })),
            )
    }

    fn calendar(
        &self,
        i: usize,
        end: bool,
        date: NaiveDate,
        width: gpui::Pixels,
        cx: &Context<Self>,
    ) -> Popover {
        let key = 2 * i + usize::from(end);
        let view = cx.weak_entity();
        let label = format!("{} Thg {} {}", date.day(), date.month(), date.year());
        Popover::new(("calendar", key))
            .anchor(Anchor::BottomRight)
            .trigger(
                Button::new(("date", key))
                    .map(|b| search_control(b, cx))
                    .w(width)
                    .h(px(AIR))
                    .child(clipped(label, LABEL, INK).flex_1())
                    .child(icon(IconName::Calendar)),
            )
            .on_open_change(cx.listener(move |s, open, _, cx| {
                if *open {
                    s.month = date.with_day(1).unwrap();
                    cx.notify()
                }
            }))
            .content(move |_, w, cx| {
                let cell = (w.viewport_size().width * 0.035).clamp(px(36.), px(44.));
                let day_height = (w.viewport_size().height * 0.044).clamp(px(30.), px(38.));
                let view = view.upgrade().unwrap();
                let first = view.read(cx).month.with_day(1).unwrap();
                let today = clock::today();
                let month = [
                    "MỘT",
                    "HAI",
                    "BA",
                    "TƯ",
                    "NĂM",
                    "SÁU",
                    "BẢY",
                    "TÁM",
                    "CHÍN",
                    "MƯỜI",
                    "MƯỜI MỘT",
                    "MƯỜI HAI",
                ][first.month0() as usize];
                let heading = format!("THÁNG {month} {}", first.year());
                let arrow = |next: bool| {
                    let view = view.clone();
                    let target = if next {
                        first.checked_add_months(Months::new(1))
                    } else {
                        first.checked_sub_months(Months::new(1))
                    };
                    let target = target.filter(|d| *d <= today && d.year() >= 1);
                    let (name, image) = if next {
                        ("Tháng sau", IconName::ChevronRight)
                    } else {
                        ("Tháng trước", IconName::ChevronLeft)
                    };
                    tool(name, image, name)
                        .disabled(target.is_none())
                        .on_click(cx.listener(move |_, _, _, cx| {
                            if let Some(target) = target {
                                view.update(cx, |s, cx| {
                                    s.month = target;
                                    cx.notify()
                                });
                                cx.notify()
                            }
                        }))
                };
                let start = first - Days::new(first.weekday().num_days_from_monday() as u64);
                col()
                    .w(cell * 7.)
                    .gap(px(XS))
                    .child(
                        row()
                            .justify_between()
                            .child(arrow(false))
                            .child(clipped(heading, LABEL, INK).font_weight(FontWeight::SEMIBOLD))
                            .child(arrow(true)),
                    )
                    .child(
                        row().children(
                            ["TH 2", "TH 3", "TH 4", "TH 5", "TH 6", "TH 7", "CN"]
                                .map(|d| clipped(d, SMALL, DIM).w(cell).text_center()),
                        ),
                    )
                    .children((0..6).map(|week| {
                        row().children((0..7).map(|n| {
                            let day = start + Days::new(week * 7 + n);
                            let view = view.clone();
                            Button::new(("day", day.num_days_from_ce() as usize))
                                .map(|b| search_control(b, cx).border_color(rgb(PAPER)))
                                .w(cell)
                                .h(day_height)
                                .p_0()
                                .disabled(day > today)
                                .when(day > today, |b| b.opacity(0.45))
                                .accessibility_label(clock::date(day))
                                .child(clipped(
                                    day.day().to_string(),
                                    LABEL,
                                    if day.month() == first.month() && day <= today {
                                        INK
                                    } else {
                                        DIM
                                    },
                                ))
                                .when(day == date, |b| b.border_2().border_color(rgb(INK)))
                                .on_click(cx.listener(move |popup: &mut PopoverState, _, w, cx| {
                                    view.update(cx, |s, cx| {
                                        s.draft.as_mut().unwrap().dates[i].select(end, day);
                                        cx.notify()
                                    });
                                    popup.dismiss(w, cx)
                                }))
                        }))
                    }))
            })
    }
}

#[test]
fn boundaries() {
    let day = NaiveDate::from_ymd_opt(2024, 2, 29).unwrap();
    let mut rule = DateRule::on(day);
    let before = day.pred_opt().unwrap();
    let after = day.succ_opt().unwrap();
    assert!(rule.includes(day) && !rule.includes(before) && !rule.includes(after));
    rule.select(true, after);
    assert!(rule.includes(day) && rule.includes(after));
    rule.when = When::Before;
    assert!(rule.includes(before) && !rule.includes(day));
    rule.when = When::After;
    assert!(rule.includes(after) && !rule.includes(day));
}
