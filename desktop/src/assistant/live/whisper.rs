use serde_json::Value;
use std::collections::VecDeque;
use std::time::{Duration, Instant};

const SECOND: usize = 32_000;

#[derive(Default)]
struct Clip {
    pcm: VecDeque<u8>,
    active: bool,
}

impl Clip {
    fn push(&mut self, bytes: &[u8]) {
        self.pcm.extend(bytes);
        if !self.active {
            self.pcm.drain(..self.pcm.len().saturating_sub(SECOND));
        } else if self.pcm.len() > 10 * SECOND {
            *self = Self::default();
        }
    }

    fn finish(&mut self) -> Option<Vec<u8>> {
        let clip = std::mem::take(self);
        (clip.active && !clip.pcm.is_empty()).then(|| clip.pcm.into())
    }
}

pub struct Trial {
    clip: Clip,
    token: String,
    endpoint: url::Url,
    client: reqwest::Client,
    request: Option<tokio::task::JoinHandle<()>>,
}

impl Trial {
    pub fn from_env() -> Option<Self> {
        let token = std::env::var("MOCHI_TRIAL_TOKEN").ok()?;
        let mut endpoint = url::Url::parse(&std::env::var("MOCHI_TRIAL_URL").ok()?).ok()?;
        if endpoint.scheme() != "https"
            || !endpoint.host_str()?.ends_with(".whgaming200.workers.dev")
            || token.len() != 64
            || !token.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return None;
        }
        endpoint.set_path("/mochi/transcribe");
        endpoint.set_query(None);
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .ok()?;
        Some(Self {
            clip: Clip::default(),
            token,
            endpoint,
            client,
            request: None,
        })
    }

    pub fn reset(&mut self) {
        self.clip = Clip::default();
        if let Some(task) = self.request.take() {
            task.abort();
        }
    }

    pub fn audio(&mut self, bytes: &[u8]) {
        self.clip.push(bytes);
    }

    pub fn event(&mut self, frame: &Value) {
        match frame["voiceActivity"]["type"].as_str() {
            Some("ACTIVITY_START") => self.clip.active = true,
            Some("ACTIVITY_END") => {
                let Some(audio) = self.clip.finish() else {
                    return;
                };
                if self
                    .request
                    .as_ref()
                    .is_some_and(|task| !task.is_finished())
                {
                    return;
                }
                let request = self
                    .client
                    .post(self.endpoint.clone())
                    .bearer_auth(&self.token)
                    .header("content-type", "audio/pcm;rate=16000")
                    .body(audio);
                self.request = Some(tokio::spawn(async move {
                    let start = Instant::now();
                    let result = async {
                        let response = request.send().await.ok()?.error_for_status().ok()?;
                        let value: Value = response.json().await.ok()?;
                        Some(value["text"].as_str()?.split_whitespace().count())
                    }
                    .await;
                    eprintln!(
                        "Mochi Whisper trial: {:?} words in {:?}",
                        result,
                        start.elapsed()
                    );
                }));
            }
            _ => {}
        }
    }
}

impl Drop for Trial {
    fn drop(&mut self) {
        self.reset();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_preroll_and_drops_overlong_or_unpaired_audio() {
        let mut clip = Clip::default();
        clip.push(&vec![0; SECOND * 2]);
        assert_eq!(clip.pcm.len(), SECOND);
        clip.active = true;
        clip.push(&[1, 2]);
        assert_eq!(&clip.finish().unwrap()[SECOND..], &[1, 2]);
        assert!(clip.finish().is_none());
        clip.active = true;
        clip.push(&vec![0; SECOND * 10 + 2]);
        assert!(clip.finish().is_none());
    }
}
