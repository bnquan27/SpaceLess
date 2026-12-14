use chrono::{DateTime, FixedOffset, Local, NaiveDate, Timelike, Utc};

use crate::design::{Looks, looks};

pub const ZONES: [(&str, Option<i32>); 6] = [
    ("Theo máy tính này", None),
    ("Việt Nam (UTC+07:00)", Some(420)),
    ("UTC (UTC+00:00)", Some(0)),
    ("Tokyo (UTC+09:00)", Some(540)),
    ("Singapore (UTC+08:00)", Some(480)),
    ("Ấn Độ (UTC+05:30)", Some(330)),
];

fn placed(time: DateTime<Utc>, looks: Looks) -> DateTime<FixedOffset> {
    let zone = ZONES.get(looks.zone).and_then(|zone| zone.1);
    match zone.and_then(|minutes| FixedOffset::east_opt(minutes * 60)) {
        Some(zone) => time.with_timezone(&zone),
        None => time.with_timezone(&Local).fixed_offset(),
    }
}

fn clock(time: DateTime<Utc>, looks: Looks) -> String {
    let time = placed(time, looks);
    let (late, hour) = time.hour12();
    match looks.halves {
        true => format!(
            "{hour}{} {}",
            time.format(":%M"),
            if late { "CH" } else { "SA" }
        ),
        false => time.format("%H:%M").to_string(),
    }
}

pub fn preview(time: DateTime<Utc>, looks: Looks) -> String {
    let local = placed(time, looks);
    let hour = clock(time, looks);
    if looks.english_preview {
        let hour = if looks.halves {
            local.format("%-I:%M %p").to_string()
        } else {
            hour
        };
        format!("{} at {hour}", local.format("%B %-d, %Y"))
    } else {
        format!("{hour}, ngày {}", local.format("%-d tháng %-m năm %Y"))
    }
}

#[test]
fn preview_uses_local_day_and_hour_cycle() {
    let time = "2026-12-13T18:35:00Z".parse().unwrap();
    let mut prefs = Looks {
        zone: 5,
        ..Default::default()
    };
    assert_eq!(preview(time, prefs), "00:05, ngày 14 tháng 12 năm 2026");
    prefs.english_preview = true;
    assert_eq!(preview(time, prefs), "December 14, 2026 at 00:05");
    prefs.halves = true;
    assert_eq!(preview(time, prefs), "December 14, 2026 at 12:05 AM");
    prefs.zone = 2;
    assert_eq!(preview(time, prefs), "December 13, 2026 at 6:35 PM");
}

pub fn hour(time: DateTime<Utc>) -> String {
    clock(time, looks())
}

pub fn day(time: DateTime<Utc>) -> NaiveDate {
    placed(time, looks()).date_naive()
}

pub fn today() -> NaiveDate {
    day(Utc::now())
}

pub fn date(day: NaiveDate) -> String {
    let format = match looks().month_first {
        true => "%m/%d/%Y",
        false => "%d/%m/%Y",
    };
    day.format(format).to_string()
}

pub fn short(day: NaiveDate) -> String {
    let format = match looks().month_first {
        true => "%m/%d",
        false => "%d/%m",
    };
    day.format(format).to_string()
}

#[test]
fn hours_follow_the_chosen_zone_and_format() {
    let time = "2026-12-13T16:05:00Z".parse().unwrap();
    let show = |zone, halves| {
        let looks = Looks {
            zone,
            halves,
            ..Default::default()
        };
        (
            clock(time, looks),
            placed(time, looks).date_naive().to_string(),
        )
    };
    assert_eq!(show(1, false), ("23:05".into(), "2026-12-13".into()));
    assert_eq!(show(4, false), ("00:05".into(), "2026-12-14".into()));
    assert_eq!(show(5, false), ("21:35".into(), "2026-12-13".into()));
    assert_eq!(show(2, false), ("16:05".into(), "2026-12-13".into()));
    assert_eq!(show(2, true), ("4:05 CH".into(), "2026-12-13".into()));
    assert_eq!(show(3, true), ("1:05 SA".into(), "2026-12-14".into()));
}
