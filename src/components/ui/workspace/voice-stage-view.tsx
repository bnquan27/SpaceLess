import React, { useEffect, useMemo, useState } from "react";
import { SharePicker } from "./share-picker";
import { initials, useBackend } from "@/lib/workspace-backend";
import { PreviewAvatar } from "./preview-images";
import { userTarget } from './user-interactions';
import { CameraVideo } from "./camera-video";
import { ShareVideo } from "./share-video";
import { WorkspaceTooltip } from "./workspace-tooltip";
import type { VoiceParticipant } from "@/lib/use-backend-voice";
import { VoiceRoomCollaboration } from "@/lib/voice-collaboration";
import { VoiceCollaborationPanel, type VoicePanelMode } from "./voice-collaboration-panel";
import {
  Users,
  MonitorOff,
  MonitorUp,
  Mic,
  MicOff,
  Headphones,
  Video,
  VideoOff,
  VolumeX,
  PhoneOff,
  UserPlus,
  MessageSquare,
  Volume2,
} from "lucide-react";
import type { ScreenShareSession, ViewProps } from "./types";

export function VoiceStageMedia({ participants, screenShares, onStopSharing, watchedParticipantId }: {
  participants: VoiceParticipant[];
  screenShares: ScreenShareSession[];
  onStopSharing?: () => void;
  watchedParticipantId?: string;
}) {
  const [selectedStream, setSelectedStream] = useState<MediaStream | null>(null);
  const selectedShare = screenShares.find(share => share.stream === selectedStream) ?? screenShares[0];
  useEffect(() => { setSelectedStream(selectedShare?.stream ?? null); }, [selectedShare?.stream]);
  const requestedShare=watchedParticipantId?screenShares.find(share=>share.participantId===watchedParticipantId):undefined;
  useEffect(()=>{if(requestedShare)setSelectedStream(requestedShare.stream)},[watchedParticipantId,requestedShare?.stream]);

  return <div className="flex h-full min-h-0 min-w-0 flex-col gap-3" data-voice-layout={selectedShare ? "sharing" : "gallery"}>
    {participants.length > 0 && <div aria-label="Thành viên phòng thoại" className={selectedShare
      ? "grid shrink-0 auto-cols-[minmax(0,10rem)] grid-flow-col gap-2"
      : `mx-auto grid min-h-0 w-full flex-1 auto-rows-[minmax(0,1fr)] gap-3 ${participants.length === 1 ? "max-w-[720px] grid-cols-1" : participants.length > 4 ? "grid-cols-3 lg:grid-cols-4" : "max-w-[1000px] grid-cols-2"} ${participants.length === 3 ? "[&>article:last-child]:col-span-2 [&>article:last-child]:w-[calc(50%-0.375rem)] [&>article:last-child]:justify-self-center" : ""}`}>
      {participants.map(person => {
        const share = screenShares.find(candidate => candidate.participantId
          ? candidate.participantId === person.id
          : candidate.isLocal === person.isLocal && candidate.owner === person.name.replace(/ \(Bạn\)$/, ""));
        const selected = !!share && share === selectedShare;
        return <article key={person.id} data-voice-participant={person.id} data-speaking={person.speaking} {...userTarget(person.id,person.name)} tabIndex={0} aria-label={`Thành viên thoại ${person.name}`} role="group"
          className={`relative flex min-h-0 min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border focus-visible:outline-2 focus-visible:outline-ui-accent bg-[var(--ui-voice-tile,#202025)] ${selectedShare ? "" : "aspect-[3/2] max-h-full self-start"} ${person.speaking ? "border-ui-signal ring-1 ring-ui-signal/60" : "border-white/10"}`}>
          <div className={`relative overflow-hidden ${selectedShare ? "aspect-video max-h-[13dvh]" : "min-h-0 flex-1"}`}>
            {share ? <button type="button" data-user-action onClick={() => setSelectedStream(share.stream)} aria-label={`Xem màn hình của ${person.name}`} aria-pressed={selected}
              className="block h-full w-full [&>div]:h-full [&>div]:rounded-none [&>div]:border-0">
              <ShareVideo share={share} thumbnail />
              <span className={`absolute left-2 top-2 flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold ${selected ? "bg-ui-signal text-ui-canvas" : "bg-black/70 text-white"}`}><MonitorUp size={12} />{selected ? "Đang xem" : "Xem chia sẻ"}</span>
            </button> : person.cameraTrack ? <div className="absolute inset-0 [&>div]:mb-0 [&>div]:h-full [&>div]:rounded-none [&>div]:aspect-auto">
              <CameraVideo track={person.cameraTrack} name={person.name} isLocal={person.isLocal} />
            </div> : <div className="flex h-full items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--ui-raised),var(--ui-voice-tile,#202025))]">
              <div className={`relative grid max-h-full max-w-full place-items-center rounded-full font-bold ${selectedShare ? "size-10 text-sm" : "size-14 text-lg sm:size-20"} ${person.speaking ? "bg-ui-signal text-ui-canvas ring-4 ring-ui-signal/20" : "bg-ui-raised text-ui-accent-hover"}`}>
                <PreviewAvatar userId={person.id} name={person.name} initials={person.init} />
              </div>
            </div>}
          </div>
          <div className={`flex min-w-0 shrink-0 items-center justify-between gap-2 ${selectedShare ? "px-2 py-1.5" : "px-3 py-2.5"}`}>
            <button type="button" data-person-id={person.id} data-person-name={person.name.replace(/ \(Bạn\)$/,'')} aria-label={`Xem hồ sơ ${person.name}`} className="truncate rounded text-xs font-semibold text-ui-ink hover:underline">{person.name}{person.isLocal && !person.name.endsWith(" (Bạn)") ? " (Bạn)" : ""}</button>
            <span title={person.badge} className={`shrink-0 text-[10px] ${person.speaking ? "text-ui-signal" : "text-ui-muted"}`}>
              {person.badge === 'Đang kết nối…' ? person.badge : person.speaking ? <span aria-label="Đang nói" className="flex h-4 items-center gap-0.5"><span className="h-2 w-0.5 rounded bg-current" /><span className="h-4 w-0.5 rounded bg-current" /><span className="h-3 w-0.5 rounded bg-current" /></span> : person.badge.includes("tắt") ? <MicOff aria-label={person.badge} size={13} /> : <Mic aria-label={person.badge} size={13} />}
            </span>
          </div>
        </article>;
      })}
    </div>}
    {selectedShare && <section aria-label={`Màn hình đang xem của ${selectedShare.owner}`} className="min-h-0 min-w-0 flex-1">
      <ShareVideo key={selectedShare.stream.id} share={selectedShare} fillAvailableHeight onStop={selectedShare.isLocal ? onStopSharing : undefined} />
    </section>}
    {participants.length === 0 && <div className="rounded-xl border border-dashed border-white/15 px-6 py-14 text-center text-sm text-ui-muted">Chưa có ai trong phòng thoại.</div>}
  </div>;
}

