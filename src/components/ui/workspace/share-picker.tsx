import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Monitor, AppWindow, RefreshCw, X, Check } from "lucide-react";
import { captureScreen, screenSources, screenThumbnail, type CaptureSource } from "@/lib/desktop-screen-capture";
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
  return <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-[#14111a]">
    {image && !failed ? <img src={image} alt="" onError={() => setFailed(true)} className="h-full w-full object-contain" /> : <span className="px-3 text-center text-xs text-[#b7aabe]">{failed ? "Không có ảnh xem trước" : "Đang lấy ảnh…"}</span>}
  </div>;
}

export function SharePicker({ onClose, onShareStarted }: { onClose: () => void; onShareStarted: (stream: MediaStream, signal: AbortSignal) => void | Promise<void> }) {
  const backend = useBackend();
  const desktop = isTauri();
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
  useEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    element?.showModal();
    return () => { mounted.current = false; attempt.current?.abort(); element?.close(); };
  }, []);
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    setLoading(true); setNotice(""); setSelected(null);
    void screenSources().then(items => { if (!cancelled) setSources(items); }).catch(error => { if (!cancelled) { setSources([]); setNotice(String(error)); } }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [desktop, revision]);
  const close = () => { attempt.current?.abort(); onClose(); };
  const refresh = () => { setSelected(null); setLoading(true); setRevision(value => value + 1); };
  const start = async () => {
    if (attempt.current || loading || (desktop && !selected)) return;
    const request = new AbortController();
    const { signal } = request;
    attempt.current = request;
    setPhase("capture"); setNotice("");
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    try {
      stream = desktop && selected
        ? await captureScreen(selected, signal, error => {
          if (mounted.current) setNotice(error instanceof Error ? error.message : String(error));
          else backend?.report(error instanceof Error ? error : new Error(String(error)));
        })
        : await navigator.mediaDevices.getDisplayMedia({ video: true });
      signal.throwIfAborted();
      signal.addEventListener("abort", stop, { once: true });
      setPhase("publish");
      await onShareStarted(stream, signal);
      signal.throwIfAborted();
      stream = undefined;
      attempt.current = null;
      onClose();
    } catch (error) { if (mounted.current && !signal.aborted) setNotice(error instanceof DOMException && error.name === "NotAllowedError" ? "Chưa chọn nguồn chia sẻ." : error instanceof Error ? error.message : String(error)); }
    finally {
      stop();
      signal.removeEventListener("abort", stop);
      if (attempt.current === request) attempt.current = null;
      if (mounted.current) setPhase(undefined);
    }
  };
  const visible = sources.filter(source => source.kind === tab);
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) close(); }} className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto rounded-2xl border border-white/10 bg-[#211d2a] p-5 text-[#f4effa] shadow-2xl backdrop:bg-black/75" aria-labelledby="screen-picker-title">
    <div className="mb-4 flex items-center justify-between gap-4"><div><h2 id="screen-picker-title" className="text-lg font-semibold">Chia sẻ màn hình</h2><p className="mt-1 text-sm text-[#b7aabe]">Chọn nội dung bạn muốn chia sẻ trong phòng thoại</p></div><button aria-label="Đóng" className="workspace-icon-button rounded-lg hover:bg-white/10" onClick={close}><X size={18}/></button></div>
    {desktop ? <>
      <div className="flex gap-2 border-b border-white/10 pb-2" aria-label="Loại nguồn chia sẻ">{([{ kind: "window", name: "Cửa sổ", icon: AppWindow }, { kind: "monitor", name: "Toàn màn hình", icon: Monitor }] as const).map(({ kind, name, icon: Icon }) => <button key={kind} disabled={busy} aria-pressed={tab === kind} onClick={() => { if (kind !== tab) { setTab(kind); setSelected(null); } }} className={`flex flex-1 items-center justify-center gap-2 rounded-lg p-3 text-sm ${tab === kind ? "bg-[#3c324b] text-white" : "text-[#b7aabe] hover:bg-white/5"}`}><Icon size={16}/>{name}</button>)}<button disabled={loading || busy} onClick={refresh} title="Tải lại nguồn" aria-label="Tải lại nguồn" className="workspace-icon-button rounded-lg hover:bg-white/10 disabled:opacity-50"><RefreshCw size={16}/></button></div>
      <div className="my-5 grid min-h-52 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy={loading}>
        {loading ? <p role="status" className="col-span-full self-center text-center text-sm text-[#b7aabe]">Đang tìm cửa sổ và màn hình…</p> : visible.length ? visible.map(source => <button key={`${revision}-${source.id}`} disabled={busy} onClick={() => setSelected(source)} aria-pressed={selected?.id === source.id} className={`min-w-0 rounded-xl border-2 p-2 text-left hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-[#c8b2f1] ${selected?.id === source.id ? "border-[#c8b2f1] bg-[#3c324b]" : "border-transparent"}`}>
          <SourceThumbnail source={source} />
          <span className="mt-2 flex items-center gap-2 text-sm"><span className="min-w-0 flex-1 truncate" title={source.name}>{source.name}</span>{selected?.id === source.id && <Check size={16} className="shrink-0 text-[#c8b2f1]"/>}</span>
        </button>) : <p className="col-span-full self-center text-center text-sm text-[#b7aabe]">{tab === "window" ? "Chưa tìm thấy cửa sổ. Mở ứng dụng cần chia sẻ rồi tải lại." : "Chưa tìm thấy màn hình. Hãy tải lại danh sách."}</p>}
      </div>
      <p className="mb-4 text-xs leading-5 text-[#b7aabe]">Giữ cửa sổ đang mở trong khi chia sẻ. Nội dung được bảo vệ có thể không cho phép chụp. Chia sẻ này không kèm âm thanh hệ thống.</p>
    </> : <p className="my-6 text-sm leading-6 text-[#b7aabe]">Trình duyệt yêu cầu chọn nguồn qua hộp thoại của trình duyệt. Mở ứng dụng Windows để xem và chọn các cửa sổ ngay tại đây.</p>}
    {notice && <p role="alert" className="mb-3 text-sm text-[#f5b4bd]">{notice}</p>}
    {phase && <p role="status" className="mb-3 text-sm text-[#a2d9d3]">{phase === "capture" ? "Đang lấy hình ảnh từ nguồn đã chọn…" : "Đang kết nối luồng chia sẻ với phòng thoại…"}</p>}
    <div className="flex flex-wrap justify-end gap-2"><button onClick={close} className="rounded-lg px-4 py-2 text-sm hover:bg-white/10">Hủy</button><button disabled={busy || loading || (desktop && !selected)} onClick={() => { void start(); }} className="rounded-lg bg-[#c8b2f1] px-4 py-2 text-sm font-semibold text-[#271737] disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Đang bắt đầu…" : desktop ? "Chia sẻ" : "Chọn bằng trình duyệt"}</button></div>
  </dialog>;
}
