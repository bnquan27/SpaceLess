use std::collections::HashSet;

use axum::http::Method;
use chrono::{DateTime, Utc};
use futures_util::future::join_all;
use gpui::{Context, Window};
use gpui_component::WindowExt;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::Chat;
use crate::{
    model::Id,
    net::{self, auth::Auth, files::Attached, workspace::Fault},
    thread::{Message, Quote},
};

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Delivery {
    Queued,
    Uploading,
    Sending,
    Failed(String),
}

fn lost() -> Delivery {
    Delivery::Failed("Ứng dụng đã đóng trước khi gửi xong.".into())
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Outgoing {
    pub client: String,
    pub content: String,
    pub files: Vec<Attached>,
    #[serde(skip)]
    pub uploads: Vec<Option<Id>>,
    pub reply: Option<Quote>,
    pub time: DateTime<Utc>,
    #[serde(skip, default = "lost")]
    pub state: Delivery,
}

impl Outgoing {
    pub fn new(content: String, files: Vec<Attached>, reply: Option<Quote>) -> Self {
        Self {
            client: client_id(),
            content,
            uploads: vec![None; files.len()],
            files,
            reply,
            time: Utc::now(),
            state: Delivery::Queued,
        }
    }

    async fn upload(&self, auth: &Auth, room: Id) -> (Vec<Option<Id>>, Option<Fault>) {
        let files = self.files.iter().zip(&self.uploads);
        let done = join_all(files.map(|(file, known)| async move {
            match known {
                Some(id) => Ok(*id),
                None => auth.upload(room, file).await,
            }
        }))
        .await;
        let mut fault = None;
        let uploads = done
            .into_iter()
            .map(|upload| upload.map_err(|error| fault = Some(error)).ok())
            .collect();
        (uploads, fault)
    }

    async fn post(self, auth: Auth, room: Id) -> Result<Message, Fault> {
        let mut body = json!({
            "client_id": self.client, "content": self.content, "upload_ids": self.uploads,
        });
        if let Some(reply) = &self.reply {
            body["reply_to"] = json!(reply.message_id);
        }
        let path = format!("rooms/{room}/messages");
        auth.call(Method::POST, &path, Some(body)).await
    }
}

pub fn client_id() -> String {
    format!("{:032x}", rand::random::<u128>())
}

fn resend(waiting: &mut Vec<Outgoing>, client: &str) {
    let failed =
        |item: &Outgoing| item.client == client && matches!(item.state, Delivery::Failed(_));
    if let Some(at) = waiting.iter().position(failed) {
        let mut item = waiting.remove(at);
        item.state = Delivery::Queued;
        waiting.push(item);
    }
}

pub fn reason(fault: Fault) -> String {
    match fault.status {
        429 => "Bạn gửi hơi nhanh. Chờ 2 giây rồi gửi lại.".into(),
        _ => fault.message,
    }
}

pub fn unsent(item: &Outgoing) -> bool {
    matches!(item.state, Delivery::Failed(_))
}

impl Chat {
    pub fn restore(&mut self, mut waiting: Vec<Outgoing>) {
        for item in &mut waiting {
            item.uploads.resize(item.files.len(), None)
        }
        self.waiting = waiting
    }

    fn keep_waiting(&self, cx: &mut Context<Self>) {
        let (room, waiting) = (self.room, self.waiting.clone());
        self.tell(
            |s, _| {
                match waiting.is_empty() {
                    true => s.saved.outbox.remove(&room),
                    false => s.saved.outbox.insert(room, waiting),
                };
                s.keep()
            },
            cx,
        )
    }

    pub fn forget_sent(&mut self) {
        let me = self.me();
        let items = self.thread.items.iter();
        let known: HashSet<&str> = items
            .filter(|item| item.sender_id == me)
            .map(|item| item.client_id.as_str())
            .collect();
        self.waiting
            .retain(|item| !known.contains(item.client.as_str()));
    }

    pub fn deliver(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.delivering {
            return;
        }
        self.keep_waiting(cx);
        let queued = |item: &&mut Outgoing| item.state == Delivery::Queued;
        let Some(item) = self.waiting.iter_mut().find(queued) else {
            return;
        };
        item.state = match item.uploads.contains(&None) {
            true => Delivery::Uploading,
            false => Delivery::Sending,
        };
        let mut item = item.clone();
        self.delivering = true;
        self.arrange();
        let (auth, room) = (self.auth.clone(), self.room);
        cx.spawn_in(w, async move |this, cx| {
            let client = item.client.clone();
            let mut fault = None;
            if item.state == Delivery::Uploading {
                let (auth, files) = (auth.clone(), item.clone());
                let done = net::spawn(async move { files.upload(&auth, room).await }).await;
                (item.uploads, fault) =
                    done.unwrap_or_else(|_| (item.uploads, Some(Fault::network())));
                let uploads = item.uploads.clone();
                this.update(cx, |s, cx| s.uploaded(&client, uploads, cx))
                    .ok();
            }
            let result = match fault {
                Some(fault) => Err(fault),
                None => net::spawn(item.post(auth, room))
                    .await
                    .unwrap_or_else(|_| Err(Fault::network())),
            };
            this.update_in(cx, |s, w, cx| {
                s.delivering = false;
                match result {
                    Ok(message) => {
                        s.waiting.retain(|item| item.client != client);
                        let id = message.message_id;
                        s.thread.confirm(message);
                        s.living_request("predict", Some(id), cx);
                    }
                    Err(fault) => {
                        s.report(&fault, cx);
                        if let Some(item) = s.outgoing(&client) {
                            item.state = Delivery::Failed(reason(fault))
                        }
                    }
                }
                s.arrange();
                s.seen(w, cx);
                s.deliver(w, cx);
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    fn outgoing(&mut self, client: &str) -> Option<&mut Outgoing> {
        self.waiting.iter_mut().find(|item| item.client == client)
    }

    fn uploaded(&mut self, client: &str, uploads: Vec<Option<Id>>, cx: &mut Context<Self>) {
        if let Some(item) = self.outgoing(client) {
            item.uploads = uploads;
            item.state = Delivery::Sending;
        }
        self.arrange();
        cx.notify()
    }

    pub fn retry(&mut self, client: &str, w: &mut Window, cx: &mut Context<Self>) {
        resend(&mut self.waiting, client);
        self.arrange();
        self.end(w, cx);
        self.write(w, cx);
        self.deliver(w, cx)
    }

    pub fn discard(&mut self, client: &str, w: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = self
            .waiting
            .iter()
            .find(|item| item.client == client && matches!(item.state, Delivery::Failed(_)))
        else {
            return;
        };
        let mut excerpt = crate::markup::visible(&item.content)
            .chars()
            .take(160)
            .collect::<String>();
        if !item.files.is_empty() {
            excerpt.push_str(&format!(" ({} tệp)", item.files.len()));
        }
        let chat = cx.weak_entity();
        let client = client.to_owned();
        self.workspace
            .update(cx, |s, cx| {
                s.ask(
                    "Bỏ tin chưa gửi?".into(),
                    vec![
                        excerpt,
                        "Bạn không thể gửi lại tin này sau khi bỏ.".to_owned(),
                    ],
                    "Bỏ tin",
                    move |_, w, cx| {
                        w.close_dialog(cx);
                        let (chat, client) = (chat.clone(), client.clone());
                        w.defer(cx, move |w, cx| {
                            chat.update(cx, |s, cx| s.drop_failed(&client, w, cx)).ok();
                        });
                    },
                    w,
                    cx,
                )
            })
            .ok();
    }

    fn drop_failed(&mut self, client: &str, w: &mut Window, cx: &mut Context<Self>) {
        self.waiting
            .retain(|item| item.client != client || !matches!(item.state, Delivery::Failed(_)));
        self.keep_waiting(cx);
        self.arrange();
        self.write(w, cx);
        cx.notify()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_restored_message_keeps_its_identity_and_asks_to_be_sent_again() {
        let sent = Outgoing::new("chào".into(), Vec::new(), None);
        let text = serde_json::to_string(&sent).unwrap();
        let back: Outgoing = serde_json::from_str(&text).unwrap();
        assert_eq!((&back.client, &back.content), (&sent.client, &sent.content));
        assert!(unsent(&back));
    }

    #[test]
    fn a_resent_message_waits_behind_the_queue_with_its_uploads() {
        let item = |client: &str, state| Outgoing {
            client: client.into(),
            uploads: vec![Some(Id(4))],
            state,
            ..Outgoing::new(String::new(), Vec::new(), None)
        };
        let failed = || Delivery::Failed("mạng".into());
        let mut waiting = vec![
            item("a", failed()),
            item("b", Delivery::Queued),
            item("c", failed()),
        ];
        resend(&mut waiting, "b");
        resend(&mut waiting, "a");
        let order: Vec<_> = waiting.iter().map(|item| item.client.as_str()).collect();
        assert_eq!(order, ["b", "c", "a"]);
        assert!(waiting[2].state == Delivery::Queued);
        assert_eq!(waiting[2].uploads, [Some(Id(4))]);
        assert!(waiting[1].state == failed());
    }
}
