use livekit::{
    prelude::Room,
    webrtc::stats::{OutboundRtpStats, QualityLimitationReason, RtcStats},
};
use serde::Serialize;
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

/// Sender-side view of the published screen video, refreshed about once a second.
#[derive(Clone, Default, Serialize)]
pub struct Report {
    pub packet_wait_ms: f64,
    pub available_bps: u32,
    pub video_bps: u32,
    pub round_trip_ms: f64,
    pub fraction_lost: f64,
    /// Frames per second the capture loop hands to WebRTC, before any encoder drops them.
    pub source_fps: f64,
    /// One entry per simulcast layer, lowest resolution first.
    pub layers: Vec<Layer>,
}

/// Rates and counters for one simulcast layer since the previous report.
#[derive(Clone, Default, Serialize)]
pub struct Layer {
    pub rid: String,
    pub active: bool,
    pub width: u32,
    pub height: u32,
    pub encoded_fps: f64,
    pub target_bps: u32,
    pub sent_bps: u32,
    /// Why WebRTC is currently holding this layer below its configured quality.
    pub limitation: &'static str,
    pub cpu_limited_ms: f64,
    pub bandwidth_limited_ms: f64,
    pub encode_ms: f64,
    pub qp: f64,
    pub key_frames: u32,
    pub pli: u32,
    pub nack: u32,
    pub huge_frames: u32,
    pub encoder: String,
}

#[derive(Clone, Copy)]
struct Sample {
    timestamp: i64,
    packets: u64,
    bytes: u64,
    packet_wait_seconds: f64,
    frames: u32,
    encode_seconds: f64,
    qp: u64,
    key_frames: u32,
    pli: u32,
    nack: u32,
    huge_frames: u32,
    cpu_limited_seconds: f64,
    bandwidth_limited_seconds: f64,
}

impl Sample {
    fn of(send: &OutboundRtpStats) -> Self {
        let limited = |reason: &str| {
            send.outbound
                .quality_limitation_durations
                .get(reason)
                .copied()
                .unwrap_or_default()
        };
        Self {
            timestamp: send.rtc.timestamp,
            packets: send.sent.packets_sent,
            bytes: send.sent.bytes_sent,
            packet_wait_seconds: send.outbound.total_packet_send_delay,
            frames: send.outbound.frames_encoded,
            encode_seconds: send.outbound.total_encode_time,
            qp: send.outbound.qp_sum,
            key_frames: send.outbound.key_frames_encoded,
            pli: send.outbound.pli_count,
            nack: send.outbound.nack_count,
            huge_frames: send.outbound.huge_frames_sent,
            cpu_limited_seconds: limited("cpu"),
            bandwidth_limited_seconds: limited("bandwidth"),
        }
    }
}

fn limitation(reason: QualityLimitationReason) -> &'static str {
    match reason {
        QualityLimitationReason::None => "none",
        QualityLimitationReason::Cpu => "cpu",
        QualityLimitationReason::Bandwidth => "bandwidth",
        QualityLimitationReason::Other => "other",
    }
}

fn layer(send: &OutboundRtpStats, now: &Sample, last: Option<&Sample>) -> Layer {
    let mut layer = Layer {
        rid: send.outbound.rid.clone(),
        active: send.outbound.active,
        width: send.outbound.frame_width,
        height: send.outbound.frame_height,
        target_bps: send.outbound.target_bitrate as u32,
        limitation: limitation(send.outbound.quality_limitation_reason),
        encoder: send.outbound.encoder_implementation.clone(),
        ..Layer::default()
    };
    let Some(last) = last else {
        return layer;
    };
    let elapsed = (now.timestamp - last.timestamp) as f64 / 1_000_000.0;
    if elapsed <= 0.0 {
        return layer;
    }
    let frames = now.frames.saturating_sub(last.frames);
    layer.encoded_fps = f64::from(frames) / elapsed;
    layer.sent_bps = (8.0 * now.bytes.saturating_sub(last.bytes) as f64 / elapsed) as u32;
    layer.cpu_limited_ms = (now.cpu_limited_seconds - last.cpu_limited_seconds).max(0.0) * 1000.0;
    layer.bandwidth_limited_ms =
        (now.bandwidth_limited_seconds - last.bandwidth_limited_seconds).max(0.0) * 1000.0;
    if frames > 0 {
        layer.encode_ms =
            (now.encode_seconds - last.encode_seconds).max(0.0) * 1000.0 / f64::from(frames);
        layer.qp = now.qp.saturating_sub(last.qp) as f64 / f64::from(frames);
    }
    layer.key_frames = now.key_frames.saturating_sub(last.key_frames);
    layer.pli = now.pli.saturating_sub(last.pli);
    layer.nack = now.nack.saturating_sub(last.nack);
    layer.huge_frames = now.huge_frames.saturating_sub(last.huge_frames);
    layer
}

