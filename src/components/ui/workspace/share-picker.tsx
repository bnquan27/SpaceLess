import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Monitor, AppWindow, RefreshCw, X, Check } from "lucide-react";
import { captureDisplay, captureScreen, screenShareProfiles, screenSources, screenThumbnail, type CaptureSource, type ScreenShareQuality } from "@/lib/desktop-screen-capture";
import { useBackend } from "@/lib/workspace-backend";

function SourceThumbnail({ source }: { source: CaptureSource }) {
  const [image, setImage] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    let url = "";
    void screenThumbnail(source, request.signal).then(value => {
      url = value;
      if (request.signal.aborted) URL.revokeObjectURL(value);
      else setImage(value);
    }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => { request.abort(); if (url) URL.revokeObjectURL(url); };
  }, [source]);
  return <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-ui-chrome">
    {image && !failed ? <img src={image} alt="" onError={() => setFailed(true)} className="h-full w-full object-contain" /> : <span className="px-3 text-center text-xs text-ui-muted">{failed ? "Không có ảnh xem trước" : "Đang lấy ảnh…"}</span>}
  </div>;
}

type SharePickerProps = { onClose: () => void } & (
  | { onShareStarted: (stream: MediaStream, signal: AbortSignal, quality: ScreenShareQuality) => void | Promise<void>; onNativeShare?: never }
  | { onShareStarted?: never; onNativeShare: (source: CaptureSource, signal: AbortSignal, quality: ScreenShareQuality, shareAudio: boolean) => Promise<void> }
);

