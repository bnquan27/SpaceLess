import { invoke } from "@tauri-apps/api/core";

export type CaptureSource = { id: string; name: string; kind: "window" | "monitor" };

export const screenShareProfiles = {
  sd: { label: "SD", width: 1280, height: 720, frameRate: 30, bitrate: 2_000_000 },
  hd: { label: "HD", width: 1920, height: 1080, frameRate: 60, bitrate: 8_000_000 },
} as const;

export type ScreenShareQuality = keyof typeof screenShareProfiles;

export async function captureDisplay(quality: ScreenShareQuality, signal: AbortSignal): Promise<MediaStream> {
  signal.throwIfAborted();
  const profile = screenShareProfiles[quality];
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      width: { max: profile.width },
      height: { max: profile.height },
      frameRate: { ideal: profile.frameRate, max: profile.frameRate },
    },
    audio: false,
  });
  try {
    signal.throwIfAborted();
    const video = stream.getVideoTracks()[0];
    if (!video || video.readyState !== "live") throw new Error("Không lấy được hình ảnh từ nguồn đã chọn.");
    video.contentHint = "detail";
    return stream;
  } catch (error) {
    stream.getTracks().forEach(track => track.stop());
    throw error;
  }
}

export async function screenSources(): Promise<CaptureSource[]> {
  const result: unknown = await invoke("screen_capture_sources");
  if (!Array.isArray(result)) throw new Error("Danh sách nguồn chia sẻ không hợp lệ.");
  return result.map((source: unknown) => {
    if (!source || typeof source !== "object" || !("id" in source) || typeof source.id !== "string" || !("name" in source) || typeof source.name !== "string" || !("kind" in source) || (source.kind !== "window" && source.kind !== "monitor")) throw new Error("Nguồn chia sẻ không hợp lệ.");
    return { id: source.id, name: source.name, kind: source.kind };
  });
}

async function imageBlob(command: string, args: Record<string, string | number>): Promise<Blob> {
  const bytes: unknown = await invoke(command, args);
  if (!(bytes instanceof ArrayBuffer)) throw new Error("Không đọc được hình ảnh nguồn chia sẻ.");
  return new Blob([bytes], { type: "image/jpeg" });
}

const pendingPreviews: (() => void)[] = [];
let activePreviews = 0;

export async function screenThumbnail(source: CaptureSource, signal: AbortSignal): Promise<string> {
  if (activePreviews < 2) activePreviews++;
  else await new Promise<void>(resolve => pendingPreviews.push(resolve));
  try {
    signal.throwIfAborted();
    const image = await imageBlob("screen_capture_thumbnail", { sourceId: source.id });
    signal.throwIfAborted();
    if (!image.size) throw new Error("Nguồn chưa có ảnh xem trước.");
    return URL.createObjectURL(image);
  } finally {
    const next = pendingPreviews.shift();
    if (next) next();
    else activePreviews--;
  }
}

type GeneratedVideoTrack = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
type SharedBufferEvent = Event & { additionalData?: { screenCapture?: string }; getBuffer(): ArrayBuffer };
type ScreenCaptureWebView = EventTarget & { releaseBuffer(buffer: ArrayBuffer): void };

declare global {
  interface Window {
    MediaStreamTrackGenerator?: new (options: { kind: "video" }) => GeneratedVideoTrack;
  }
}

const nv12HeaderSize = 16;
const nv12ColorSpace = { matrix: "bt709", primaries: "bt709", transfer: "bt709", fullRange: false } as const;

function readFrame(bytes: ArrayBuffer, length: number, quality: ScreenShareQuality) {
  const profile = screenShareProfiles[quality];
  if (length < nv12HeaderSize || length > bytes.byteLength) throw new Error("Khung hình chia sẻ không hợp lệ.");
  const header = new DataView(bytes, 0, nv12HeaderSize);
  const width = header.getUint32(0, true);
  const height = header.getUint32(4, true);
  if (width < 2 || height < 2 || width % 2 || height % 2 || width > profile.width || height > profile.height
      || length !== nv12HeaderSize + width * height * 3 / 2) {
    throw new Error("Kích thước khung hình chia sẻ không hợp lệ.");
  }
  return { width, height, timestamp: Number(header.getBigInt64(8, true)), pixels: new Uint8Array(bytes, nv12HeaderSize, length - nv12HeaderSize) };
}

