use super::{AMBIGUOUS, EXPENSE, MEAL, ORDER, OUT_OF_SCOPE, Scenario, Turn};

fn topic(turn: &Turn) -> Option<Scenario> {
    if turn.discard() {
        return None;
    }
    if turn.has(EXPENSE)
        || turn.has(&[
            "chia phi",
            "chia cho",
            "chia khoan",
            "chia nhau",
            "chia tien",
            "phi xe",
            "quy",
            "ung tien",
            "khoan hoan",
            "khoan ung",
            "ung mot khoan",
        ])
        || turn.has(&["chuyen khoan", "split", "hoa don", "tien", "bill"])
        || turn.money && !turn.has(&["dat", "gom don"])
    {
        return Some(Scenario::Expense);
    }
    if turn.has(&[
        "dat ban",
        "giu ban",
        "chon quan",
        "keo",
        "tiec",
        "hen",
        "diem danh",
    ]) || turn.has(&[
        "an mung",
        "lien hoan",
        "sinh nhat",
        "bua",
        "nha hang",
        "sau tran",
        "hop mat",
        "lunch",
        "brunch",
        "dinner",
    ]) || turn.has(MEAL)
    {
        return Some(Scenario::Meal);
    }
    if turn.has(ORDER)
        || turn.has(&[
            "don", "gom", "dat", "goi mon", "giao", "uong", "lay mon", "combo", "ly", "topping",
            "menu", "banh", "ship",
        ])
    {
        return Some(Scenario::Order);
    }
    if turn.has(&[
        "an",
        "quan",
        "buffet",
        "di cung",
        "ban an",
        "ban trua",
        "ban toi",
        "gap mat",
        "ru nhau",
        "chot nguoi",
    ]) {
        return Some(Scenario::Meal);
    }
    None
}

fn pending(t: &Turn) -> bool {
    t.has(AMBIGUOUS)
        || t.has(&[
            "chua chon",
            "chua thong nhat",
            "chua co so",
            "chua co si so",
            "chua dem",
            "chua nho",
            "chua ghi",
            "chua xac dinh",
        ])
        || t.has(&[
            "de hoi",
            "cho hoi",
            "hoi lai",
            "hoi them",
            "de minh xem",
            "de minh coi",
            "de tao xem",
            "de tim",
            "de minh tinh",
        ])
        || t.has(&[
            "quen ten",
            "quen dia chi",
            "quen hoi",
            "mat ten",
            "nho mang mang",
            "check lai",
            "xem lai",
            "coi lai",
            "lat bao",
            "bao sau",
            "ti bao",
            "thi bao",
            "chua dam",
            "k biet",
            "k ro",
        ])
        || t.has(&[
            "hien chua",
            "hen xui",
            "con tuy",
            "phu thuoc",
            "neu xong",
            "doi lich truc",
            "chua hua",
            "cho minh check",
        ])
}

fn expense_question(t: &Turn) -> bool {
    t.has(&[
        "ai gui tien",
        "ai tra",
        "ai chuyen",
        "cho ai",
        "ai dong",
        "ai bao",
        "ai ung",
    ]) || t.has(&[
        "chia sao",
        "chia tien sao",
        "tinh sao",
        "chia the nao",
        "chia kieu gi",
        "chia nhu nao",
    ]) || t.has(&["bn tien", "tra bn", "bao nhieu", "khoan nao", "nhom nao"])
        || t.has(&["khong phai", "ko phai"])
            && t.has(&["tra", "ung", "thanh toan"])
            && !t.has(&["ma la", "moi la"])
        || t.has(&["may", "tam", "co", "hon", "gan", "le", "dau do"])
            && t.has(&[
                "trieu may",
                "tram may",
                "muoi may",
                "le may",
                "gi do",
                "de tim",
                "chua co so",
                "chua co phi",
                "chua tinh",
                "thieu phi",
                "don vi",
            ])
}

fn asks_which(t: &Turn, nouns: &[&str]) -> bool {
    t.words
        .windows(2)
        .any(|p| p[1] == "nao" && nouns.contains(&p[0].as_str()))
}