export function SharePicker({ onClose, onShareStarted, onNativeShare }: SharePickerProps) {
  const backend = useBackend();
  const desktop = isTauri() && /Windows/i.test(navigator.userAgent);
  const [quality, setQuality] = useState<ScreenShareQuality>(onNativeShare ? "sd" : "hd");
  const [shareAudio, setShareAudio] = useState(false);
  const [tab, setTab] = useState<CaptureSource["kind"]>("window");
  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [selected, setSelected] = useState<CaptureSource | null>(null);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(desktop);
  const [phase, setPhase] = useState<"capture" | "publish">();
  const busy = phase !== undefined;
  const [revision, setRevision] = useState(0);
  const mounted = useRef(true);
  const attempt = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const previewGrid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    element?.showModal();
    return () => { mounted.current = false; attempt.current?.abort(); element?.close(); };
  }, []);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    setLoading(true);
    setNotice("");
    setSelected(null);
    void screenSources().then(items => {
      if (!cancelled) setSources(items);
    }).catch(error => {
      if (!cancelled) { setSources([]); setNotice(String(error)); }
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [desktop, revision]);

  const close = () => { attempt.current?.abort(); onClose(); };
  const refresh = () => {
    setSelected(null);
    setLoading(true);
    setRevision(value => value + 1);
    previewGrid.current?.scrollTo({ top: 0 });
  };
  const changeTab = (next: CaptureSource["kind"]) => {
    if (next === tab) return;
    setTab(next);
    setSelected(null);
    previewGrid.current?.scrollTo({ top: 0 });
  };

  const start = async () => {
    if (attempt.current || loading || (desktop && !selected)) return;
    const request = new AbortController();
    const { signal } = request;
    attempt.current = request;
    setPhase("capture");
    setNotice("");
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    try {
      if (onNativeShare) {
        if (!selected || !desktop) throw new Error("Hãy chọn cửa sổ hoặc màn hình trên Windows.");
        setPhase("publish");
        await onNativeShare(selected, signal, quality, shareAudio);
        signal.throwIfAborted();
        attempt.current = null;
        onClose();
        return;
      }
      stream = desktop && selected ? await captureScreen(selected, quality, signal, error => {
        const failure = error instanceof Error ? error : new Error(String(error));
        if (mounted.current) setNotice(failure.message);
        else backend?.report(failure);
      }) : await captureDisplay(quality, signal);
      signal.throwIfAborted();
      signal.addEventListener("abort", stop, { once: true });
      setPhase("publish");
      await onShareStarted?.(stream, signal, quality);
      signal.throwIfAborted();
      stream = undefined;
      attempt.current = null;
      onClose();
    } catch (error) {
      if (mounted.current && !signal.aborted) {
        setNotice(error instanceof DOMException && error.name === "NotAllowedError"
          ? "Chưa chọn nguồn chia sẻ."
          : error instanceof Error ? error.message : String(error));
      }
    } finally {
      stop();
      signal.removeEventListener("abort", stop);
      if (attempt.current === request) attempt.current = null;
      if (mounted.current) setPhase(undefined);
    }
  };

  const visible = sources.filter(source => source.kind === tab);
  return <dialog
    ref={dialog}
    aria-labelledby="screen-picker-title"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}
    className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-3xl overflow-hidden rounded-2xl border border-white/10 bg-ui-panel p-0 text-ui-ink shadow-2xl backdrop:bg-black/75"
  >
    <div className="flex max-h-[85dvh] flex-col px-5">
      <header className="flex shrink-0 items-center justify-between gap-4 py-4">
        <div>
          <h2 id="screen-picker-title" className="text-lg font-semibold">Chia sẻ màn hình</h2>
          <p className="mt-1 text-sm text-ui-muted">Chọn nội dung bạn muốn chia sẻ trong phòng thoại</p>
        </div>
        <button aria-label="Đóng" className="workspace-icon-button rounded-lg hover:bg-white/10" onClick={close}>
          <X size={18} />
        </button>
      </header>
      {desktop ? <>
        <div className="flex shrink-0 gap-2 border-b border-white/10 pb-2" aria-label="Loại nguồn chia sẻ">
          {([{ kind: "window", name: "Cửa sổ", icon: AppWindow }, { kind: "monitor", name: "Toàn màn hình", icon: Monitor }] as const)
            .map(({ kind, name, icon: Icon }) => <button
              key={kind}
              disabled={busy}
              aria-pressed={tab === kind}
              onClick={() => changeTab(kind)}
              className={["flex flex-1 items-center justify-center gap-2 rounded-lg p-3 text-sm",
                tab === kind ? "bg-ui-raised text-white" : "text-ui-muted hover:bg-white/5"].join(" ")}
            ><Icon size={16} />{name}</button>)}
          <button disabled={loading || busy} onClick={refresh} title="Tải lại nguồn" aria-label="Tải lại nguồn"
            className="workspace-icon-button rounded-lg hover:bg-white/10 disabled:opacity-50"><RefreshCw size={16} /></button>
        </div>
        <div ref={previewGrid} aria-label="Danh sách nguồn chia sẻ" aria-busy={loading}
          className="min-h-0 overflow-y-auto overscroll-contain py-3 pr-1 [scrollbar-gutter:stable]">
          <div className="grid min-h-36 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {loading ? <p role="status" className="col-span-full self-center text-center text-sm text-ui-muted">Đang tìm cửa sổ và màn hình…</p>
              : visible.length ? visible.map(source => <button
                key={source.id}
                disabled={busy}
                onClick={() => setSelected(source)}
                aria-pressed={selected?.id === source.id}
                className={["min-w-0 rounded-xl border-2 p-2 text-left hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ui-accent",
                  selected?.id === source.id ? "border-ui-accent bg-ui-raised" : "border-transparent"].join(" ")}
              >
                <SourceThumbnail source={source} />
                <span className="mt-2 flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate" title={source.name}>{source.name}</span>
                  {selected?.id === source.id && <Check size={16} className="shrink-0 text-ui-accent" />}
                </span>
              </button>) : <p className="col-span-full self-center text-center text-sm text-ui-muted">
                {tab === "window" ? "Chưa tìm thấy cửa sổ. Mở ứng dụng cần chia sẻ rồi tải lại." : "Chưa tìm thấy màn hình. Hãy tải lại danh sách."}
              </p>}
          </div>
        </div>
      </> : <p className="py-4 text-sm text-ui-muted">Chọn nguồn trong hộp thoại của trình duyệt.</p>}
      <footer className="shrink-0 border-t border-white/10 py-4">
        {notice && <p role="alert" className="mb-3 text-sm text-[#f5b4bd]">{notice}</p>}
        {phase && <p role="status" className="mb-3 text-sm text-ui-signal">
          {phase === "capture" ? "Đang lấy hình ảnh từ nguồn đã chọn…" : "Đang kết nối luồng chia sẻ với phòng thoại…"}
        </p>}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {onNativeShare && <div className="mr-auto">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={shareAudio} disabled={busy} onChange={event => setShareAudio(event.target.checked)} aria-describedby="screen-share-audio-scope" />
              Chia sẻ âm thanh
            </label>
            {shareAudio && <p id="screen-share-audio-scope" className="mt-1 text-xs text-ui-muted">
              {tab === "window" ? "Âm thanh từ ứng dụng của cửa sổ đã chọn." : "Âm thanh hệ thống, ngoại trừ SpaceLess."}
            </p>}
          </div>}
          <fieldset className="flex min-w-0 flex-wrap gap-1 rounded-xl bg-ui-chrome p-1" disabled={busy}>
            <legend className="sr-only">Chất lượng chia sẻ</legend>
            {(["sd", "hd"] as const).map(option => {
              const profile = screenShareProfiles[option];
              return <label key={option}
                className={["flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ui-accent",
                  quality === option ? "bg-ui-raised text-ui-ink" : "text-ui-muted hover:bg-white/5"].join(" ")}>
                <input type="radio" name="screen-share-quality" value={option} checked={quality === option}
                  className="sr-only" onChange={() => setQuality(option)} />
                <span className="font-semibold">{profile.label}</span>
                <span className="text-xs">{profile.height}p · {onNativeShare ? 30 : profile.frameRate} fps</span>
              </label>;
            })}
          </fieldset>
          <div className="flex gap-2">
            <button onClick={close} className="rounded-lg px-3 py-2 text-sm hover:bg-white/10">Hủy</button>
            <button disabled={busy || loading || (desktop && !selected)} onClick={() => { void start(); }}
              className="rounded-lg bg-ui-accent px-4 py-2 text-sm font-semibold text-ui-accent-ink disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? "Đang bắt đầu…" : desktop ? "Chia sẻ" : "Chọn nguồn"}
            </button>
          </div>
        </div>
      </footer>
    </div>
  </dialog>;
}
