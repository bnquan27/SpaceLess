import type { LocalVideoTrack } from 'livekit-client';

type OutboundVideo = RTCOutboundRtpStreamStats & { totalPacketSendDelay?: number };

export function keepScreenShareResponsive(track: LocalVideoTrack, topFrameRate: number) {
  let sender: RTCRtpSender | undefined;
  let previous: OutboundVideo | undefined;
  let slowSamples = 0;
  let clearSamples = 0;
  let limited = false;

  const sample = async () => {
    const current = track.sender;
    if (!current) return;
    const encoding = current.getParameters().encodings.find(layer => (layer.scaleResolutionDownBy ?? 1) === 1);
    if (current !== sender) {
      sender = current;
      previous = undefined;
      limited = encoding?.maxFramerate === 30;
      slowSamples = 0;
      clearSamples = 0;
    }
    if (!encoding) return;

    const report = await current.getStats();
    if (track.sender !== current || track.mediaStreamTrack.readyState !== 'live') return;
    const outbound = [...report.values()].find((row): row is OutboundVideo =>
      row.type === 'outbound-rtp' && row.kind === 'video' && row.rid === encoding.rid
        && typeof row.packetsSent === 'number' && typeof row.totalPacketSendDelay === 'number');
    const prior = previous;
    previous = outbound;
    if (!outbound || !prior || outbound.id !== prior.id || encoding.active === false) {
      slowSamples = 0;
      clearSamples = 0;
      return;
    }
    const packets = (outbound.packetsSent ?? 0) - (prior.packetsSent ?? 0);
    const delay = ((outbound.totalPacketSendDelay ?? 0) - (prior.totalPacketSendDelay ?? 0)) * 1000;
    if (packets <= 0 || delay < 0) return;

    // Packet send delay measures time queued on this machine, before the LiveKit round trip.
    const delayMs = delay / packets;
    slowSamples = delayMs >= 120 ? slowSamples + 1 : 0;
    const frames = (outbound.framesEncoded ?? 0) - (prior.framesEncoded ?? 0);
    const qp = outbound.qpSum !== undefined && prior.qpSum !== undefined && frames > 0
      ? (outbound.qpSum - prior.qpSum) / frames : undefined;
    // Avoid retrying 60 fps while the encoder is still heavily compressing a 30 fps scene.
    clearSamples = delayMs < 55 && (qp === undefined || qp <= 43) ? clearSamples + 1 : 0;
    const limit = limited ? clearSamples < 10 : slowSamples >= 2 || delayMs >= 300;
    if (limit === limited) return;

    const parameters = current.getParameters();
    const top = parameters.encodings.find(layer => layer.rid === encoding.rid);
    if (!top || top.active === false) return;
    top.maxFramerate = limit ? 30 : topFrameRate;
    await current.setParameters(parameters);
    limited = limit;
    slowSamples = 0;
    clearSamples = 0;
  };

  const poll = async () => {
    if (track.mediaStreamTrack.readyState !== 'live' || !track.sender) return;
    try {
      await sample();
    } catch {
      // A concurrent LiveKit sender update can invalidate the parameters. Retry on the next sample.
    }
    window.setTimeout(() => { void poll(); }, 1000);
  };
  window.setTimeout(() => { void poll(); }, 1000);
}
