use livekit::{prelude::Room, webrtc::stats::RtcStats};
use serde::Serialize;
use std::{sync::Arc, time::Duration};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

#[derive(Clone, Default, Serialize)]
pub struct Report {
    pub packet_wait_ms: f64,
    pub available_bps: u32,
    pub video_bps: u32,
    pub round_trip_ms: f64,
    pub fraction_lost: f64,
}

struct Sample {
    timestamp: i64,
    packets: u64,
    bytes: u64,
    packet_wait_seconds: f64,
}

pub(super) fn observe(room: Arc<Room>, cancel: CancellationToken) -> watch::Receiver<Report> {
    let (reports, receiver) = watch::channel(Report::default());
    tauri::async_runtime::spawn(async move {
        let mut previous: Option<Sample> = None;
        loop {
            let stats = tokio::select! {
                _ = cancel.cancelled() => break,
                stats = tokio::time::timeout(Duration::from_secs(1), room.get_stats()) => stats,
            };
            if let Ok(Ok(stats)) = stats {
                let reports_in = stats.publisher_stats;
                if let Some(send) = reports_in.iter().find_map(|stat| match stat {
                    RtcStats::OutboundRtp(send)
                        if send.stream.kind == "video" && send.sent.packets_sent > 0 =>
                    {
                        Some(send)
                    }
                    _ => None,
                }) {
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
                                if remote.remote_inbound.local_id == send.rtc.id =>
                            {
                                report.fraction_lost = remote.remote_inbound.fraction_lost;
                            }
                            _ => {}
                        }
                    }
                    let now = Sample {
                        timestamp: send.rtc.timestamp,
                        packets: send.sent.packets_sent,
                        bytes: send.sent.bytes_sent,
                        packet_wait_seconds: send.outbound.total_packet_send_delay,
                    };
                    if let Some(last) = previous.as_ref() {
                        let packets = now.packets.saturating_sub(last.packets);
                        let elapsed = (now.timestamp - last.timestamp) as f64 / 1_000_000.0;
                        if packets > 0 && elapsed > 0.0 {
                            report.video_bps = (8.0 * now.bytes.saturating_sub(last.bytes) as f64
                                / elapsed) as u32;
                            report.packet_wait_ms =
                                (now.packet_wait_seconds - last.packet_wait_seconds).max(0.0)
                                    * 1000.0
                                    / packets as f64;
                        }
                    }
                    previous = Some(now);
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