export const VOICE_ROOMS_DATA: Record<
  string,
  {
    subtitle: string;
    participants: {
      init: string;
      name: string;
      badge: string;
      speaking: boolean;
      sub: string;
    }[];
  }
> = {
  "Phòng Họp Nhóm": {
    subtitle: "Thảo luận chung toàn nhóm",
    participants: [
      {
        init: "QB",
        name: "Quốc Bảo",
        badge: "• Đang nói",
        speaking: true,
        sub: "Đang phát biểu",
      },
      {
        init: "MA",
        name: "Minh Anh",
        badge: "Đang nghe",
        speaking: false,
        sub: "Đang nghe",
      },
      {
        init: "HL",
        name: "Hoàng Long",
        badge: "Đã tắt mic",
        speaking: false,
        sub: "Đang nghe",
      },
    ],
  },
  "Sảnh Chill & Âm nhạc": {
    subtitle: "Nghe nhạc & Trò chuyện thư giãn",
    participants: [
      {
        init: "BOT",
        name: "Bot Âm Nhạc",
        badge: "♫ Đang phát",
        speaking: true,
        sub: "Nhạc Lo-Fi thư giãn",
      },
      {
        init: "TH",
        name: "Thu Hà",
        badge: "Đang nghe",
        speaking: false,
        sub: "Đang nghe nhạc",
      },
    ],
  },
  "Phòng Dev & Code Review": {
    subtitle: "Trao đổi mã nguồn & giao diện",
    participants: [],
  },
};

