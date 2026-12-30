use super::{
    CorrectionBook, Id, LineKey, Mochi, SavedCorrection, Snapshot, Step, Workspace, correction,
    share,
};

fn term_only(item: &SavedCorrection, data: &Snapshot) -> bool {
    let Some(channel) = data.channel(item.channel) else {
        return false;
    };
    let normalized = |text: &str| {
        format!(
            " {} ",
            text.split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase()
        )
    };
    let sides = [normalized(&item.phrase), normalized(&item.replacement)];
    !channel
        .members
        .iter()
        .map(|member| &member.person)
        .chain(&data.friends)
        .chain([&data.profile])
        .any(|person| {
            [&person.full_name, &person.username]
                .into_iter()
                .chain(person.original.as_ref())
                .any(|name| {
                    let name = normalized(name);
                    sides.iter().any(|side| side.contains(&name))
                })
        })
}

impl Mochi {
    pub(in crate::workspace) fn editable_key(&self, i: usize) -> Option<LineKey> {
        let key = self.line_key(i);
        let (true, raw) = self.messages.get(i)? else {
            return None;
        };
        (self.active
            && !self.switching
            && self.prepared.is_none()
            && self.choices.is_empty()
            && matches!(self.step, Step::Idle)
            && self.input_line != Some(i)
            && key.ordinal >= self.history_len
            && !raw.trim().is_empty()
            && !share::confirms(raw))
        .then_some(key)
    }

    pub(in crate::workspace) fn scope(&self, key: LineKey) -> Option<Id> {
        self.scopes.get(&key).map(|(channel, _)| *channel)
    }

    pub(super) fn capture_scope(&mut self, channel: Id, data: &Snapshot) {
        let Some(i) = self.input_line else { return };
        if self.book_user != Some(data.profile.user_id) || data.channel(channel).is_none() {
            return;
        }
        let rules = self
            .book
            .entries
            .iter()
            .enumerate()
            .filter_map(|(index, item)| {
                (item.channel == channel && term_only(item, data)).then_some(index)
            })
            .collect();
        self.scopes.insert(self.line_key(i), (channel, rules));
    }

    pub(super) fn validate_scopes(&mut self, data: Option<&std::sync::Arc<Snapshot>>) {
        let Some(data) = data.filter(|data| Some(data.profile.user_id) == self.book_user) else {
            self.scopes.clear();
            self.edits.clear();
            self.editor = None;
            self.book.entries.clear();
            self.book_user = None;
            return;
        };
        let snapshot = std::sync::Arc::downgrade(data);
        if self.scope_data.ptr_eq(&snapshot) {
            return;
        }
        self.scope_data = snapshot;
        let eligible: Vec<_> = self
            .book
            .entries
            .iter()
            .map(|item| term_only(item, data))
            .collect();
        self.scopes.retain(|_, (channel, rules)| {
            rules.retain(|&index| eligible[index]);
            data.channel(*channel).is_some()
        });
    }

    pub(super) fn personal_rules(
        &self,
        key: LineKey,
        raw: &str,
    ) -> Vec<correction::CorrectionRule<'_>> {
        let Some((_, items)) = self.scopes.get(&key) else {
            return vec![];
        };
        items
            .iter()
            .map(|&index| &self.book.entries[index])
            .filter(|item| raw.contains(&item.phrase))
            .map(|item| correction::CorrectionRule {
                phrase: &item.phrase,
                replacement: &item.replacement,
            })
            .collect()
    }

    pub(in crate::workspace) fn has_edit(&self, key: LineKey) -> bool {
        self.edits.contains_key(&key)
    }

    pub(in crate::workspace) fn undo_correction(&mut self, key: LineKey) {
        if self.edits.remove(&key).is_some() {
            self.originals.insert(key);
        }
    }

    pub(in crate::workspace) fn checked_line(&self, key: LineKey, raw: &str) -> bool {
        key.ordinal
            .checked_sub(self.removed)
            .is_some_and(|i| self.editable_key(i) == Some(key) && self.messages[i].1 == raw)
    }

    fn replace_book(&mut self, book: CorrectionBook) {
        let mapping: Vec<_> = self
            .book
            .entries
            .iter()
            .map(|old| book.entries.iter().position(|item| item == old))
            .collect();
        for (_, items) in self.scopes.values_mut() {
            items.retain_mut(|index| match mapping[*index] {
                Some(new) => {
                    *index = new;
                    true
                }
                None => false,
            });
        }
        self.book = book;
    }
}

impl Workspace {
    fn store_corrections(&mut self, book: CorrectionBook) -> Result<(), String> {
        let user = self
            .data
            .as_ref()
            .map(|data| data.profile.user_id)
            .filter(|user| self.mochi.active && Some(*user) == self.mochi.book_user)
            .ok_or("Tài khoản đã thay đổi.")?;
        self.saved.mochi_corrections = book
            .encode(user)
            .ok_or("Không bảo vệ được dữ liệu trên máy này.")?;
        self.mochi.replace_book(book);
        self.keep();
        Ok(())
    }

