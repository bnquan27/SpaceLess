import type { LocalVideoTrack, RemoteVideoTrack } from "livekit-client";

export type WorkspaceTab = "overview" | "chat" | "dm" | "voice";

export interface ScreenShareSession {
  owner: string;
  participantId?: string;
  stream: MediaStream;
  isLocal: boolean;
  videoTrack?: LocalVideoTrack | RemoteVideoTrack;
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
  onSelectChatChannel?: (channelName: string) => void;
  onSelectChatRoom?: (roomId: string) => void;
  selectedVoiceRoom?: string;
  onSelectVoiceRoom?: (roomName: string) => void;
  chatChannels?: ChatChannelItem[];
  voiceRooms?: VoiceRoomItem[];
  onOpenInviteModal?: () => void;
  onOpenSettingsModal?: (initialMenu?: number) => void;
  onOpenCreateModal?: (type: "chat" | "voice") => void;
  screenShares?: ScreenShareSession[];
  onShareStarted?: (stream: MediaStream, signal: AbortSignal) => void | Promise<void>;
  onStopSharing?: () => void;
  onLeaveVoice?: () => void;
}