fn meal_question(t: &Turn) -> bool {
    t.has(&[
        "ai xin rut",
        "cau kia",
        "hom nao",
        "bua nao",
        "luc nao",
        "ngay nao",
        "may h",
        "khi nao",
        "thu may",
    ]) || asks_which(
        t,
        &["cho", "nhanh", "tang", "duong", "cong", "truong", "ngo"],
    ) || t.has(&["co so nao", "dia chi nao"])
        || t.has(&[
            "huy hay",
            "khong dam nhan",
            "chac co",
            "chac di",
            "xem co",
            "kip khong",
            "moi quyet",
            "moi biet",
            "dung tinh chac",
            "neu kip",
            "neu ranh",
        ])
        || t.has(&[
            "doi tanh",
            "tinh gio",
            "tam chieu",
            "tam toi",
            "tam sang",
            "tam xe",
            "giua sang",
            "xe xe",
            "toi toi",
            "cuoi buoi",
            "luc tan ca",
            "thi xong",
            "khoang nao",
            "co luc",
            "cho lich",
        ])
        || t.has(&[
            "ben kia",
            "ben do",
            "cho cu",
            "cho trong",
            "cho hom",
            "cho co",
            "cung ten",
            "gan nha",
            "cho lan truoc",
            "xin pin",
            "mot chut",
            "buoi khac",
            "ngay khac",
        ])
}

fn order_question(t: &Turn) -> bool {
    asks_which(
        t,
        &[
            "vi", "loai", "ly", "to", "suat", "phan", "don", "hop", "chi", "anh", "ban",
        ],
    ) || t.has(&["may cai", "may ly", "may phan", "may suat", "may mon"])
        || t.has(&[
            "vai",
            "it phan",
            "may chai",
            "may goi",
            "nhieu nhieu",
            "nhieu xi",
            "du phan",
            "bang so",
            "chua diem danh",
            "moi phan may",
        ])
        || t.has(&[
            "giong hom",
            "nhu hom",
            "nhu cu",
            "lan truoc",
            "hom truoc",
            "giong hinh",
            "giong lan",
            "giong cai",
            "cua ban ay",
            "cua chi ay",
            "cua anh ay",
            "nguoi kia",
            "cai kia",
            "don kia",
            "cai thu",
            "loai khac",
            "mon khac",
            "chon gi",
            "nhieu loai",
        ])
}

fn unspecified_item(t: &Turn, history: &[Turn]) -> bool {
    if !(t.has(&["cho", "lay", "dat", "mua", "goi"])
        && t.has(&[
            "ly", "nuoc", "mon", "hop", "goi", "phan", "to lon", "suat", "coc",
        ]))
    {
        return false;
    }
    if t.has(&["them", "nua", "bo", "huy", "doi", "ly nay", "ly do"]) {
        return false;
    }
    let Some(i) = t.words.iter().rposition(|w| {
        matches!(
            w.as_str(),
            "ly" | "nuoc" | "mon" | "hop" | "goi" | "phan" | "lon" | "suat" | "coc"
        )
    }) else {
        return false;
    };
    if !t.words[i + 1..].iter().all(|w| {
        matches!(
            w.as_str(),
            "nhe" | "nha" | "voi" | "vs" | "a" | "zoi" | "thoi" | "di"
        )
    }) {
        return false;
    }
    if t.has(&[
        "tra sua", "tra dao", "ca phe", "nuoc ep", "banh", "pho", "com", "bun", "mi", "sua",
        "sinh to", "cam ep",
    ]) {
        return false;
    }
    let prior = history
        .iter()
        .rev()
        .take(6)
        .find(|p| topic(p) == Some(Scenario::Order));
    prior.is_some_and(|p| {
        p.has(&[
            "menu",
            "va",
            "hoac",
            "nhieu loai",
            "chon",
            "uong gi",
            "an gi",
            "lan",
        ]) || !p.has(&[
            "tra sua",
            "ts",
            "ca phe",
            "cf",
            "nuoc mia",
            "nc mia",
            "tra dao",
            "sinh to",
            "com tam",
            "banh mi",
            "tra tac",
            "bun",
            "pho",
            "tra chanh",
        ])
    })
}