    pub(in crate::workspace) fn apply_correction(
        &mut self,
        key: LineKey,
        raw: &str,
        phrase: &str,
        replacement: &str,
        remember: bool,
    ) -> Result<(), String> {
        let m = &self.mochi;
        let data = self
            .data
            .as_ref()
            .filter(|d| m.book_user == Some(d.profile.user_id))
            .ok_or("Tài khoản đã thay đổi.")?;
        if !m.checked_line(key, raw) {
            return Err("Dòng đã thay đổi. Hãy chọn lại.".into());
        }
        let (phrase, replacement) = (phrase.trim(), replacement.trim());
        let text = correction::edit(raw, phrase, replacement)?;
        if remember {
            let channel = m
                .scope(key)
                .filter(|channel| Some(*channel) == self.current())
                .ok_or("Hãy mở lại kênh của dòng này để ghi nhớ.")?;
            let item = SavedCorrection {
                channel,
                phrase: phrase.into(),
                replacement: replacement.into(),
            };
            if !correction::memorable(raw, phrase, replacement) || !term_only(&item, data) {
                return Err(
                    "Chọn một cụm từ có ít nhất hai từ, không gồm tên người, lệnh gửi hoặc cả câu."
                        .into(),
                );
            }
            let mut book = m.book.clone();
            if !book.upsert(item) {
                return Err("Đã đủ 100 cụm từ. Hãy xóa một mục trước.".into());
            }
            self.store_corrections(book)?;
        }
        self.mochi.edits.insert(key, text);
        self.mochi.originals.remove(&key);
        Ok(())
    }

    pub(in crate::workspace) fn remove_correction(&mut self, item: &SavedCorrection) {
        let mut book = self.mochi.book.clone();
        book.entries.retain(|entry| entry != item);
        if book.entries.len() < self.mochi.book.entries.len()
            && let Err(error) = self.store_corrections(book)
        {
            self.notice = Some(error);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn snapshot() -> Snapshot {
        serde_json::from_value(serde_json::json!({
            "profile":{"user_id":"1","username":"me","full_name":"Me"},
            "channels":[{"channel_id":"10","channel_name":"Team","role":"MEMBER",
                "join_mode":"PRIVATE","members":[
                    {"user_id":"2","username":"ha","full_name":"Hà","role":"MEMBER"}
                ]}],
            "rooms":[],"blocks":[],"categories":[],"dms":[],"friends":[],"friend_requests":[],
            "invitations":[],"voice_states":[],"revisions":{}
        }))
        .unwrap()
    }

    #[test]
    fn names_and_removed_channels_are_ineligible() {
        let mut data = snapshot();
        data.channels[0].members[0].person.original = Some("Minh  Thư".into());
        let eligible = |phrase: &str, replacement: &str, data: &Snapshot| {
            term_only(
                &SavedCorrection {
                    channel: Id(10),
                    phrase: phrase.into(),
                    replacement: replacement.into(),
                },
                data,
            )
        };
        for name in ["Hà", "ha", "minh Thư", "Minh   THƯ"] {
            assert!(!eligible(&format!("gặp {name}"), "văn kiện", &data));
            assert!(!eligible("văn bản", &format!("gặp {name}"), &data));
        }
        assert!(eligible("bình minh", "thư viện", &data));
        data.channels.clear();
        assert!(!eligible("bình minh", "thư viện", &data));
    }

    #[test]
    fn edits_are_scoped_to_new_lines_and_expire_on_removal() {
        let data = Arc::new(snapshot());
        let mut m = Mochi {
            active: true,
            book_user: Some(Id(1)),
            ..Default::default()
        };
        let raw = "Đọc văn bản này";
        let item = SavedCorrection {
            channel: Id(10),
            phrase: "văn bản".into(),
            replacement: "văn kiện".into(),
        };
        assert!(!term_only(
            &SavedCorrection {
                replacement: "Hà".into(),
                ..item.clone()
            },
            &data
        ));
        m.transcribe(true, raw.into());
        m.capture_scope(Id(10), &data);
        assert!(m.editable_key(0).is_none());
        m.input_line = None;
        let key = m.editable_key(0).unwrap();
        assert!(!m.checked_line(key, "old"));
        assert!(!m.checked_line(LineKey { epoch: 1, ..key }, raw));
        assert!(m.book.upsert(item));
        assert!(m.display_line(0).is_none());
        m.transcribe(true, raw.into());
        m.capture_scope(Id(10), &data);
        m.input_line = None;
        let key = m.editable_key(1).unwrap();
        assert_eq!(m.display_line(1).unwrap().1, "Đọc văn kiện này");
        m.edits.insert(key, "Chỉ một lần".into());
        assert_eq!(m.display_line(1).unwrap().1, "Chỉ một lần");
        m.undo_correction(key);
        assert_eq!(m.display_line(1).unwrap().1, raw);
        m.toggle_original(key, raw);
        m.replace_book(CorrectionBook::default());
        assert!(m.display_line(1).is_none());
        assert_eq!(m.messages[1].1, raw);
        m.validate_scopes(None);
        assert!(m.scope(key).is_none());
    }
}
