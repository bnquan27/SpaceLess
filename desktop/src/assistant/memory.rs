use crate::model::Id;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use windows::Win32::{
    Foundation::{HLOCAL, LocalFree},
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
};

#[derive(Clone, Serialize, Deserialize)]
pub struct Memory {
    pub name: String,
    pub messages: Vec<(bool, String)>,
}

impl Memory {
    pub fn encode(&self, user: Id) -> Option<String> {
        protect(user, serde_json::to_vec(self).ok()?, true).map(|bytes| STANDARD.encode(bytes))
    }
    pub fn decode(user: Id, value: &str) -> Option<Self> {
        let bytes = protect(user, STANDARD.decode(value).ok()?, false)?;
        serde_json::from_slice(&bytes).ok()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SavedCorrection {
    pub channel: Id,
    pub phrase: String,
    pub replacement: String,
}

impl SavedCorrection {
    fn valid(&self) -> bool {
        self.channel != Id::default()
            && self.phrase.split_whitespace().nth(1).is_some()
            && self.phrase != self.replacement
            && [&self.phrase, &self.replacement].into_iter().all(|text| {
                !text.is_empty()
                    && text.trim() == text
                    && !text.contains(char::is_control)
                    && text.chars().count() <= 64
            })
    }
}

#[derive(Clone, Default)]
pub struct CorrectionBook {
    pub entries: Vec<SavedCorrection>,
}

impl CorrectionBook {
    const LIMIT: usize = 100;
    const VERSION: u8 = 1;

    pub fn upsert(&mut self, item: SavedCorrection) -> bool {
        if !item.valid() {
            return false;
        }
        if let Some(entry) = self
            .entries
            .iter_mut()
            .find(|entry| entry.channel == item.channel && entry.phrase == item.phrase)
        {
            *entry = item;
        } else if self.entries.len() < Self::LIMIT {
            self.entries.push(item);
        } else {
            return false;
        }
        true
    }

    pub fn encode(&self, user: Id) -> Option<String> {
        if self.entries.is_empty() {
            return Some(String::new());
        }
        if self.entries.len() > Self::LIMIT || !self.entries.iter().all(SavedCorrection::valid) {
            return None;
        }
        let bytes = serde_json::to_vec(&(Self::VERSION, &self.entries)).ok()?;
        protect(user, bytes, true).map(|bytes| STANDARD.encode(bytes))
    }

    pub fn decode(user: Id, value: &str) -> Option<Self> {
        if value.is_empty() {
            return Some(Self::default());
        }
        let bytes = protect(user, STANDARD.decode(value).ok()?, false)?;
        let (version, entries): (u8, Vec<SavedCorrection>) = serde_json::from_slice(&bytes).ok()?;
        if version != Self::VERSION || entries.len() > Self::LIMIT {
            return None;
        }
        let mut book = Self::default();
        for item in entries {
            if !book.upsert(item) {
                return None;
            }
        }
        Some(book)
    }
}

fn protect(user: Id, mut bytes: Vec<u8>, seal: bool) -> Option<Vec<u8>> {
    if bytes.is_empty() {
        return None;
    }
    let mut id = user.0.to_le_bytes();
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: 8,
        pbData: id.as_mut_ptr(),
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().ok()?,
        pbData: bytes.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if seal {
            CryptProtectData(
                &input,
                windows::core::PCWSTR::null(),
                Some(&entropy),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                Some(&entropy),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
        .ok()?;
        if output.pbData.is_null() {
            return None;
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Some(result)
    }
}

#[test]
fn cache_is_account_bound() {
    let memory = Memory {
        name: "Mây".into(),
        messages: vec![(true, "Chào".into()), (false, "Chào bạn".into())],
    };
    let value = memory.encode(Id(1)).unwrap();
    assert!(Memory::decode(Id(2), &value).is_none());
    assert!(Memory::decode(Id(1), "invalid").is_none());
    let restored = Memory::decode(Id(1), &value).unwrap();
    assert_eq!(restored.name, memory.name);
    assert_eq!(restored.messages, memory.messages);
    assert!(CorrectionBook::decode(Id(1), &value).is_none());

    let mut book = CorrectionBook::default();
    assert!(book.upsert(SavedCorrection {
        channel: Id(3),
        phrase: "chạy đốc cơ".into(),
        replacement: "chạy Docker".into(),
    }));
    let value = book.encode(Id(1)).unwrap();
    assert!(Memory::decode(Id(1), &value).is_none());
    assert!(CorrectionBook::decode(Id(2), &value).is_none());
    assert!(CorrectionBook::decode(Id(1), "invalid").is_none());
    let restored = CorrectionBook::decode(Id(1), &value).unwrap();
    assert_eq!(restored.entries, book.entries);
    let future = STANDARD.encode(protect(Id(1), b"[2,[]]".to_vec(), true).unwrap());
    assert!(CorrectionBook::decode(Id(1), &future).is_none());
    book.entries.clear();
    assert_eq!(book.encode(Id(1)).unwrap(), "");
    assert!(
        CorrectionBook::decode(Id(1), "")
            .unwrap()
            .entries
            .is_empty()
    );
}

#[test]
fn corrections_replace_only_in_scope_even_at_capacity() {
    let mut book = CorrectionBook::default();
    let mut item = SavedCorrection {
        channel: Id(0),
        phrase: "đốc cơ".into(),
        replacement: "đ".repeat(64),
    };
    assert!(!book.upsert(item.clone()));
    for channel in 1..=100 {
        item.channel = Id(channel);
        assert!(book.upsert(item.clone()));
    }
    item.channel = Id(101);
    assert!(!book.upsert(item.clone()));
    item.channel = Id(1);
    item.replacement.push('đ');
    assert!(!book.upsert(item.clone()));
    item.replacement = "Docker".into();
    assert!(book.upsert(item.clone()));
    assert!(book.upsert(item.clone()));
    assert_eq!(book.entries.len(), 100);
    assert_eq!(book.entries[0], item);
    assert_eq!(book.entries[1].replacement, "đ".repeat(64));
    book.entries.clear();
    item.phrase = "đốc".into();
    assert!(!book.upsert(item));
}