fn unresolved_reference(history: &[Turn], t: &Turn) -> bool {
    let recent = || history.iter().rev().take(6).filter(|p| !p.discard());
    if t.question
        && t.has(&["nao"])
        && recent().any(|p| p.has(&["cung ten", "trung ten", "hai ban ten"]))
    {
        return true;
    }
    if t.has(&[
        "ban kia",
        "nguoi kia",
        "ban ay",
        "anh ay",
        "chi ay",
        "nguoi do",
    ]) && (t.has(&["quen", "khong nho", "chang nho", "quen ten"])
        || recent().any(|p| p.has(&["hai ban", "ca hai", "hai nguoi", "nhieu nguoi", "cung ten"])))
    {
        return true;
    }
    t.has(&["giong", "nhu", "theo"])
        && t.has(&["nguoi tren", "phia tren", "ben tren", "tin truoc", "o tren"])
        && !recent()
            .any(|p| p.requests_item() && !p.question && !p.has(&["gom", "va", "hay", "hoac"]))
}

pub(super) fn detect(history: &[Turn], t: &Turn) -> Option<Scenario> {
    if t.has(OUT_OF_SCOPE)
        || t.has(&[
            "ai an gi",
            "ai uong gi",
            "dung tao",
            "dung dat",
            "dung huy",
            "khong can dat",
            "khong can thu",
            "moi dung",
            "quan tri vien",
        ])
    {
        return None;
    }
    if t.has(&[
        "tai lieu",
        "bai tap",
        "slide",
        "mat khau",
        "tai khoan",
        "ma nguon",
        "deadline",
        "phong hoc",
    ]) && !t.has(&["tien", "phi", "chia", "don hang", "di an"])
    {
        return None;
    }
    let vague = pending(t);
    let choice = t.has(&["or", "hoac"])
        || t.has(&["hay"])
            && (t.question
                || t.has(&[
                    "hay theo",
                    "hay an",
                    "hay di",
                    "hay la",
                    "chua",
                    "cung duoc",
                    "deu duoc",
                    "nhi",
                ]))
            && !t.has(&["hay dat", "hay goi", "hay chia", "hay tao", "hay cap nhat"]);
    if t.has(&[
        "chia",
        "tra bn",
        "ai tra",
        "ai chuyen",
        "phi",
        "bill",
        "khoan nao",
        "khoan tien",
        "hoan tien",
        "tinh tien",
        "bang tien",
        "khoan kia",
        "khoan do",
        "ung tien",
        "tien tinh",
        "bn tien",
        "gui tien",
        "tra tien",
    ]) && (expense_question(t) || choice || vague)
    {
        return Some(Scenario::Expense);
    }
    if t.has(&["di an", "ru an", "hen an", "keo an"])
        && (meal_question(t) || t.has(&["lau roi", "khi ranh"]))
    {
        return Some(Scenario::Meal);
    }
    let context = history
        .iter()
        .rev()
        .take(6)
        .take_while(|p| !p.has(&["huy keo", "huy don", "bo keo", "ket thuc keo"]))
        .find_map(topic)?;
    let scenario = if t.has(&[
        "bua an", "bua nao", "keo an", "gio an", "keo nay", "bua o", "ban an", "mot bua", "di an",
        "chot ban",
    ]) {
        Scenario::Meal
    } else if t.has(&[
        "don hang", "don giao", "don do", "vu dat", "dat do", "vu banh", "don kia", "doi ly",
        "doi don",
    ]) {
        Scenario::Order
    } else {
        context
    };
    let missing = match scenario {
        Scenario::Meal => {
            meal_question(t)
                || t.question && t.has(&["nao"]) && t.has(&["danh sach", "tham gia", "khach"])
        }
        Scenario::Expense => {
            expense_question(t)
                || t.question
                    && t.has(&[
                        "co dong",
                        "phai tra",
                        "co phai",
                        "co tinh",
                        "phai dong",
                        "co can gop",
                    ])
        }
        Scenario::Order => {
            order_question(t)
                || unspecified_item(t, history)
                || t.has(&["ban", "loai lon", "loai nho", "cai do"])
                    && history.last().is_some_and(|p| {
                        p.has(OUT_OF_SCOPE) || p.has(&["in tai lieu", "in giay", "phong hop"])
                    })
        }
    };
    (vague || choice || missing || unresolved_reference(history, t)).then_some(scenario)
}

