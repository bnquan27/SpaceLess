import { useEffect, useRef, useState } from "react";
import type { LocalVideoTrack, RemoteVideoTrack } from "livekit-client";

export function CameraVideo({ track, name, isLocal }: { track: LocalVideoTrack | RemoteVideoTrack; name: string; isLocal: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let disposed = false;
    track.attach(element);
    void element.play().catch(() => { if (!disposed) setPaused(true); });
    return () => { disposed = true; track.detach(element); element.srcObject = null; };
  }, [track]);
  return <div className="relative mb-4 aspect-video w-full overflow-hidden rounded-xl bg-black">
    <video ref={video} autoPlay playsInline muted aria-label={`Camera của ${name}`} onPlaying={() => setPaused(false)} className={`h-full w-full object-cover ${isLocal ? "-scale-x-100" : ""}`} />
    {paused && <button onClick={() => { void video.current?.play(); }} className="absolute inset-0 bg-black/60 text-sm text-white">Phát camera của {name}</button>}
  </div>;
}
