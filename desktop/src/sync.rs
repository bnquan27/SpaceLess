use std::{collections::HashMap, sync::Arc, time::Duration};

use axum::http::Method;
use tokio::{
    sync::{
        mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel},
        watch,
    },
    time::{Instant, sleep_until},
};
use tokio_util::task::AbortOnDropHandle;

use crate::{
    model::{Applied, Event, Id, Presence, Snapshot},
    net::{
        self, Issue,
        auth::Auth,
        workspace::{Fault, Frame},
    },
};

const RETRY: Duration = Duration::from_secs(2);
const HEALTH: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Link {
    Ready,
    Reconnecting,
    Down(Issue),
}

impl Link {
    fn checked(self, status: Result<(), Issue>, attempts: u32) -> Self {
        match (self, status) {
            (_, Err(issue @ (Issue::Maintenance | Issue::Unavailable))) => Self::Down(issue),
            (Self::Down(Issue::Maintenance | Issue::Unavailable), _) => self,
            (_, Err(issue @ (Issue::Offline | Issue::Configuration))) => Self::Down(issue),
            (_, Err(issue)) if attempts > 1 => Self::Down(issue),
            _ => Self::Reconnecting,
        }
    }
}

pub enum Command {
    Refresh(u64),
    Retry,
}

pub enum Update {
    Snapshot(Arc<Snapshot>),
    Settled(u64),
    Event(Event),
    Link(Link),
    Latency(Option<u64>),
    Failed(String),
    Expired,
}

enum End {
    Stopped,
    Expired,
    Reconnect,
    Lost,
}

type Load = AbortOnDropHandle<Result<Snapshot, Fault>>;

struct Engine {
    auth: Auth,
    commands: UnboundedReceiver<Command>,
    updates: UnboundedSender<Update>,
    network: watch::Receiver<()>,
    renewed: watch::Receiver<()>,
    state: Option<Arc<Snapshot>>,
    link: Link,
    attempts: u32,
    asked: u64,
}

pub fn start(auth: Auth) -> (UnboundedSender<Command>, UnboundedReceiver<Update>) {
    let (sender, commands) = unbounded_channel();
    let (updates, receiver) = unbounded_channel();
    let engine = Engine {
        renewed: auth.renewals(),
        auth,
        commands,
        updates,
        network: net::watch_network(),
        state: None,
        link: Link::Ready,
        attempts: 0,
        asked: 0,
    };
    net::spawn(engine.run());
    (sender, receiver)
}

async fn finished<T>(task: &mut Option<AbortOnDropHandle<T>>) -> Option<T> {
    match task {
        Some(handle) => {
            let result = handle.await.ok();
            *task = None;
            result
        }
        None => std::future::pending().await,
    }
}

async fn due(at: Option<Instant>) {
    match at {
        Some(at) => sleep_until(at).await,
        None => std::future::pending().await,
    }
}

fn keep_newest(entries: &mut HashMap<Id, Presence>, id: Id, next: Presence) {
    let entry = entries.entry(id).or_insert(next);
    if next.version > entry.version {
        *entry = next;
    }
}

impl Engine {
    async fn run(mut self) {
        loop {
            match self.session().await {
                End::Stopped => return,
                End::Expired => return self.send(Update::Expired),
                End::Reconnect => {}
                End::Lost => {
                    if !self.wait().await {
                        return;
                    }
                }
            }
        }
    }

    fn send(&self, update: Update) {
        let _ = self.updates.send(update);
    }

    fn set_link(&mut self, link: Link) {
        if self.link != link {
            self.link = link;
            self.send(Update::Link(link));
        }
    }

    fn publish(&self) {
        if let Some(state) = &self.state {
            self.send(Update::Snapshot(state.clone()))
        }
    }

    fn load(&self) -> Load {
        let auth = self.auth.clone();
        AbortOnDropHandle::new(tokio::spawn(async move {
            auth.call(Method::GET, "bootstrap", None).await
        }))
    }

    fn deliver(&mut self, event: Event) -> bool {
        let Some(state) = &mut self.state else {
            return true;
        };
        match Arc::make_mut(state).apply(&event) {
            Applied::Stale => false,
            Applied::Gap => true,
            Applied::Fresh { reload } => {
                self.send(Update::Event(event));
                self.publish();
                reload
            }
        }
    }

