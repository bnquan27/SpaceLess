use std::{
    ptr::{self, NonNull},
    slice,
};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use windows::{
    Win32::Security::Credentials::{
        CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW,
        CredDeleteW, CredFree, CredReadW, CredWriteW,
    },
    core::{PCWSTR, PWSTR},
};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Kept {
    pub username: String,
    pub token: String,
    pub expires_at: DateTime<Utc>,
}

struct Credential(NonNull<CREDENTIALW>);

impl Drop for Credential {
    fn drop(&mut self) {
        unsafe { CredFree(self.0.as_ptr().cast()) }
    }
}

pub struct Vault(Option<Vec<u16>>);

impl Vault {
    pub fn new(scope: &str) -> Self {
        let qa = cfg!(feature = "qa") && std::env::var_os("SPACELESS_QA_KEEP").is_none();
        let enabled = !cfg!(test) && !qa;
        let place = std::env::var("SPACELESS_QA_KEEP")
            .ok()
            .filter(|_| cfg!(feature = "qa"))
            .unwrap_or_default();
        Self::named(enabled.then(|| format!("SpaceLess{place}/{scope}")))
    }

    fn named(target: Option<String>) -> Self {
        Self(target.map(|target| target.encode_utf16().chain([0]).collect()))
    }

    pub fn read(&self) -> Option<Kept> {
        let target = self.0.as_ref()?;
        let mut found = ptr::null_mut::<CREDENTIALW>();
        unsafe {
            CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None, &mut found).ok()?;
            // CredReadW owns both the record and its blob in one allocation.
            let record = Credential(NonNull::new(found)?);
            let entry = record.0.as_ref();
            if !(1..=CRED_MAX_CREDENTIAL_BLOB_SIZE).contains(&entry.CredentialBlobSize) {
                return None;
            }
            let data = NonNull::new(entry.CredentialBlob)?;
            let blob = slice::from_raw_parts(data.as_ptr(), entry.CredentialBlobSize as usize);
            serde_json::from_slice(blob).ok()
        }
    }

    pub fn write(&self, kept: &Kept) {
        let Some(target) = &self.0 else { return };
        let mut blob = serde_json::to_vec(kept).unwrap_or_default();
        let mut name: Vec<u16> = kept.username.encode_utf16().chain([0]).collect();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_ptr().cast_mut()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            UserName: PWSTR(name.as_mut_ptr()),
            ..Default::default()
        };
        if unsafe { CredWriteW(&credential, 0) }.is_err() {
            self.clear()
        }
    }

    pub fn clear(&self) {
        if let Some(target) = &self.0 {
            let _ = unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_session_survives_until_it_is_cleared() {
        let vault = Vault::named(Some(format!("SpaceLessTest{}", std::process::id())));
        let kept = Kept {
            username: "bảo.an".into(),
            token: "t".repeat(900),
            expires_at: Utc::now(),
        };
        assert_eq!(vault.read(), None);
        vault.write(&kept);
        assert_eq!(vault.read(), Some(kept.clone()));
        vault.write(&Kept {
            token: "t".repeat(9000),
            ..kept
        });
        assert_eq!(vault.read(), None);
        vault.clear();
    }
}
