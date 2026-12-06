import { invoke } from "@tauri-apps/api/core";

export type CaptureSource = { id: string; name: string; kind: "window" | "monitor" };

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

export async function captureScreen(source: CaptureSource, signal: AbortSignal, onError: (error: unknown) => void): Promise<MediaStream> {
  signal.throwIfAborted();
  const sessionId: unknown = await invoke("screen_capture_start", { sourceId: source.id });
  if (typeof sessionId !== "number" || !Number.isSafeInteger(sessionId)) throw new Error("Không khởi tạo được chia sẻ màn hình.");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  let stream: MediaStream | null = null;
  let latestFrame: ImageBitmap | null = null;
  let lastDraw = 0;
  let stopped = false;
  let timer: number | undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener("abort", stop);
    window.clearTimeout(timer);
    latestFrame?.close(); latestFrame = null;
    stream?.getTracks().forEach(track => { track.stop(); track.dispatchEvent(new Event("ended")); });
    void invoke("screen_capture_stop", { sessionId }).catch(error => { if (!signal.aborted) onError(error); });
  };
  signal.addEventListener("abort", stop, { once: true });
  const readFrame = async () => {
    const blob = await imageBlob("screen_capture_frame", { sessionId });
    return stopped || !blob.size ? null : createImageBitmap(blob);
  };
  try {
    signal.throwIfAborted();
    if (!context || !canvas.captureStream) throw new Error("Ứng dụng chưa hỗ trợ phát nguồn màn hình này.");
    const paint = (frame: ImageBitmap) => {
      if (canvas.width !== frame.width || canvas.height !== frame.height) { canvas.width = frame.width; canvas.height = frame.height; }
      context.drawImage(frame, 0, 0);
      lastDraw = performance.now();
    };
    const firstFrameDeadline = performance.now() + 4000;
    let first = await readFrame();
    while (!first) {
      signal.throwIfAborted();
      if (performance.now() >= firstFrameDeadline) throw new Error("Chưa nhận được hình ảnh. Hãy mở cửa sổ rồi thử chia sẻ lại.");
      await new Promise(resolve => window.setTimeout(resolve, 60));
      first = await readFrame();
    }
    latestFrame = first;
    signal.throwIfAborted();
    canvas.width = first.width;
    canvas.height = first.height;
    stream = canvas.captureStream(15);
    paint(first);
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("Không tạo được luồng chia sẻ màn hình.");
    track.contentHint = "detail";
    track.addEventListener("ended", stop, { once: true });
    const pump = async () => {
      if (stopped) return;
      if (track.readyState === "ended") { stop(); return; }
      const began = performance.now();
      try {
        const frame = await readFrame();
        if (stopped) { frame?.close(); return; }
        if (frame) { latestFrame?.close(); latestFrame = frame; paint(frame); }
        // A subscriber can arrive after Windows has gone idle on an unchanged frame.
        else if (latestFrame && performance.now() - lastDraw >= 500) paint(latestFrame);
      }
      catch (error) { if (!stopped) { stop(); onError(error); } return; }
      if (!stopped) timer = window.setTimeout(() => { void pump(); }, Math.max(0, 1000 / 15 - (performance.now() - began)));
    };
    timer = window.setTimeout(() => { void pump(); }, 1000 / 15);
    return stream;
  } catch (error) { stop(); throw error; }
}
