import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize, MonitorOff, Volume2, VolumeX } from "lucide-react";
import type { RemoteAudioTrack } from "livekit-client";
import type { ScreenShareSession } from "./types";

function ShareVolume({ track }: { track: RemoteAudioTrack }) {
  const [volume, setVolume] = useState(() => Math.round(track.getVolume() * 100));
  const audible = useRef(volume || 100);
  useEffect(() => {
    const current = Math.round(track.getVolume() * 100);
    setVolume(current);
    audible.current = current || 100;
  }, [track]);
  const change = (value: number) => {
    track.setVolume(value / 100);
    setVolume(value);
    if (value > 0) audible.current = value;
  };
  return <div className="flex items-center gap-1">
    <button type="button" aria-label="Tắt tiếng livestream" aria-pressed={volume === 0}
      title={volume ? "Tắt tiếng livestream" : "Bật tiếng livestream"}
      className="workspace-icon-button rounded-md hover:bg-white/10" onClick={() => change(volume ? 0 : audible.current)}>
      {volume ? <Volume2 size={16} /> : <VolumeX size={16} />}
    </button>
    <input type="range" min={0} max={100} value={volume} aria-label="Âm lượng livestream" aria-valuetext={`${volume}%`}
      className="w-16 accent-ui-accent sm:w-24" onChange={event => change(event.target.valueAsNumber)} />
  </div>;
}

export function ShareVideo({ share, compact = false, thumbnail = false, fillAvailableHeight = false, onOpen, onStop }: {
  share: ScreenShareSession;
  compact?: boolean;
  thumbnail?: boolean;
  fillAvailableHeight?: boolean;
  onOpen?: () => void;
  onStop?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [windowExpanded, setWindowExpanded] = useState(false);
  const [notice, setNotice] = useState("");
  const expanded = fullscreen || windowExpanded;
  const { stream, videoTrack, isLocal } = share;
  const preferFullHd = !isLocal && !thumbnail && (!compact || expanded);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    if (videoTrack) videoTrack.attach(video);
    else video.srcObject = stream;
    void video.play().catch(() => { if (!cancelled) setNotice("Bấm vào video để phát."); });
    return () => { cancelled = true; videoTrack?.detach(video); video.srcObject = null; };
  }, [stream, videoTrack]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !preferFullHd || !videoTrack || !("observeElementInfo" in videoTrack) || !videoTrack.isAdaptiveStream) return;
    // The real attachment reports visibility. This entry only raises the requested size.
    const sizePreference = {
      element: video,
      width: () => 1920,
      height: () => 1080,
      visible: false,
      pictureInPicture: false,
      visibilityChangedAt: undefined,
      observe() {},
      stopObserving() {},
    };
    videoTrack.observeElementInfo(sizePreference);
    return () => videoTrack.stopObservingElementInfo(sizePreference);
  }, [stream, videoTrack, preferFullHd]);
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  useEffect(() => {
    if (!windowExpanded) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setWindowExpanded(false); };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [windowExpanded]);

  const toggleFullscreen = async () => {
    if (windowExpanded) { setWindowExpanded(false); return; }
    try {
      if (document.fullscreenElement === frameRef.current) await document.exitFullscreen();
      else await frameRef.current?.requestFullscreen();
    } catch { setWindowExpanded(true); }
  };

  const bounded = expanded || fillAvailableHeight;
  return <div ref={frameRef} data-user-popup-host className={`flex w-full flex-col overflow-hidden border border-white/15 bg-black ${bounded ? "h-full min-h-0" : ""} ${windowExpanded ? "fixed inset-0 z-[110]" : "relative rounded-xl"}`}>
    <video ref={videoRef} autoPlay playsInline muted={thumbnail || share.isLocal} aria-label={`Màn hình chia sẻ của ${share.owner}`}
      onClick={() => { void videoRef.current?.play(); onOpen?.(); }}
      onPlaying={() => setNotice("")}
      className={`w-full bg-black object-contain ${bounded ? "h-0 min-h-0 flex-1" : thumbnail ? "aspect-video" : compact ? "aspect-video max-h-40 cursor-pointer" : "aspect-video max-h-[65dvh]"}`} />
    {!thumbnail && <div className="flex shrink-0 items-center justify-between gap-2 bg-ui-panel px-3 py-2 text-xs text-ui-ink">
      <button type="button" data-user-target data-person-id={share.participantId} data-person-name={share.owner} aria-label={`Xem hồ sơ ${share.owner}`} className="min-w-0 truncate rounded text-left hover:underline focus-visible:outline-2 focus-visible:outline-ui-accent">{share.isLocal ? "Màn hình của bạn · Xem trên máy" : `${share.owner} · Trực tiếp`}</button>
      <div className="flex shrink-0 items-center gap-1">
        {!isLocal && share.audioTrack && <ShareVolume track={share.audioTrack} />}
        <button aria-label={expanded ? "Thu nhỏ màn hình" : "Toàn màn hình"} onClick={toggleFullscreen} className="workspace-icon-button rounded-md hover:bg-white/10">{expanded ? <Minimize size={16}/> : <Maximize size={16}/>}</button>
        {onStop && <button aria-label="Dừng chia sẻ màn hình" onClick={onStop} className="workspace-icon-button rounded-md text-[#ffa8b5] hover:bg-white/10"><MonitorOff size={16}/></button>}
      </div>
    </div>}
    {!thumbnail && notice && <button className="bg-ui-panel px-3 pb-2 text-left text-xs text-ui-accent" onClick={() => { void videoRef.current?.play(); setNotice(""); }}>{notice}</button>}
  </div>;
}
