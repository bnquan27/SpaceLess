import type { Room, Track } from 'livekit-client';

const isH264High = (fmtp: string | undefined) =>
  /(?:^|;\s*)packetization-mode=1(?:;|$)/i.test(fmtp ?? '')
  && /(?:^|;\s*)profile-level-id=6400[0-9a-f]{2}(?:;|$)/i.test(fmtp ?? '');

export function screenShareH264Preference(room: Room) {
  const hardwareCodecs = new WeakMap<MediaStreamTrack, RTCRtpCodec[]>();

  function serverSupportsHighProfile() {
    const sdp = room.engine.pcManager?.publisher.getRemoteDescription()?.sdp;
    return sdp !== undefined && Array.from(sdp.matchAll(/^a=fmtp:\d+ ([^\r\n]+)/gm))
      .some(([, fmtp]) => isH264High(fmtp));
  }

  async function prepare(track: MediaStreamTrack, profile: { width: number; height: number; frameRate: number; bitrate: number }) {
    const { width = profile.width, height = profile.height } = track.getSettings();
    if (!navigator.mediaCapabilities?.encodingInfo) return;
    try {
      if (!serverSupportsHighProfile()) return;

      const sending = RTCRtpSender.getCapabilities?.('video')?.codecs ?? [];
      const receiving = RTCRtpReceiver.getCapabilities?.('video')?.codecs ?? [];
      const high = sending.find(codec =>
        codec.mimeType.toLowerCase() === 'video/h264' && isH264High(codec.sdpFmtpLine),
      );
      if (!high?.sdpFmtpLine) return;

      const support = await navigator.mediaCapabilities.encodingInfo({
        type: 'webrtc',
        video: { contentType: 'video/H264;' + high.sdpFmtpLine, width, height, bitrate: profile.bitrate, framerate: profile.frameRate },
      });
      if (support.supported && support.powerEfficient) {
        hardwareCodecs.set(track, [
          high,
          ...receiving.filter(codec => codec.mimeType.toLowerCase() === 'video/rtx'),
        ]);
      }
    } catch {
      // A failed capability probe leaves the browser's default codecs available.
    }
  }

  function configure(sender: RTCRtpSender, localTrack: Track) {
    const codecs = hardwareCodecs.get(localTrack.mediaStreamTrack);
    if (!codecs || !('codec' in localTrack) || localTrack.codec !== 'h264') return;

    try {
      if (!serverSupportsHighProfile()) return;
      const transceiver = room.engine.pcManager?.publisher.getTransceivers()
        .find(candidate => candidate.sender === sender);
      transceiver?.setCodecPreferences?.(codecs);
    } catch {
      // A rejected preference leaves the transceiver on its negotiated defaults.
    }
  }

  room.localParticipant.on('localSenderCreated', configure);
  return {
    prepare,
    dispose: () => room.localParticipant.off('localSenderCreated', configure),
  };
}