export async function captureScreen(
  source: CaptureSource,
  quality: ScreenShareQuality,
  signal: AbortSignal,
  onError: (error: unknown) => void,
): Promise<MediaStream> {
  signal.throwIfAborted();
  const Generator = window.MediaStreamTrackGenerator;
  if (!Generator || typeof VideoFrame === "undefined") {
    throw new Error("WebView2 cần được cập nhật để chia sẻ màn hình trong SpaceLess.");
  }
  const track = new Generator({ kind: "video" });
  track.contentHint = "detail";
  const writer = track.writable.getWriter();
  let sessionId: number | undefined;
  let stopped = false;
  let latest: ReturnType<typeof readFrame> | undefined;
  let lastWritten = 0;
  let lastTimestamp = 0;
  const webview = (window as Window & { chrome?: { webview?: ScreenCaptureWebView } }).chrome?.webview;
  const bufferKey = webview?.releaseBuffer ? crypto.randomUUID() : undefined;
  let resolveBuffer: (buffer: ArrayBuffer | undefined) => void = () => {};
  const bufferReady = new Promise<ArrayBuffer | undefined>(resolve => { resolveBuffer = resolve; });
  let sharedBuffer: ArrayBuffer | undefined;
  const onSharedBuffer = (event: Event) => {
    const message = event as SharedBufferEvent;
    if (message.additionalData?.screenCapture !== bufferKey) return;
    webview?.removeEventListener("sharedbufferreceived", onSharedBuffer);
    sharedBuffer = message.getBuffer();
    resolveBuffer(sharedBuffer);
  };
  if (bufferKey) webview?.addEventListener("sharedbufferreceived", onSharedBuffer);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener("abort", stop);
    latest = undefined;
    webview?.removeEventListener("sharedbufferreceived", onSharedBuffer);
    resolveBuffer(undefined);
    if (sharedBuffer) webview?.releaseBuffer(sharedBuffer);
    if (track.readyState !== "ended") {
      track.stop();
      track.dispatchEvent(new Event("ended"));
    }
    void writer.abort().catch(() => {});
    if (sessionId !== undefined) {
      void invoke("screen_capture_stop", { sessionId }).catch(error => {
        if (!signal.aborted) onError(error);
      });
    }
  };

  const write = async (frame: ReturnType<typeof readFrame>, repeating: boolean) => {
    const now = performance.now();
    const timestamp = Math.max(lastTimestamp + 1,
      repeating ? lastTimestamp + Math.round((now - lastWritten) * 1000) : frame.timestamp);
    const video = new VideoFrame(frame.pixels, {
      format: "NV12", codedWidth: frame.width, codedHeight: frame.height,
      timestamp, colorSpace: nv12ColorSpace,
    });
    try {
      await writer.write(video);
      lastWritten = now;
      lastTimestamp = timestamp;
    } finally {
      video.close();
    }
  };

  const next = async () => {
    const bytes: unknown = await invoke("screen_capture_frame", { sessionId });
    if (!(bytes instanceof ArrayBuffer)) throw new Error("Không đọc được khung hình chia sẻ.");
    if (stopped || !bytes.byteLength) return undefined;
    if (bytes.byteLength !== 4) return readFrame(bytes, bytes.byteLength, quality);

    const timeout = window.setTimeout(() => resolveBuffer(undefined), 2000);
    const buffer = sharedBuffer ?? await bufferReady;
    window.clearTimeout(timeout);
    if (stopped) return undefined;
    if (!buffer) throw new Error("WebView2 không nhận được bộ đệm chia sẻ màn hình.");
    return readFrame(buffer, new DataView(bytes).getUint32(0, true), quality);
  };

  try {
    const started: unknown = await invoke("screen_capture_start", { sourceId: source.id, quality, bufferKey });
    if (typeof started !== "number" || !Number.isSafeInteger(started)) {
      throw new Error("Không khởi tạo được chia sẻ màn hình.");
    }
    sessionId = started;
    signal.throwIfAborted();
    signal.addEventListener("abort", stop, { once: true });
    track.addEventListener("ended", stop, { once: true });
    const deadline = performance.now() + 3000;
    let first = await next();
    while (!first && performance.now() < deadline) {
      signal.throwIfAborted();
      first = await next();
    }
    signal.throwIfAborted();
    if (!first) throw new Error("Chưa nhận được hình ảnh. Hãy mở cửa sổ rồi thử chia sẻ lại.");
    latest = first;
    await write(first, false);
    signal.throwIfAborted();

    const pump = async () => {
      try {
        while (!stopped && track.readyState === "live") {
          const frame = await next();
          if (stopped || track.readyState !== "live") break;
          if (frame) {
            latest = frame;
            await write(frame, false);
          } else if (latest && performance.now() - lastWritten >= 500) {
            await write(latest, true);
          }
        }
      } catch (error) {
        if (!stopped && track.readyState === "live") onError(error);
      } finally {
        stop();
      }
    };
    void pump();
    return new MediaStream([track]);
  } catch (error) {
    stop();
    throw error;
  }
}