pub(super) fn observe(room: Arc<Room>, cancel: CancellationToken) -> watch::Receiver<Report> {
    let (reports, receiver) = watch::channel(Report::default());
    tauri::async_runtime::spawn(async move {
        let mut previous: HashMap<u32, Sample> = HashMap::new();
        loop {
            let stats = tokio::select! {
                _ = cancel.cancelled() => break,
                stats = tokio::time::timeout(Duration::from_secs(1), room.get_stats()) => stats,
            };
            if let Ok(Ok(stats)) = stats {
                let reports_in = stats.publisher_stats;
                let video: Vec<&OutboundRtpStats> = reports_in
                    .iter()
                    .filter_map(|stat| match stat {
                        RtcStats::OutboundRtp(send) if send.stream.kind == "video" => Some(send),
                        _ => None,
                    })
                    .collect();
                if let Some(send) = video.iter().find(|send| send.sent.packets_sent > 0) {
                    let mut report = Report::default();
                    let pair_id = reports_in.iter().find_map(|stat| match stat {
                        RtcStats::Transport(t) if t.rtc.id == send.stream.transport_id => {
                            Some(t.transport.selected_candidate_pair_id.as_str())
                        }
                        _ => None,
                    });
                    for stat in &reports_in {
                        match stat {
                            RtcStats::CandidatePair(pair)
                                if Some(pair.rtc.id.as_str()) == pair_id =>
                            {
                                report.available_bps =
                                    pair.candidate_pair.available_outgoing_bitrate as u32;
                                report.round_trip_ms =
                                    pair.candidate_pair.current_round_trip_time * 1000.0;
                            }
                            RtcStats::RemoteInboundRtp(remote)
                                if video
                                    .iter()
                                    .any(|send| send.rtc.id == remote.remote_inbound.local_id) =>
                            {
                                report.fraction_lost = report
                                    .fraction_lost
                                    .max(remote.remote_inbound.fraction_lost);
                            }
                            RtcStats::MediaSource(source) if source.source.kind == "video" => {
                                report.source_fps = source.video.frames_per_second;
                            }
                            _ => {}
                        }
                    }
                    let (mut packets, mut packet_wait_seconds) = (0u64, 0f64);
                    let mut current = HashMap::new();
                    for send in &video {
                        let now = Sample::of(send);
                        let last = previous.get(&send.stream.ssrc);
                        let layer = layer(send, &now, last);
                        if let Some(last) = last {
                            packets += now.packets.saturating_sub(last.packets);
                            packet_wait_seconds +=
                                (now.packet_wait_seconds - last.packet_wait_seconds).max(0.0);
                        }
                        report.video_bps = report.video_bps.saturating_add(layer.sent_bps);
                        report.layers.push(layer);
                        current.insert(send.stream.ssrc, now);
                    }
                    if packets > 0 {
                        report.packet_wait_ms = packet_wait_seconds * 1000.0 / packets as f64;
                    }
                    report
                        .layers
                        .sort_by_key(|layer| (layer.width, layer.rid.clone()));
                    previous = current;
                    reports.send_replace(report);
                }
            }
            tokio::select! {
                _ = cancel.cancelled() => break,
                _ = tokio::time::sleep(Duration::from_millis(750)) => {}
            }
        }
    });
    receiver
}