export function getPreviewVoiceRoom(name: string) {
  return Object.hasOwn(VOICE_ROOMS_DATA, name) ? VOICE_ROOMS_DATA[name] : undefined;
}

export const VoiceStageView: React.FC<ViewProps & { visible?: boolean; boardFocusRequest?: VoiceRoomCollaboration; onBoardFocused?: () => void; watchedParticipantId?: string; micMuted: boolean; onToggleMic: () => void }> = ({
  visible = true,
  currentUser,
  onNavigate,
  selectedVoiceRoom = "Phòng Họp Nhóm",
  screenShares = [],
  onShareStarted,
  onStopSharing,
  onLeaveVoice,
  micMuted,
  onToggleMic,
  roomId,
  channelId,
  onOpenInviteModal,
  boardFocusRequest,
  onBoardFocused,
  watchedParticipantId,
}) => {
  const backend = useBackend();
  const connection = backend?.voice.connection;
  const activeHere = connection && connection.kind !== 'idle' && connection.roomId === roomId;
  const joinedHere = activeHere && connection.kind === 'connected';
  const connectingHere = activeHere && connection.kind !== 'connected';
  const nativeHere = !!roomId && backend?.voice.nativeScreenRoom === roomId;
  const previewCollaboration = useMemo(() => new VoiceRoomCollaboration(currentUser), [currentUser, roomId, selectedVoiceRoom]);
  const collaboration = backend ? joinedHere ? backend.voice.collaboration : undefined : previewCollaboration;
  const [panelMode, setPanelMode] = useState<VoicePanelMode | null>(null);
  const panelToggleLabel = panelMode === "board" ? "Ẩn bảng trắng" : panelMode === "chat" ? "Ẩn trò chuyện" : "Hiện trò chuyện";
  useEffect(() => {
    if (!collaboration || boardFocusRequest !== collaboration) return;
    setPanelMode("board");
    collaboration.dismissInvitation();
    onBoardFocused?.();
  }, [boardFocusRequest, collaboration, onBoardFocused]);
  const [sharePickerOpen, setSharePickerOpen] = useState(false);
  const [previewDeafened, setDeafened] = useState(false);
  const deafened = backend ? backend.voice.deafened : previewDeafened;
  const [previewCameraOn, setCameraOn] = useState(false);
  const cameraOn = backend ? backend.voice.cameraOn : previewCameraOn;
  const sharingHere = screenShares.some(share => share.isLocal) && (!backend || joinedHere);

  const previewRoom = getPreviewVoiceRoom(selectedVoiceRoom);
  const roomData = backend
    ? { subtitle: activeHere ? "" : "Chưa tham gia phòng thoại", participants: [] }
    : previewRoom ?? { subtitle: "", participants: [] };

  const roomParticipants: VoiceParticipant[] = backend ? (joinedHere ? backend.voice.participants : backend.data.voice_states
    .filter(state => state.room_id === roomId && state.state === 'CONNECTED' && state.user_id !== backend.data.profile.user_id)
    .map(state => ({ id: state.user_id, init: initials(backend.nameOf(state.user_id)), name: backend.nameOf(state.user_id), badge: 'Trong phòng thoại', speaking: false, sub: '', isLocal: false, cameraTrack: null }))) : [];
  const allParticipants: VoiceParticipant[] = backend ? roomParticipants : [
    ...roomData.participants,
    {
      init: "NM",
      name: `${currentUser} (Bạn)`,
      badge: "• Bạn",
      speaking: !micMuted,
      sub: micMuted ? "Mic đang tắt" : "Mic đang hoạt động",
    },
  ].map((person, index) => ({ ...person, id: `preview-${index}`, isLocal: index === roomData.participants.length, cameraTrack: null }));
  if (backend && connectingHere) {
    allParticipants.push({
      id: backend.data.profile.user_id,
      init: initials(currentUser),
      name: currentUser,
      badge: 'Đang kết nối…',
      speaking: false,
      sub: 'Đang kết nối…',
      isLocal: true,
      cameraTrack: null,
    });
  }

  return (
    <main id={visible ? 'workspace-main' : undefined} tabIndex={-1} aria-labelledby={visible ? 'voice-room-title' : undefined} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {visible && (!backend || joinedHere) && sharePickerOpen && (
        backend?.voice.nativeScreenAvailable && roomId
          ? <SharePicker onClose={() => setSharePickerOpen(false)}
              onNativeShare={(source, signal, quality, shareAudio) => backend.voice.publishNativeScreen(roomId, source, signal, quality, shareAudio)} />
          : onShareStarted && <SharePicker onClose={() => setSharePickerOpen(false)} onShareStarted={onShareStarted} />
      )}
        <header className="workspace-conversation-header flex min-h-15 shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3 py-2 lg:px-5 lg:py-3">
          <div className="min-w-0">
            <h1 id={visible ? 'voice-room-title' : undefined} className="flex items-center gap-2 text-sm font-semibold text-ui-ink"><Volume2 size={17} className="shrink-0 text-ui-signal" aria-hidden="true" /><span className="truncate">{selectedVoiceRoom}</span></h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-ui-muted">
              <span className="flex items-center gap-1.5"><Users size={13} />{allParticipants.length} thành viên</span>
              {roomData.subtitle && <span className="hidden lg:inline">{roomData.subtitle}</span>}
              {connectingHere && <span role="status" className="text-ui-accent">Đang kết nối…</span>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onOpenInviteModal && <WorkspaceTooltip label="Mời vào kênh"><button onClick={onOpenInviteModal} aria-label="Mời vào kênh" className="workspace-icon-button rounded-lg border border-white/10 text-ui-accent-hover hover:bg-white/5"><UserPlus size={17} aria-hidden="true" /></button></WorkspaceTooltip>}
            {collaboration && <button type="button" aria-label={panelToggleLabel} aria-expanded={panelMode !== null}
              onClick={() => setPanelMode(mode => mode ? null : "chat")} className={`flex min-h-9 items-center gap-2 rounded-lg border px-2.5 text-xs font-semibold ${panelMode ? "border-ui-signal/40 bg-ui-signal/10 text-ui-signal" : "border-white/10 text-ui-accent-hover hover:bg-white/5"}`}><MessageSquare size={16} aria-hidden="true" /><span className="hidden sm:inline">{panelToggleLabel}</span></button>}
          </div>
        </header>
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden p-3 sm:p-4 lg:p-5" aria-label="Nội dung phòng thoại" role="region" tabIndex={0}>
            {visible && <VoiceStageMedia key={roomId ?? selectedVoiceRoom} participants={allParticipants} screenShares={backend && !joinedHere ? [] : screenShares} watchedParticipantId={watchedParticipantId} />}
          </div>
          {collaboration && panelMode && roomId && <VoiceCollaborationPanel
            draftKey={backend ? `voice:${roomId}` : `voice:${channelId}:${roomId}`}
            collaboration={collaboration} mode={panelMode} onModeChange={setPanelMode} onClose={() => setPanelMode(null)}
          />}
        </div>

        {connectingHere && <div className="flex shrink-0 justify-center border-t border-white/10 bg-ui-canvas px-2 py-2">
          <button type="button" onClick={() => { onLeaveVoice?.(); onNavigate("overview"); }} className="rounded-xl bg-[#9b2c42] px-4 py-2 text-xs font-semibold text-white hover:bg-[#ac304a]">Hủy kết nối</button>
        </div>}
        {(!backend || joinedHere) && <div className="flex shrink-0 flex-col items-center gap-2 border-t border-white/10 bg-ui-canvas px-2 py-1.5">
          <div role="group" aria-label="Điều khiển cuộc gọi" className="flex items-center justify-center gap-1 rounded-2xl border border-white/15 bg-ui-panel px-1 py-1.5 sm:gap-2 sm:px-2">
            <button
              disabled={backend?.voice.deviceBusy.microphone}
              aria-busy={backend?.voice.deviceBusy.microphone}
              onClick={onToggleMic}
              aria-label="Tắt mic"
              aria-pressed={micMuted}
              title={micMuted ? "Bật mic" : "Tắt mic"}
              className={`size-8 shrink-0 rounded-xl sm:size-10 flex items-center justify-center transition ${
                micMuted
                  ? "bg-red-500/20 text-red-300 border border-red-500/30"
                  : "bg-white/10 hover:bg-white/15 text-ui-ink"
              }`}
            >
              {micMuted ? (
                <MicOff className="w-4 h-4 shrink-0" />
              ) : (
                <Mic className="w-4 h-4 shrink-0" />
              )}
            </button>
            <button
              onClick={() => backend ? void backend.voice.listen(!deafened) : setDeafened(!deafened)}
              aria-label="Tắt âm thanh tai nghe"
              aria-pressed={deafened}
              title={deafened ? "Bật âm thanh tai nghe" : "Tắt âm thanh tai nghe"}
              className={`size-8 shrink-0 rounded-xl sm:size-10 flex items-center justify-center transition ${
                deafened
                  ? "bg-red-500/20 text-red-300 border border-red-500/30"
                  : "bg-white/10 hover:bg-white/15 text-ui-ink"
              }`}
            >
              {deafened ? <VolumeX className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
            </button>
            <button
              disabled={backend?.voice.deviceBusy.camera}
              aria-busy={backend?.voice.deviceBusy.camera}
              onClick={() => backend ? void backend.voice.camera() : setCameraOn(!cameraOn)}
              aria-label="Camera"
              aria-pressed={cameraOn}
              title={cameraOn ? "Tắt camera" : "Bật camera"}
              className={`size-8 shrink-0 rounded-xl sm:size-10 flex items-center justify-center transition ${
                cameraOn
                  ? "bg-ui-accent text-ui-accent-ink"
                  : "bg-white/10 hover:bg-white/15 text-ui-ink"
              }`}
            >
              {cameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
            </button>
            <button
              onClick={() => (nativeHere || sharingHere) ? onStopSharing?.() : setSharePickerOpen(true)}
              aria-label={(nativeHere || sharingHere) ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình"}
              title={(nativeHere || sharingHere) ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình"}
              className={`flex size-8 shrink-0 sm:size-10 items-center justify-center rounded-xl border transition ${(nativeHere || sharingHere) ? "border-[#ffa8b5]/30 bg-[#9b2c42] text-white" : "border-ui-signal/30 bg-white/10 text-ui-signal hover:bg-ui-signal/20"}`}
            >
              {(nativeHere || sharingHere) ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
            </button>
            <div className="h-6 w-px shrink-0 bg-white/10 sm:mx-0.5" />
            <button
              onClick={() => { onLeaveVoice?.(); onNavigate("overview"); }}
              aria-label="Rời phòng thoại"
              title="Rời phòng thoại"
              className="size-8 shrink-0 rounded-xl sm:size-10 bg-[#9b2c42] text-white hover:bg-[#ac304a] flex items-center justify-center transition shadow-md"
            >
              <PhoneOff className="w-4 h-4 shrink-0" />
            </button>
          </div>
          {backend?.voice.deviceNotice && <div className="max-w-md rounded-xl border border-white/15 bg-ui-panel p-3 text-sm text-ui-ink shadow-xl">
            <p role="status">{backend.voice.deviceNotice.message}</p>
            {backend.voice.deviceNotice.settings && <button type="button" className="mt-2 rounded-md px-2 py-1 text-[#c8b2f1] underline" onClick={() => { const notice = backend.voice.deviceNotice; if (notice) void backend.voice.openDeviceSettings(notice.device); }}>Mở Cài đặt Windows</button>}
          </div>}
        </div>}
    </main>
  );
};
