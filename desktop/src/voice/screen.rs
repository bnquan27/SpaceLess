use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::{Duration, Instant},
};

use futures_util::StreamExt;
use gpui::RenderImage;
use image::{Frame, RgbaImage};
use livekit::{
    prelude::*,
    webrtc::{
        prelude::VideoBuffer, video_frame::VideoFormatType, video_stream::native::NativeVideoStream,
    },
};
use tokio::sync::Notify;

const LARGEST: u32 = 4096;
const CHECK: Duration = Duration::from_millis(500);

#[derive(Default)]
pub struct Screen {
    next: Mutex<Option<Arc<RenderImage>>>,
    shown: AtomicU64,
    pub fresh: Notify,
}

impl Screen {
    pub fn take(&self) -> Option<Arc<RenderImage>> {
        self.next.lock().unwrap().take()
    }

    pub fn show_at(&self, width: u32, height: u32) {
        self.shown
            .store((width as u64) << 32 | height as u64, Relaxed)
    }

    pub fn shown(&self) -> bool {
        self.shown.load(Relaxed) != 0
    }

    pub fn draw(&self, buffer: &dyn VideoBuffer) {
        let (w, h) = (buffer.width(), buffer.height());
        if w == 0 || h == 0 || w > LARGEST || h > LARGEST {
            return;
        }
        let mut pixels = RgbaImage::new(w, h);
        let stride = w * 4;
        buffer.to_argb(
            VideoFormatType::ARGB,
            pixels.as_mut(),
            stride,
            w as i32,
            h as i32,
        );
        let image = RenderImage::new([Frame::new(pixels)]);
        *self.next.lock().unwrap() = Some(Arc::new(image));
        self.fresh.notify_one()
    }

    pub async fn receive(self: Arc<Self>, track: RemoteVideoTrack, from: RemoteTrackPublication) {
        let mut frames = NativeVideoStream::new(track.rtc_track());
        let mut asked = None;
        let mut checked: Option<Instant> = None;
        let mut tick = tokio::time::interval(CHECK);
        loop {
            let frame = tokio::select! {
                frame = frames.next() => match frame {
                    Some(frame) => Some(frame),
                    None => return,
                },
                _ = tick.tick() => None,
            };
            if checked.is_none_or(|at| at.elapsed() >= CHECK) {
                checked = Some(Instant::now());
                let size = self.shown.load(Relaxed);
                if asked != Some(size) {
                    from.set_enabled(size != 0);
                    if size != 0 {
                        from.update_video_dimensions(TrackDimension(
                            (size >> 32) as u32,
                            size as u32,
                        ))
                    }
                    asked = Some(size)
                }
            }
            if let Some(frame) = frame
                && self.shown()
            {
                let buffer = frame.buffer;
                let screen = self.clone();
                let _ = tokio::task::spawn_blocking(move || screen.draw(buffer.as_ref())).await;
            }
        }
    }
}
