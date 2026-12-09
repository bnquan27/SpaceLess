import type { LocalVideoTrack, RemoteAudioTrack, RemoteVideoTrack } from "livekit-client";
import type { ScreenShareQuality } from "@/lib/desktop-screen-capture";

export type WorkspaceTab = "overview" | "chat" | "dm" | "voice";

export interface ScreenShareSession {
  owner: string;
  participantId?: string;
  stream: MediaStream;
  isLocal: boolean;
  videoTrack?: LocalVideoTrack | RemoteVideoTrack;
  audioTrack?: RemoteAudioTrack;
}

export interface ChatChannelItem {
  id: string;
  name: string;
  sub: string;
  tag?: string;
  badge?: string;
  dot?: boolean;
}

export interface VoiceRoomMember {
  id: string;
  name: string;
  isSelf?: boolean;
}

export interface VoiceRoomItem {
  id: string;
  name: string;
  sub: string;
  quality?: string;
  locked?: boolean;
  isLive?: boolean;
}

export interface ViewProps {
  roomId?: string;
  channelId?: string;
  currentUser: string;
  onNavigate: (tab: WorkspaceTab) => void;
  isCreator?: boolean;
  selectedChatChannel?: string;
  selectedVoiceRoom?: string;
  chatChannels?: ChatChannelItem[];
  onOpenInviteModal?: () => void;
  screenShares?: ScreenShareSession[];
  onShareStarted?: (stream: MediaStream, signal: AbortSignal, quality: ScreenShareQuality) => void | Promise<void>;
  onStopSharing?: () => void;
  onLeaveVoice?: () => void;
}
