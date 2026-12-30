use std::{collections::BTreeMap, path::PathBuf};

use serde::{Deserialize, Serialize};
use tokio::sync::{
    Mutex,
    mpsc::{UnboundedSender, unbounded_channel},
};

use crate::{
    design::{Looks, looks},
    model::Id,
    net,
    voice::Wish,
    workspace::Outgoing,
};

const LOOKS: &str = "preferences.json";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Saved {
    pub mochi_cache: String,
    pub mochi_corrections: String,
    pub recent: Vec<Id>,
    pub drafts: BTreeMap<Id, String>,
    pub nicknames: BTreeMap<Id, String>,
    pub peers: BTreeMap<Id, (String, String)>,
    pub outbox: BTreeMap<Id, Vec<Outgoing>>,
    pub skip_switch: bool,
    pub wish: Wish,
    pub no_microphone: bool,
    pub no_camera: bool,
}

fn place(name: String) -> Option<PathBuf> {
    let root = match std::env::var_os("SPACELESS_QA_DATA").filter(|_| cfg!(feature = "qa")) {
        Some(root) => PathBuf::from(root),
        None => PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("SpaceLess"),
    };
    Some(root.join(name))
}

fn path(user: Id) -> Option<PathBuf> {
    place(format!("account-{user}.json"))
}

pub async fn read_looks() -> Looks {
    let Some(path) = place(LOOKS.into()) else {
        return Looks::default();
    };
    let bytes = tokio::fs::read(path).await.unwrap_or_default();
    serde_json::from_slice(&bytes).unwrap_or_default()
}

pub async fn keep_looks() -> bool {
    static WRITING: Mutex<()> = Mutex::const_new(());
    let _turn = WRITING.lock().await;
    match place(LOOKS.into()) {
        Some(path) => write(path, &looks()).await.is_ok(),
        None => false,
    }
}

pub async fn read(user: Id) -> Saved {
    let Some(path) = path(user) else {
        return Saved::default();
    };
    let bytes = tokio::fs::read(path).await.unwrap_or_default();
    serde_json::from_slice(&bytes).unwrap_or_default()
}

pub fn writer(user: Id) -> UnboundedSender<Saved> {
    let (sender, mut receiver) = unbounded_channel::<Saved>();
    net::spawn(async move {
        while let Some(mut saved) = receiver.recv().await {
            while let Ok(next) = receiver.try_recv() {
                saved = next;
            }
            let Some(path) = path(user) else { return };
            let _ = write(path, &saved).await;
        }
    });
    sender
}

async fn write(path: PathBuf, saved: &impl Serialize) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        tokio::fs::create_dir_all(folder).await?;
    }
    let draft = path.with_extension("tmp");
    tokio::fs::write(&draft, serde_json::to_vec(saved)?).await?;
    tokio::fs::rename(draft, path).await
}

pub fn visit(recent: &mut Vec<Id>, id: Id) {
    recent.retain(|other| *other != id);
    recent.insert(0, id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_latest_channel_comes_first_once() {
        let mut recent = vec![Id(1), Id(2), Id(3)];
        visit(&mut recent, Id(3));
        visit(&mut recent, Id(3));
        assert_eq!(recent, [Id(3), Id(1), Id(2)]);
    }

    #[test]
    fn a_damaged_or_older_file_falls_back_to_defaults() {
        net::block_on(async {
            let folder = std::env::temp_dir().join(format!("spaceless-{}", std::process::id()));
            let file = folder.join("account-1.json");
            let saved = Saved {
                recent: vec![Id(7)],
                drafts: BTreeMap::from([(Id(9), "dở dang".into())]),
                nicknames: BTreeMap::from([(Id(5), "Bảo".into())]),
                peers: BTreeMap::from([(Id(5), ("bao.an".into(), "Bảo An".into()))]),
                ..Saved::default()
            };
            write(file.clone(), &saved).await.unwrap();
            let parse = |bytes: &[u8]| serde_json::from_slice::<Saved>(bytes).unwrap_or_default();
            assert_eq!(parse(&std::fs::read(&file).unwrap()), saved);
            assert_eq!(parse(b"{"), Saved::default());
            assert_eq!(parse(b"{\"later\":1}"), Saved::default());
            let old = parse(br#"{"mochi_cache":"legacy"}"#);
            assert_eq!(old.mochi_cache, "legacy");
            assert!(old.mochi_corrections.is_empty());
            std::fs::remove_dir_all(folder).unwrap();
        });
    }
}