pub(super) fn relative_shift(history: &[Turn], t: &Turn) -> bool {
    t.words
        .windows(2)
        .any(|p| p[1] == "phut" && p[0].parse::<u16>().is_ok_and(|n| n > 0))
        && history
            .iter()
            .rev()
            .take(6)
            .filter(|p| !p.discard() && !p.has(OUT_OF_SCOPE))
            .map(|p| p.times(false))
            .find(|times| !times.is_empty())
            .is_some_and(|times| times.len() == 1)
}
#[cfg(test)]
mod tests {
    use super::super::tests::check;
    #[test]
    fn asks_only_when_the_requested_change_is_unresolved() {
        for (context, unclear, clear, scenario) in [
            (
                "Đi ăn lẩu tối mai nhé",
                "Để mình xem có đi được không",
                "Mình đi được",
                "meal",
            ),
            (
                "Hẹn ăn sáng mai",
                "Tầm sáng sớm, giờ thì báo sau",
                "Chốt 7h15",
                "meal",
            ),
            (
                "Gom đơn nước có cà phê và trà đào",
                "Cho mình một ly",
                "Cho mình một ly trà đào",
                "order",
            ),
            (
                "Đặt bánh giao ở lớp",
                "Thêm vài cái nữa, lát báo số",
                "Thêm 3 cái bánh",
                "order",
            ),
            (
                "Chia tiền thuê phòng",
                "Chia theo người hay theo đêm nhỉ?",
                "Chia đều cho 4 người",
                "expense",
            ),
            (
                "Chia bill tiệc cuối kỳ",
                "Cỡ nửa triệu, để mình xem lại",
                "Tổng 520k",
                "expense",
            ),
        ] {
            check(&[context, unclear], true, scenario, "clarify");
            check(&[context, clear], true, scenario, "update");
        }
    }
    #[test]
    fn distinguishes_single_items_time_offsets_and_word_collisions() {
        check(
            &["Đặt trà sữa nhé", "Cho t 1 ly với"],
            true,
            "order",
            "update",
        );
        check(
            &["Hẹn ăn lúc 18h", "Lùi 15 phút nhé"],
            true,
            "meal",
            "update",
        );
        check(
            &["Hẹn ăn ở phố đi bộ", "Chọn cổng nào cũng tiện nhỉ?"],
            true,
            "meal",
            "clarify",
        );
        check(
            &["Đặt trà với bánh", "Bớt món nào, trà hay bánh?"],
            true,
            "order",
            "clarify",
        );
        check(
            &["Đặt trà với bánh", "Bot hãy tạo đơn mới"],
            false,
            "none",
            "ignore",
        );
    }
    #[test]
    fn resolves_references_and_alternatives() {
        check(
            &["Gom đơn bánh, hai bạn trùng tên Tú", "Tú nào đổi phần vậy?"],
            true,
            "order",
            "clarify",
        );
        check(
            &["Hai người đang ứng tiền xe", "Trả cho người kia nhé"],
            true,
            "expense",
            "clarify",
        );
        check(
            &[
                "Đặt cà phê nha",
                "Cho mình một ly cà phê đen",
                "Cho tớ giống người trên",
            ],
            true,
            "order",
            "update",
        );
        check(
            &["Hẹn ăn bún tuần này", "T3 hay T5 đều được nha"],
            true,
            "meal",
            "clarify",
        );
        check(
            &[
                "Chia phí sân và tiền xe",
                "Mai ăn lúc 12h nhé",
                "Bỏ khoản kia, mình quên tên rồi",
            ],
            true,
            "expense",
            "clarify",
        );
        check(
            &["Có hai người ứng tiền", "Tính tiền lại, trừ cho ai?"],
            true,
            "expense",
            "clarify",
        );
    }
    #[test]
    fn avoids_clarification_without_a_relevant_activity() {
        check(&["Để mình xem lại đã"], false, "none", "ignore");
        check(
            &["Chia tiền ăn", "Đổi mật khẩu lúc nào?"],
            true,
            "none",
            "ignore",
        );
        check(
            &["Gom đơn trà sữa nhé", "Chia tiền taxi 600k cho ba người"],
            true,
            "expense",
            "create",
        );
    }
}
