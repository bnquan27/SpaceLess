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
}