    async fn session(&mut self) -> End {
        let (sender, mut frames) = unbounded_channel();
        let auth = self.auth.clone();
        let _socket =
            AbortOnDropHandle::new(tokio::spawn(async move { auth.socket(sender).await }));
        let mut open = false;
        let mut subscribed = false;
        let mut again = false;
        let mut serving = self.asked;
        let mut queue = Vec::new();
        let mut seen = HashMap::new();
        let mut load = Some(self.load());
        let mut retry = None;
        let mut health = tokio::time::interval(HEALTH);
        let mut check = None;
        health.reset();
        loop {
            tokio::select! {
                frame = frames.recv() => match frame {
                    None => return End::Stopped,
                    Some(Frame::Open) => {
                        open = true;
                        if self.link == Link::Ready {
                            self.attempts = 0;
                        }
                        again = true;
                    }
                    Some(Frame::Closed { unauthorized: true }) => {
                        let expired = matches!(self.load().await, Ok(Err(Fault { status: 401, .. })));
                        return if expired { End::Expired } else { End::Lost };
                    }
                    Some(Frame::Closed { .. }) => return End::Lost,
                    Some(Frame::Event(event)) if load.is_some() => queue.push(event),
                    Some(Frame::Event(event)) => again |= self.deliver(event),
                    Some(Frame::Presence(id, next)) if load.is_some() => {
                        keep_newest(&mut seen, id, next)
                    }
                    Some(Frame::Presence(id, next)) => {
                        if let Some(state) = &mut self.state
                            && Arc::make_mut(state).see(id, next)
                        {
                            self.publish();
                        }
                    }
                    Some(Frame::Latency(ms)) => self.send(Update::Latency(ms)),
                },
                result = finished(&mut load) => {
                    match result.unwrap_or_else(|| Err(Fault::network())) {
                        Ok(mut next) => {
                            if subscribed {
                                let known = self.state.iter().flat_map(|state| &state.presence);
                                for (id, entry) in known.map(|(id, entry)| (*id, *entry)).chain(seen.drain()) {
                                    next.see(id, entry);
                                }
                            } else {
                                next.presence.clear();
                            }
                            self.state = Some(Arc::new(next));
                            if subscribed {
                                self.attempts = 0;
                                self.set_link(Link::Ready);
                            }
                        }
                        Err(Fault { status: 401, .. }) => return End::Expired,
                        Err(fault) => {
                            if self.state.is_none() {
                                self.send(Update::Failed(fault.message));
                            }
                            if open {
                                self.set_link(self.link.checked(Ok(()), self.attempts));
                                retry = Some(Instant::now() + RETRY);
                            }
                        }
                    }
                    self.publish();
                    for event in std::mem::take(&mut queue) {
                        again |= self.deliver(event);
                    }
                    self.send(Update::Settled(serving));
                },
                _ = due(retry) => {
                    retry = None;
                    again = true;
                }
                command = self.commands.recv() => match command {
                    None => return End::Stopped,
                    Some(Command::Refresh(ticket)) => {
                        self.asked = ticket;
                        again = true;
                    }
                    Some(Command::Retry) => return End::Reconnect,
                },
                Ok(()) = self.renewed.changed() => return End::Reconnect,
                Ok(()) = self.network.changed() => {
                    if !net::online() {
                        self.set_link(Link::Down(Issue::Offline));
                        return End::Lost;
                    }
                }
                _ = health.tick(), if open && self.link == Link::Ready && check.is_none() => {
                    check = Some(AbortOnDropHandle::new(tokio::spawn(net::check_connection())));
                }
                status = finished(&mut check) => {
                    if let Some(Err(issue @ (Issue::Maintenance | Issue::Unavailable))) = status {
                        self.set_link(Link::Down(issue));
                        return End::Reconnect;
                    }
                }
            }
            if again && load.is_none() {
                again = false;
                subscribed = open;
                serving = self.asked;
                retry = None;
                load = Some(self.load());
            }
        }
    }

    async fn wait(&mut self) -> bool {
        self.send(Update::Latency(None));
        if let Some(state) = &mut self.state
            && !state.presence.is_empty()
        {
            Arc::make_mut(state).presence.clear();
            self.publish();
        }
        if self.link == Link::Ready {
            self.set_link(Link::Reconnecting);
        }
        let delay = Duration::from_secs(1 << self.attempts.min(5)).min(Duration::from_secs(30));
        self.attempts += 1;
        let at = Instant::now() + delay;
        let mut check = Some(AbortOnDropHandle::new(
            tokio::spawn(net::check_connection()),
        ));
        loop {
            tokio::select! {
                _ = sleep_until(at) => return true,
                status = finished(&mut check) => {
                    let status = status.unwrap_or(Err(Issue::Unreachable));
                    self.set_link(self.link.checked(status, self.attempts));
                }
                command = self.commands.recv() => match command {
                    None => return false,
                    Some(Command::Refresh(ticket)) => {
                        self.asked = ticket;
                        self.send(Update::Settled(ticket));
                    }
                    Some(Command::Retry) => return true,
                },
                Ok(()) = self.network.changed() => {
                    if net::online() {
                        return true;
                    }
                    self.set_link(Link::Down(Issue::Offline));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_server_problem_stays_visible_until_recovery() {
        use Issue::*;
        let down = Link::Down;
        for (link, status, attempts, expected) in [
            (Link::Ready, Ok(()), 1, Link::Reconnecting),
            (Link::Reconnecting, Err(Unreachable), 1, Link::Reconnecting),
            (Link::Reconnecting, Err(Unreachable), 2, down(Unreachable)),
            (Link::Reconnecting, Err(Offline), 1, down(Offline)),
            (down(Offline), Ok(()), 1, Link::Reconnecting),
            (down(Maintenance), Ok(()), 3, down(Maintenance)),
            (down(Maintenance), Err(Offline), 3, down(Maintenance)),
            (down(Maintenance), Err(Unavailable), 3, down(Unavailable)),
        ] {
            assert_eq!(link.checked(status, attempts), expected);
        }
    }

    #[test]
    fn presence_received_while_loading_keeps_the_newest_frame() {
        let mut seen = HashMap::new();
        for (online, version) in [(true, 4), (false, 6), (true, 5)] {
            let version = Id(version);
            keep_newest(&mut seen, Id(1), Presence { online, version });
        }
        assert!(!seen[&Id(1)].online);
    }
}
