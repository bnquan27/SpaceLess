import React, { useState, useRef, useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import {
  Bell,
  ChevronDown,
  Search,
  LayoutGrid,
  X,
  Code2,
  ShieldAlert,
  Gamepad2,
  UserPlus,
  Shield,
  LogOut as LeaveIcon,
  Copy,
  Check,
  Crown,
  ArrowLeft,
  Wifi,
  Settings,
  Hash,
  CircleHelp,
  ListTree,
  Users,
  type LucideIcon,
} from "lucide-react";
import {
  WorkspaceTab,
  ChatChannelItem,
  VoiceRoomItem,
  VoiceRoomMember,
} from "./workspace/types";
import { OverviewView, type ChannelEntryRoom } from "./workspace/overview-view";
import { ChannelChatView } from "./workspace/channel-chat-view";
import { ChannelSidebar } from "./workspace/channel-sidebar";
import { ChannelMemberSidebar, previewChannelMembers } from "./workspace/channel-member-sidebar";
import { LiveChannelAdminView } from "./workspace/live-channel-admin-view";
import { useMessageSendLimit } from "@/lib/use-message-send-limit";
import { DirectMessageView } from "./workspace/direct-message-view";
import { getPreviewVoiceRoom, VoiceStageView } from "./workspace/voice-stage-view";
import { ActiveCallBar } from "./workspace/active-call-bar";
import { VoiceBoardInvitationNotice } from "./workspace/voice-collaboration-panel";
import type { VoiceRoomCollaboration } from "@/lib/voice-collaboration";
import { AdminRolesView } from "./workspace/admin-roles-view";
import { UserSettingsView } from "./workspace/user-settings-view";
import { HomeHubView, HomeServerItem } from "./workspace/home-hub-view";
import { readRecentChannels, recentChannelsKey, writeRecentChannels } from "@/lib/recent-channels";
import { PreviewAvatar } from "./workspace/preview-images";
import { WorkspaceDock } from "./workspace/workspace-dock";
import { WorkspacePreferences } from "./workspace/personal-settings-pages";
import { duplicateChannelCodes } from "@/lib/channel-appearance";
import { CameraVideo } from "./workspace/camera-video";
import { ShareVideo } from "./workspace/share-video";
import { useScreenShare } from "@/lib/use-screen-share";
import { useBackend, initials } from "@/lib/workspace-backend";
import { useSpellcheck } from "@/lib/spellcheck";
import { channelInviteUrl } from "@/lib/channel-invite";
import { UserInteractions, userTarget } from './workspace/user-interactions';
import { VoiceSwitchDialog } from "./workspace/voice-switch-dialog";
import { ChannelModal } from "./workspace/channel-modal";
import { WorkspaceToolsDialog, type WorkspacePlace } from "./workspace/workspace-tools-dialog";
import { WorkspaceDrafts } from "./workspace/workspace-drafts";
import { SpaceLessMark } from "./space-login";

type VoiceDestination = { roomId: string; channelId: string; name: string };

const channelAdminActions = [
  { section: 0, label: 'Cài đặt kênh', icon: Settings },
  { section: 1, label: 'Quản lý phòng', icon: Hash },
  { section: 2, label: 'Thành viên & phân quyền', icon: Shield },
] satisfies { section: 0 | 1 | 2; label: string; icon: LucideIcon }[];

export interface SpaceWorkspaceProps {
  currentUser?: string;
  onLogout?: () => void;
}

function WorkspaceFooter({ connected, pingMs }: { connected?: boolean; pingMs: number | null }) {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void getVersion().then(value => { if (active) setVersion(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  if (connected === undefined && !version) return null;
  return <footer className="h-7 bg-ui-chrome border-t border-white/10 px-6 flex items-center justify-end gap-4 text-xs text-ui-muted shrink-0 z-30">
    {connected !== undefined && <div className="flex items-center gap-1.5">
      <Wifi
        className={connected ? "w-3 h-3 shrink-0 text-ui-signal" : "w-3 h-3 shrink-0"}
        role="img"
        aria-label={connected ? "Đã kết nối máy chủ" : "Đang kết nối lại…"}
      />
      {pingMs !== null && connected && <span className="tabular-nums">{pingMs} ms</span>}
    </div>}
    {version && <span>v{version}</span>}
  </footer>;
}

export interface ServerExtendedItem extends HomeServerItem {
  serverCode: string;
  inviteLink: string;
  isOwner: boolean;
}

import { WorkspaceNotifications, useNotifications, type Notice } from './workspace/workspace-notifications';

export function SpaceWorkspace(props: SpaceWorkspaceProps) {
  const backend = useBackend();
  const draftScope = backend ? `account:${backend.data.profile.user_id}` : 'preview';
  return <WorkspaceDrafts key={draftScope} scope={draftScope}><Workspace {...props} /></WorkspaceDrafts>;
}

function Workspace({
  currentUser = "Nguyễn Minh",
  onLogout,
}: SpaceWorkspaceProps) {
  const backend = useBackend();
  const [spellcheck] = useSpellcheck();
  const [lobbyRequested, setLobbyRequested] = useState(true);
  const sendLimit = useMessageSendLimit();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview");
  // DM không dùng kênh đang được giữ trong state làm ngữ cảnh.
  const [activeServerId, setActiveServerId] = useState<string>(backend?.data.channels[0]?.channel_id || "uiux");
  const [userSettingsOpen, setUserSettingsOpen] = useState(false);
  const [toolDialog, setToolDialog] = useState<'find' | 'help'>();
  const [channelPanel, setChannelPanel] = useState<'rooms' | 'members'>();
  const [dmFriendId, setDmFriendId] = useState<string>();
  const [noticeRoomId, setNoticeRoomId] = useState<string>();
  const [leavingChannel, setLeavingChannel] = useState(false);
  const recentKey = backend ? recentChannelsKey(backend.data.profile.user_id) : undefined;
  const [recentServerIds, setRecentServerIds] = useState(() => recentKey ? readRecentChannels(recentKey) : []);
  useEffect(() => { if (recentKey) writeRecentChannels(recentKey, recentServerIds); }, [recentKey, recentServerIds]);

  const [previewServers, setJoinedServers] = useState<ServerExtendedItem[]>([
    {
      id: "uiux",
      name: "Nhóm Đồ Án - UI/UX",
      shortName: "UI",
      category: "Đồ Án Tốt Nghiệp",
      membersCount: 12,
      onlineCount: 4,
      onlineDot: true,
      icon: LayoutGrid,
      serverCode: "WS-8849-VN",
      inviteLink: channelInviteUrl("ui-ux-k21-992a"),
      isOwner: true,
    },
    {
      id: "dev",
      name: "SpaceLess DEV & Backend",
      shortName: "DEV",
      category: "Kỹ Thuật Phần Mềm",
      membersCount: 18,
      onlineCount: 7,
      badge: 3,
      icon: Code2,
      serverCode: "WS-7102-DEV",
      inviteLink: channelInviteUrl("spaceless-dev-02"),
      isOwner: true,
    },
    {
      id: "sec",
      name: "Lab An Toàn Thông Tin",
      shortName: "SEC",
      category: "Nghiên Cứu Bảo Mật",
      membersCount: 24,
      onlineCount: 6,
      onlineDot: true,
      icon: ShieldAlert,
      serverCode: "WS-9011-SEC",
      inviteLink: channelInviteUrl("crypto-lab-sec"),
      isOwner: false,
    },
    {
      id: "game",
      name: "Hội Anh Em Chiến Game",
      shortName: "GG",
      category: "Cộng Đồng & Giải Trí",
      membersCount: 45,
      onlineCount: 11,
      icon: Gamepad2,
      serverCode: "WS-5540-GG",
      inviteLink: channelInviteUrl("gaming-chill-gg"),
      isOwner: false,
    },
  ]);

  const [previewChatChannels, setChatChannels] = useState<ChatChannelItem[]>([
    {
      id: "c1",
      name: "chung",
      tag: "CHÍNH",
      sub: "12 thành viên • 2 phút trước",
      badge: "3 mới",
    },
    {
      id: "c2",
      name: "thiet-ke-ui-ux",
      sub: "Design Sprint 4 • 15 phút trước",
      dot: true,
    },
    {
      id: "c3",
      name: "bao-cao-tien-do",
      sub: "Tự động 09:00 • 1 giờ trước",
    },
    {
      id: "c4",
      name: "tai-nguyen-assets",
      sub: "42 Files tài nguyên • Hôm qua",
    },
  ]);

  const [previewVoiceRooms, setVoiceRooms] = useState<VoiceRoomItem[]>([
    {
      id: "v1",
      name: "Sảnh Chill & Âm nhạc",
      sub: "Bot Lo-Fi • 2 người nghe",
    },
    {
      id: "v2",
      name: "Phòng Dev & Code Review",
      sub: "Phòng trống • Sẵn sàng",
    },
    {
      id: "v3",
      name: "Phòng Gaming & Giải trí",
      sub: "Cần quyền quản trị",
      locked: true,
    },
    {
      id: "v4",
      name: "Phòng Họp Nhóm",
      sub: "Thảo luận chung toàn nhóm",
    },
  ]);

  const [selectedChatChannel, setSelectedChatChannel] =
    useState<string>("chung");
  const [selectedChatRoomIds, setSelectedChatRoomIds] = useState<Record<string, string>>({});
  const [selectedVoiceRoomIds, setSelectedVoiceRoomIds] = useState<Record<string, string>>({});
  const [watchedParticipantId,setWatchedParticipantId]=useState<string>();
  const [previewCall, setPreviewCall] = useState<{ channelId: string; roomId: string; micMuted: boolean }>();
  const [pendingVoiceDestination, setPendingVoiceDestination] = useState<VoiceDestination>();
  const voiceSwitchPreferenceKey = `spaceless:voice-switch-confirmation:${backend?.data.profile.user_id ?? 'preview'}`;
  const [skipVoiceSwitchConfirmation, setSkipVoiceSwitchConfirmation] = useState(() => {
    try { return localStorage.getItem(voiceSwitchPreferenceKey) === 'skip'; }
    catch { return false; }
  });
  const [boardFocusRequest, setBoardFocusRequest] = useState<{ roomId: string; collaboration: VoiceRoomCollaboration }>();

  // States điều khiển Dropdown & Popup
  const [serverDropdownOpen, setServerDropdownOpen] = useState(false);
  const [notifDropdownOpen, setNotifDropdownOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [channelSettingsSection, setChannelSettingsSection] = useState<0 | 1 | 2>(0);
  const [createChannelModal, setCreateChannelModal] = useState<
    "chat" | "voice" | null
  >(null);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const roomCreationRequest = useRef<{ dismissed: boolean } | undefined>(undefined);
  const [quickPopupType, setQuickPopupType] = useState<
    "notifications" | "privacy" | "leave" | null
  >(null);

  const notificationState = useNotifications(notifDropdownOpen);

  const [toastPopup, setToastPopup] = useState<Notice | null>(null);

  // Tự động hiện 1 Popup thông báo mẫu sau khi vào app 2.5 giây
  useEffect(() => {
    if (backend) return;
    const timer = setTimeout(() => {
      setToastPopup({
        id: "toast_init",
        type: "DM",
        sender_id: "f1",
        sender: "Hoàng Đạt",
        target: "Tin nhắn riêng mới",
        text: "Minh ơi, khi nào vào app nhớ kiểm tra phần tin nhắn trực tiếp nhé!",
        time: "Vừa xong",
        unread: true,
      });
    }, 2500);
    return () => clearTimeout(timer);
  }, []);

  // Tự ẩn Toast sau 5 giây
  useEffect(() => {
    if (!toastPopup) return;
    const t = setTimeout(() => setToastPopup(null), 5000);
    return () => clearTimeout(t);
  }, [toastPopup]);

  // States bên trong Modal Mời bạn bè & Tạo kênh
  const [friendSearch, setFriendSearch] = useState("");
  const [invitedIds, setInvitedIds] = useState<string[]>([]);
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);
  const [inviteCopyError, setInviteCopyError] = useState('');
  const [copiedServerId, setCopiedServerId] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelDesc, setNewChannelDesc] = useState("");
  const [newChannelPrivate, setNewChannelPrivate] = useState(false);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('dialog:modal')) return;
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setServerDropdownOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const joinedServers: ServerExtendedItem[] = backend ? backend.data.channels.map(channel => ({ id: channel.channel_id, name: channel.channel_name, shortName: initials(channel.channel_name), category: "Kênh của bạn", desc: channel.description || "", membersCount: channel.members.length, onlineCount: 0, icon: LayoutGrid, serverCode: channel.channel_id, inviteLink: channel.join_mode === 'PRIVATE' ? '' : channelInviteUrl(channel.invite_code), isOwner: channel.role === "CREATOR" || channel.role === "MODERATOR" })) : previewServers;
  const channelsById = new Map(joinedServers.map(channel => [channel.id, channel]));
  const channelCodes = duplicateChannelCodes(joinedServers);
  const currentServer: ServerExtendedItem = joinedServers.find(s => s.id === activeServerId) || { id: "", name: "Chưa có kênh", shortName: "", category: "", membersCount: 0, onlineCount: 0, icon: LayoutGrid, serverCode: "", inviteLink: "", isOwner: false };
  const isInLobby = lobbyRequested || (activeTab !== "dm" && !currentServer.id);
  const isInDm = !isInLobby && activeTab === "dm";
  const voiceVisible = !isInLobby && activeTab === "voice";
  const channelContextId = !isInLobby && !isInDm ? currentServer.id : "";
  useEffect(() => {
    if (!channelContextId) return;
    setRecentServerIds(ids => ids[0] === channelContextId ? ids : [channelContextId, ...ids.filter(id => id !== channelContextId)]);
  }, [channelContextId]);
  const showChannelControls = Boolean(channelContextId);
  const chatChannels: ChatChannelItem[] = backend ? backend.data.rooms.filter(room => room.channel_id === currentServer.id && room.type === "TEXT").map(room => ({ id: room.room_id, name: room.room_name, sub: room.unread_count ? `${room.unread_count} tin chưa đọc` : "Phòng trò chuyện", badge: room.unread_count ? String(room.unread_count) : undefined })) : previewChatChannels;
  const activeVoiceRoomId = backend ? backend.voice.roomId
    : previewCall?.channelId === currentServer.id ? previewCall?.roomId : undefined;
  const connectingVoiceRoomId = backend && backend.voice.connection.kind !== 'idle' && backend.voice.connection.kind !== 'connected'
    ? backend.voice.connection.roomId : undefined;
  const voiceMembersByRoom = new Map<string, Map<string, VoiceRoomMember>>();
  const addVoiceMember = (roomId: string, member: VoiceRoomMember) => {
    const members = voiceMembersByRoom.get(roomId) ?? new Map<string, VoiceRoomMember>();
    members.set(member.id, member);
    voiceMembersByRoom.set(roomId, members);
  };
  if (backend) {
    const { profile, voice_states } = backend.data;
    for (const state of voice_states) {
      if (state.state !== "CONNECTED" || state.user_id === profile.user_id) continue;
      addVoiceMember(state.room_id, { id: state.user_id, name: backend.nameOf(state.user_id) });
    }
    if (activeVoiceRoomId) {
      addVoiceMember(activeVoiceRoomId, { id: profile.user_id, name: profile.full_name, isSelf: true });
    }
  } else {
    for (const room of previewVoiceRooms) {
      getPreviewVoiceRoom(room.name)?.participants.forEach((person, index) => {
        addVoiceMember(room.id, { id: 'preview-voice-' + index, name: person.name });
      });
    }
    if (activeVoiceRoomId) {
      addVoiceMember(activeVoiceRoomId, { id: 'preview-voice-self', name: currentUser, isSelf: true });
    }
  }
  const voiceRooms: VoiceRoomItem[] = backend
    ? backend.data.rooms.filter(room => room.channel_id === currentServer.id && room.type === "VOICE").map(room => ({
      id: room.room_id,
      name: room.room_name,
      sub: `${voiceMembersByRoom.get(room.room_id)?.size ?? 0} người trong phòng`,
    }))
    : previewVoiceRooms;
  const lastChatRoom = chatChannels.find(room => room.id === selectedChatRoomIds[currentServer.id]);
  const selectedChatRoom = chatChannels.find(room => room.id === noticeRoomId) ?? lastChatRoom ?? chatChannels[0];
  const currentChannel = backend?.data.channels.find(channel => channel.channel_id === currentServer.id);
  const channelMembers = backend
    ? (currentChannel?.members ?? []).map(member => ({ id: member.user_id, name: member.full_name, role: member.role }))
    : previewChannelMembers;
  const currentRole = currentChannel?.role ?? (currentServer.isOwner ? 'CREATOR' : 'MEMBER');
  const isCreator = currentRole === 'CREATOR' || currentRole === 'MODERATOR';
  const canInviteFriends = !backend || Boolean(currentChannel && (currentChannel.join_mode !== 'PRIVATE' || isCreator));
  const currentRoleLabel = currentRole === 'CREATOR' ? 'Chủ kênh' : currentRole === 'MODERATOR' ? 'Điều hành viên' : 'Thành viên';
  const selectedVoiceRoomItem = voiceRooms.find(room => room.id === selectedVoiceRoomIds[currentServer.id])
    ?? voiceRooms[0];
  const workspaceLocation = isInLobby ? 'Tổng quan' : isInDm ? 'Tin nhắn trực tiếp' : activeTab === 'overview'
    ? currentServer.name : voiceVisible ? selectedVoiceRoomItem?.name ?? 'Phòng thoại' : selectedChatRoom ? `#${selectedChatRoom.name}` : 'Phòng chat';
  useEffect(() => {
    const previous = document.title;
    document.title = `${workspaceLocation} — SpaceLess`;
    return () => { document.title = previous; };
  }, [workspaceLocation]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey || toolDialog || backend?.connected === false || document.querySelector('dialog:modal, :not(dialog)[aria-modal="true"]')) return;
      const find = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
      const help = !event.ctrlKey && !event.metaKey && event.key === 'F1';
      if (!find && !help) return;
      event.preventDefault();
      setToolDialog(find ? 'find' : 'help');
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [backend?.connected, toolDialog]);
  const callPhase = backend ? backend.voice.connection.kind : previewCall ? 'connected' : 'idle';
  const callRoomId = backend ? backend.voice.roomId : previewCall?.roomId;
  const backendCallRoom = backend?.data.rooms.find(room => room.room_id === callRoomId && room.type === 'VOICE');
  const callChannelId = backend ? backendCallRoom?.channel_id : previewCall?.channelId;
  const callRoomName = backend ? backendCallRoom?.room_name : previewVoiceRooms.find(room => room.id === callRoomId)?.name;
  const showCallBar = callPhase !== 'idle' && (!voiceVisible || callRoomId !== selectedVoiceRoomItem?.id || callChannelId !== currentServer.id);
  const micMuted = backend?.voice.micMuted ?? previewCall?.micMuted ?? false;
  const sharing = useScreenShare(previewCall?.channelId ?? "", previewCall?.roomId ?? "");
  const screenShares = backend ? backend.voice.shares : sharing.stream ? [{ owner: currentUser, stream: sharing.stream, isLocal: true }] : [];
  const localShare = screenShares.find(share => share.isLocal);
  const localCameraTrack = backend?.voice.participants.find(person => person.isLocal)?.cameraTrack;
  const outsideActiveVoiceRoom = !voiceVisible || activeVoiceRoomId !== selectedVoiceRoomItem?.id;

  useEffect(() => {
    if (roomCreationRequest.current) roomCreationRequest.current.dismissed = true;
    setServerDropdownOpen(false);
    setInviteModalOpen(false);
    setSettingsModalOpen(false);
    setCreateChannelModal(null);
    setQuickPopupType(null);
    setFriendSearch("");
    setInvitedIds([]);
    setCopiedServerId(false);
    setCopiedInviteLink(false);
    setNewChannelName("");
    setNewChannelDesc("");
    setNewChannelPrivate(false);
  }, [channelContextId]);

  useEffect(() => {
    if (!copiedServerId) return;
    const timeout = setTimeout(() => {
      setCopiedServerId(false);
      setServerDropdownOpen(false);
    }, 1000);
    return () => clearTimeout(timeout);
  }, [copiedServerId, channelContextId]);

  const navigate = (
    nextInLobby: boolean,
    nextTab: WorkspaceTab,
    nextServerId: string = activeServerId,
  ) => {
    if (nextInLobby || nextTab !== "dm") setDmFriendId(undefined);
    setServerDropdownOpen(false);
    setLobbyRequested(nextInLobby);
    setActiveTab(nextTab);
    setActiveServerId(nextServerId);
  };

  const openChatRoom = (id: string, channelId = currentServer.id) => {
    const name = backend ? backend.data.rooms.find(room => room.room_id === id && room.channel_id === channelId && room.type === 'TEXT')?.room_name
      : previewChatChannels.find(room => room.id === id)?.name;
    if (!name || !channelsById.has(channelId)) return;
    setNoticeRoomId(undefined);
    setSelectedChatRoomIds(ids => ({ ...ids, [channelId]: id }));
    setSelectedChatChannel(name);
    navigate(false, 'chat', channelId);
  };

  const voiceDestination = (roomId: string, channelId: string): VoiceDestination | undefined => {
    if (backend) {
      const room = backend.data.rooms.find(candidate => candidate.room_id === roomId && candidate.channel_id === channelId && candidate.type === 'VOICE');
      return room ? { roomId, channelId, name: room.room_name } : undefined;
    }
    const room = previewVoiceRooms.find(candidate => candidate.id === roomId);
    return room && channelsById.has(channelId) ? { roomId: room.id, channelId, name: room.name } : undefined;
  };

  const joinVoiceDestination = ({ roomId, channelId }: VoiceDestination) => {
    setPendingVoiceDestination(undefined);
    setSelectedVoiceRoomIds(ids => ({ ...ids, [channelId]: roomId }));
    if (backend) void backend.voice.join(roomId);
    else setPreviewCall(previous => previous?.roomId === roomId && previous.channelId === channelId
      ? previous : { channelId, roomId, micMuted: false });
    navigate(false, "voice", channelId);
  };

  const openVoiceRoom = (roomId: string, channelId = currentServer.id) => {
    const destination = voiceDestination(roomId, channelId);
    if (!destination) return;
    const switchingCall = backend
      ? (backend.voice.connection.kind === 'connected' || backend.voice.connection.kind === 'reconnecting') && backend.voice.connection.roomId !== roomId
      : previewCall && (previewCall.roomId !== roomId || previewCall.channelId !== channelId);
    if (switchingCall && !skipVoiceSwitchConfirmation) {
      setPendingVoiceDestination(destination);
      return;
    }
    joinVoiceDestination(destination);
  };

  const returnToActiveCall = callRoomId && callChannelId ? () => openVoiceRoom(callRoomId, callChannelId) : undefined;

  const suggestedChatRoom = lastChatRoom ?? chatChannels.find(room => room.badge) ?? chatChannels[0];
  const suggestedVoiceRoom = !suggestedChatRoom ? voiceRooms.find(room => room.id === activeVoiceRoomId)
    ?? voiceRooms.find(room => !room.locked && voiceMembersByRoom.get(room.id)?.size)
    ?? voiceRooms.find(room => !room.locked) : undefined;
  const entryRoom: ChannelEntryRoom | undefined = suggestedChatRoom ? {
    kind: 'chat',
    name: suggestedChatRoom.name,
    heading: lastChatRoom ? 'Quay lại phòng gần nhất' : suggestedChatRoom.badge ? 'Phòng có tin chưa đọc' : 'Bắt đầu trò chuyện',
    onOpen: () => openWorkspacePlace(() => openChatRoom(suggestedChatRoom.id)),
  } : suggestedVoiceRoom ? {
    kind: 'voice',
    name: suggestedVoiceRoom.name,
    heading: suggestedVoiceRoom.id === activeVoiceRoomId ? 'Cuộc gọi hiện tại' : 'Vào phòng thoại',
    detail: suggestedVoiceRoom.sub,
    onOpen: () => openWorkspacePlace(() => openVoiceRoom(suggestedVoiceRoom.id)),
  } : undefined;

  const confirmVoiceSwitch = (skipConfirmation: boolean) => {
    if (!pendingVoiceDestination) return;
    const destination = voiceDestination(pendingVoiceDestination.roomId, pendingVoiceDestination.channelId);
    if (!destination) { setPendingVoiceDestination(undefined); return; }
    if (skipConfirmation) {
      setSkipVoiceSwitchConfirmation(true);
      try { localStorage.setItem(voiceSwitchPreferenceKey, 'skip'); } catch {}
    }
    joinVoiceDestination(destination);
  };

  const leaveVoiceRoom = () => {
    setPendingVoiceDestination(undefined);
    if (backend) void backend.voice.leave();
    else {
      setPreviewCall(undefined);
      sharing.stop();
    }
  };

  const toggleVoiceMic = () => {
    if (backend) void backend.voice.mic();
    else setPreviewCall(previous => previous && { ...previous, micMuted: !previous.micMuted });
  };

  const handleGoBack = () => {
    if (isInLobby) return;
    if (isInDm && dmFriendId) setDmFriendId(undefined);
    else if (channelContextId && activeTab !== "overview") navigate(false, "overview");
    else navigate(true, "overview");
  };

  const toggleRoleForDemo = () => {
    if (backend) return;
    setJoinedServers((prev) =>
      prev.map((srv) =>
        srv.id === currentServer.id ? { ...srv, isOwner: !srv.isOwner } : srv,
      ),
    );
  };

  const handleUpdateServerProfile = (newName: string, newDesc: string) => {
    if (!isCreator) return;
    if (backend) {
      void backend.api.request(`/channels/${currentServer.id}`, "PATCH", { channel_name: newName.trim(), description: newDesc }).then(backend.refresh).catch(backend.report);
      return;
    }
    setJoinedServers((prev) =>
      prev.map((srv) =>
        srv.id === currentServer.id
          ? { ...srv, name: newName.trim() || srv.name, desc: newDesc }
          : srv,
      ),
    );
  };

  const resetRoomForm = () => {
    setNewChannelName("");
    setNewChannelDesc("");
    setNewChannelPrivate(false);
  };

  const dismissCreateRoom = () => {
    const request = roomCreationRequest.current;
    if (request && !request.dismissed) {
      request.dismissed = true;
      resetRoomForm();
    }
    setCreateChannelModal(null);
  };

  const handleCreateChannelOrRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (roomCreationRequest.current || !isCreator || !newChannelName.trim() || !createChannelModal) return;
    if (backend) {
      if (newChannelPrivate) { backend.report(new Error("Phòng riêng cần danh sách thành viên. Hãy tạo phòng công khai trước.")); return; }
      const request = { dismissed: false };
      roomCreationRequest.current = request;
      setCreatingRoom(true);
      try {
        await backend.api.request(`/channels/${currentServer.id}/rooms`, "POST", {
          room_name: newChannelName.trim(),
          type: createChannelModal === "chat" ? "TEXT" : "VOICE",
          is_private: false,
        });
        await backend.refresh();
        if (!request.dismissed) {
          resetRoomForm();
          setCreateChannelModal(null);
        }
      } catch (error) {
        backend.report(error);
      } finally {
        roomCreationRequest.current = undefined;
        setCreatingRoom(false);
      }
      return;
    }

    if (createChannelModal === "chat") {
      const slug = newChannelName.trim().toLowerCase().replace(/\s+/g, "-");
      setChatChannels((prev) => [
        ...prev,
        {
          id: `c_${Date.now()}`,
          name: slug,
          sub: newChannelDesc.trim() || "Kênh mới tạo • Vừa xong",
          dot: true,
        },
      ]);
    } else {
      setVoiceRooms((prev) => [
        ...prev,
        {
          id: `v_${Date.now()}`,
          name: newChannelName.trim(),
          sub: newChannelDesc.trim() || "Phòng thoại mới • Sẵn sàng",
          locked: newChannelPrivate,
        },
      ]);
    }

    resetRoomForm();
    setCreateChannelModal(null);
  };

  const openChannelSettings = (section: 0 | 1 | 2) => {
    if (!isCreator || !showChannelControls) return;
    setChannelSettingsSection(section);
    setSettingsModalOpen(true);
  };

  const handleCopyServerId = () => {
    navigator.clipboard?.writeText(currentServer.serverCode);
    setCopiedServerId(true);
  };

  const friendsList = backend ? backend.data.friends.map(person => ({ id: person.user_id, init: initials(person.full_name), name: person.full_name, username: `@${person.username}`, status: "Bạn bè" })) : [
    {
      id: "f1",
      init: "HĐ",
      name: "Hoàng Đạt",
      username: "@hoangdat",
      status: "Trực tuyến",
    },
    {
      id: "f2",
      init: "TH",
      name: "Thu Hà",
      username: "@thuha",
      status: "Trực tuyến",
    },
    {
      id: "f3",
      init: "QB",
      name: "Quốc Bảo",
      username: "@quocbao",
      status: "Trực tuyến",
    },
    {
      id: "f4",
      init: "MA",
      name: "Minh Anh",
      username: "@minhanh",
      status: "Trực tuyến",
    },
  ];

  const filteredFriends = friendsList.filter(friend => !currentChannel?.members.some(member => member.user_id === friend.id)).filter(
    (f) =>
      f.name.toLowerCase().includes(friendSearch.toLowerCase()) ||
      f.username.toLowerCase().includes(friendSearch.toLowerCase()),
  );

  const unreadCount = notificationState.unread;
  const openNotification = (notice: Notice) => {
    setNotifDropdownOpen(false);
    if (notice.type === 'DM') {
      setDmFriendId(notice.sender_id);
      navigate(false, 'dm');
    } else {
      const channelId = notice.channel_id || activeServerId;
      const roomId = backend
        ? backend.data.rooms.find(room => room.room_id === notice.room_id && room.channel_id === channelId && room.type === 'TEXT')?.room_id
        : previewChatChannels.find(room => room.name === notice.target)?.id;
      if (roomId) setSelectedChatRoomIds(ids => ({ ...ids, [channelId]: roomId }));
      setSelectedChatChannel(notice.target);
      setNoticeRoomId(roomId ?? notice.room_id);
      navigate(false, 'chat', channelId);
    }
  };

  const places: WorkspacePlace[] = [];
  if (toolDialog === 'find') {
    for (const channel of joinedServers) {
      places.push({ key: `channel:${channel.id}`, kind: 'channel', name: channel.name, detail: 'Kênh', open: () => navigate(false, 'overview', channel.id) });
    }
    if (backend) {
      for (const room of backend.data.rooms) {
        if (room.type !== 'TEXT' && room.type !== 'VOICE') continue;
        const channel = room.channel_id ? channelsById.get(room.channel_id) : undefined;
        if (!channel) continue;
        const kind = room.type === 'TEXT' ? 'chat' : 'voice';
        places.push({ key: `room:${room.room_id}`, kind, name: room.room_name, detail: `${kind === 'chat' ? 'Phòng chat' : 'Phòng thoại'} · ${channel.name}`,
          open: () => kind === 'chat' ? openChatRoom(room.room_id, channel.id) : openVoiceRoom(room.room_id, channel.id) });
      }
    } else if (currentServer.id) {
      for (const room of previewChatChannels) places.push({ key: `chat:${room.id}`, kind: 'chat', name: room.name, detail: `Phòng chat · ${currentServer.name}`, open: () => openChatRoom(room.id) });
      for (const room of previewVoiceRooms) {
        if (!room.locked) places.push({ key: `voice:${room.id}`, kind: 'voice', name: room.name, detail: `Phòng thoại · ${currentServer.name}`, open: () => openVoiceRoom(room.id) });
      }
    }
  }

  const focusWorkspaceContent = () => document.getElementById('workspace-main')?.focus({ preventScroll: true });
  const openWorkspacePlace = (open: () => void) => {
    open();
    requestAnimationFrame(() => { if (!document.querySelector('dialog:modal')) focusWorkspaceContent(); });
  };

  const closeChannelPanel = () => setChannelPanel(undefined);
  const roomNavigation = <ChannelSidebar
    channelId={currentServer.id}
    channelName={currentServer.name}
    activeTab={activeTab}
    chatRooms={chatChannels}
    voiceRooms={voiceRooms}
    selectedChatRoomId={selectedChatRoom?.id}
    selectedVoiceRoomId={selectedVoiceRoomItem?.id}
    activeVoiceRoomId={activeVoiceRoomId}
    connectingVoiceRoomId={connectingVoiceRoomId}
    voiceMembersByRoom={voiceMembersByRoom}
    onOverview={() => { closeChannelPanel(); navigate(false, 'overview'); }}
    onChatRoom={id => { closeChannelPanel(); openChatRoom(id); }}
    onVoiceRoom={id => { closeChannelPanel(); openVoiceRoom(id); }}
    onCreateRoom={isCreator ? type => { closeChannelPanel(); setCreateChannelModal(type); } : undefined}
  />;
  const memberNavigation = <ChannelMemberSidebar
    members={channelMembers}
    currentUserId={backend?.data.profile.user_id}
    presence={backend ? Object.fromEntries(Object.entries(backend.friendPresence).map(([id, entry]) => [id, entry.online])) : undefined}
    onOpenDm={id => { closeChannelPanel(); setDmFriendId(id); navigate(false, 'dm'); }}
  />;

  return (
    <UserInteractions channelId={channelContextId} onMessage={id=>{setDmFriendId(id);navigate(false,'dm')}} onVoice={openVoiceRoom} onWatchStream={setWatchedParticipantId}>
    <div spellCheck={spellcheck} className="space-workspace flex flex-col h-dvh w-full bg-ui-canvas text-ui-ink font-sans antialiased overflow-hidden relative">
      <a href="#workspace-main" onClick={event => { event.preventDefault(); focusWorkspaceContent(); }}
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-3 focus:z-[80] focus:rounded-lg focus:bg-ui-accent focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-ui-accent-ink">Đến nội dung chính</a>
      <WorkspacePreferences />
      {toolDialog && <WorkspaceToolsDialog key={toolDialog} mode={toolDialog} places={places} onClose={() => setToolDialog(undefined)} onOpenPlace={place => {
        setToolDialog(undefined);
        openWorkspacePlace(place.open);
      }} />}
      {pendingVoiceDestination && <VoiceSwitchDialog
        roomName={pendingVoiceDestination.name}
        onCancel={() => setPendingVoiceDestination(undefined)}
        onConfirm={confirmVoiceSwitch}
      />}
      {backend?.voice.collaboration && <VoiceBoardInvitationNotice collaboration={backend.voice.collaboration} onJoin={() => {
        const collaboration = backend.voice.collaboration;
        const room = backend.data.rooms.find(candidate => candidate.room_id === backend.voice.roomId);
        if (!room?.channel_id || !collaboration) return;
        openVoiceRoom(room.room_id, room.channel_id);
        setBoardFocusRequest({ roomId: room.room_id, collaboration });
      }} />}
      {/* POPUP TOAST THÔNG BÁO NỔI KHI CÓ TIN NHẮN MỚI */}
      {toastPopup && (
        <div className="absolute top-[4.25rem] right-3 sm:right-6 z-[55] w-80 max-w-[calc(100%-1.5rem)] p-3.5 rounded-xl bg-ui-panel/95 backdrop-blur-xl border border-ui-accent/50 shadow-[0_15px_40px_rgba(0,0,0,0.45)] flex items-start gap-3">
          <button
            type="button"
            aria-label={`Mở thông báo của ${toastPopup.sender}`}
            onClick={() => {
              openNotification(toastPopup);
              setToastPopup(null);
            }}
            className="absolute inset-0 rounded-2xl"
          />
          <div className="w-9 h-9 rounded-xl bg-ui-accent text-ui-accent-ink font-bold text-xs grid place-items-center shrink-0">
            <Bell className="w-4 h-4 shrink-0" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ui-ink truncate">
                {toastPopup.sender}
              </span>
              <span className="text-xs text-ui-signal shrink-0">
                {toastPopup.time}
              </span>
            </div>
            <div className="text-xs text-ui-accent truncate">
              {toastPopup.target}
            </div>
            <p className="text-xs text-ui-muted truncate mt-0.5">
              {toastPopup.text}
            </p>
          </div>
          <button
            onClick={() => setToastPopup(null)}
            aria-label="Đóng thông báo"
              className="workspace-icon-button relative workspace-corner-control text-ui-muted hover:text-ui-ink hover:bg-white/10"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 1. TOP NAVIGATION BAR */}
      <header className="workspace-topbar min-h-15 px-3 sm:px-5 border-b border-white/10 bg-ui-chrome flex items-center justify-between gap-2 sm:gap-4 shrink-0 z-50">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
          <div className={`workspace-brand ${isInLobby ? '' : 'workspace-brand-in-context'}`}><SpaceLessMark /><span>SpaceLess</span></div>
          {!isInLobby && <button
            onClick={handleGoBack}
            title="Quay lại một cấp"
            className="workspace-icon-button rounded-lg text-ui-muted hover:bg-ui-raised hover:text-ui-ink"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
          </button>}

          {showChannelControls && <div className="relative min-w-0" ref={dropdownRef} onKeyDown={event => {
            if (event.key !== 'Escape' || !serverDropdownOpen) return;
            event.preventDefault();
            setServerDropdownOpen(false);
            dropdownRef.current?.querySelector('button')?.focus({ preventScroll: true });
          }}>
            <button
              onClick={() => setServerDropdownOpen((v) => !v)}
              aria-label={`Tùy chọn kênh: ${currentServer.name}`}
              aria-expanded={serverDropdownOpen}
              aria-controls={serverDropdownOpen ? 'channel-options-menu' : undefined}
              className={`workspace-action max-w-full flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl transition border font-semibold ${
                serverDropdownOpen
                  ? "bg-ui-raised border-ui-accent/60 text-ui-ink"
                  : "bg-ui-panel hover:bg-ui-raised border-white/10 text-ui-ink"
              }`}
            >
              <span className="w-2 h-2 shrink-0 rounded-full bg-ui-accent" />
              <span className="hidden max-w-40 truncate sm:inline">{currentServer.name}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-ui-muted transition-transform duration-200 ${
                  serverDropdownOpen ? "rotate-180 text-ui-accent" : ""
                }`}
              />
            </button>

            {/* SERVER DROPDOWN MENU */}
            {serverDropdownOpen && (
              <div id="channel-options-menu" className="absolute left-0 top-full z-50 mt-16 w-64 max-w-[calc(100vw-5rem)] max-h-[calc(100dvh-10rem)] space-y-1 overflow-y-auto overscroll-contain rounded-2xl border border-white/15 bg-ui-chrome/98 p-2 shadow-[0_20px_60px_rgba(0,0,0,0.85)] backdrop-blur-xl sm:mt-2">
                <div className="px-3 py-2 rounded-xl bg-ui-panel/70 border border-white/5 flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-ui-muted">
                    Vai trò:
                  </span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full font-bold flex items-center gap-1 ${
                      isCreator
                        ? "bg-ui-signal/20 text-ui-signal"
                        : "bg-white/10 text-ui-muted"
                    }`}
                  >
                    {currentRole === 'CREATOR' ? <Crown className="w-3 h-3 shrink-0" /> : currentRole === 'MODERATOR' ? <Shield className="w-3 h-3 shrink-0" /> : null}
                    {currentRoleLabel}
                  </span>
                </div>

                {canInviteFriends && <button
                  aria-haspopup="dialog"
                  onClick={() => setInviteModalOpen(true)}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-ui-accent hover:bg-ui-accent hover:text-ui-accent-ink flex items-center justify-between transition"
                >
                  <span>Mời vào Kênh</span>
                  <UserPlus className="w-4 h-4 shrink-0" />
                </button>}

                {isCreator && (
                  <div role="group" aria-label="Quản trị kênh" className="space-y-1 border-t border-white/10 pt-1">
                    {channelAdminActions.map(({ section, label, icon: Icon }) => <button
                      key={section}
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => openChannelSettings(section)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-ui-ink hover:bg-white/10"
                    >
                      <span>{label}</span>
                      <Icon aria-hidden="true" className="size-4 shrink-0 text-ui-muted" />
                    </button>)}
                  </div>
                )}

                <div className="h-[1px] bg-white/10 my-1" />

                <button
                   aria-haspopup="dialog"
                   onClick={() => setQuickPopupType("notifications")}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-medium text-ui-ink hover:bg-white/10 flex items-center justify-between transition"
                >
                  <span>Cài đặt thông báo</span>
                  <Bell className="w-4 h-4 text-ui-muted shrink-0" />
                </button>

                <button
                   aria-haspopup="dialog"
                   onClick={() => setQuickPopupType("privacy")}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-medium text-ui-ink hover:bg-white/10 flex items-center justify-between transition"
                >
                  <span>Cài đặt bảo mật</span>
                  <Shield className="w-4 h-4 text-ui-signal shrink-0" />
                </button>

                <div className="h-[1px] bg-white/10 my-1" />

                <button
                   aria-haspopup="dialog"
                   onClick={() => setQuickPopupType("leave")}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/20 hover:text-red-300 flex items-center justify-between transition"
                >
                  <span>Rời khỏi kênh</span>
                  <LeaveIcon className="w-4 h-4 shrink-0" />
                </button>

                <div className="h-[1px] bg-white/10 my-1" />

                <button
                  onClick={handleCopyServerId}
                  className="w-full px-3 py-2 rounded-xl text-xs font-medium text-ui-muted hover:bg-white/10 hover:text-ui-ink flex items-center justify-between transition"
                >
                  <span>
                    {copiedServerId ? "Đã sao chép ID!" : "Sao chép ID Kênh"}
                  </span>
                  {copiedServerId ? (
                    <Check className="w-4 h-4 text-ui-signal shrink-0" />
                  ) : (
                    <Copy className="w-4 h-4 shrink-0" />
                  )}
                </button>
                {!backend && <button type="button" onClick={toggleRoleForDemo}
                  className="w-full rounded-xl px-3 py-2 text-left text-xs font-medium text-ui-secondary hover:bg-white/10">
                  {isCreator ? 'Xem thử vai trò thành viên' : 'Xem thử vai trò chủ kênh'}
                </button>}
              </div>
            )}
          </div>}

          <nav aria-label="Đường dẫn hiện tại" className={`min-w-0 items-center gap-1 whitespace-nowrap text-xs sm:gap-2 sm:text-sm text-ui-secondary ${isInLobby ? 'sr-only' : 'flex'}`}>
            {isInLobby ? (
              <span aria-current="page" className="font-semibold text-ui-accent">Tổng quan</span>
            ) : (
              <>
                <button onClick={() => navigate(true, "overview")} className="min-h-8 hover:text-ui-accent">Tổng quan</button>
                <span aria-hidden="true" className="text-white/20">/</span>
                {isInDm ? (
                  <span aria-current="page" className="font-semibold text-ui-signal">Tin nhắn trực tiếp</span>
                ) : (
                  activeTab === 'overview' ? <span aria-current="page" className="font-semibold text-ui-ink">Hồ sơ kênh</span> : <>
                    <button type="button" aria-label="Về hồ sơ kênh" onClick={() => navigate(false, 'overview')} className="hidden min-h-8 shrink-0 hover:text-ui-accent lg:block">Hồ sơ kênh</button>
                    <span aria-hidden="true" className="hidden shrink-0 text-white/20 lg:inline">/</span>
                    <span aria-current="page" className="truncate font-semibold text-ui-ink" title={workspaceLocation}>{workspaceLocation}</span>
                  </>
                )}
              </>
            )}
          </nav>
        </div>

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button type="button" aria-haspopup="dialog" aria-label="Tìm kênh hoặc phòng" aria-keyshortcuts="Control+K Meta+K" title="Tìm kênh hoặc phòng (Ctrl+K)"
            onClick={() => setToolDialog('find')} className="workspace-search workspace-icon-button rounded-lg border border-white/10 text-ui-secondary hover:bg-white/10"><Search size={17} aria-hidden="true" /><span className="hidden lg:block">Tìm kênh hoặc phòng</span><kbd className="hidden xl:block" aria-hidden="true">Ctrl K</kbd></button>
          <button type="button" aria-haspopup="dialog" aria-label="Trợ giúp" aria-keyshortcuts="F1" title="Trợ giúp (F1)"
            onClick={() => setToolDialog('help')} className="workspace-icon-button rounded-lg text-ui-secondary hover:bg-white/10"><CircleHelp size={17} aria-hidden="true" /></button>

          {/* NÚT CHUÔNG THÔNG BÁO + THANH THẢ XUỐNG CỠ BÉ */}
          <div className="relative" ref={notifRef} onKeyDown={event => {
            if (event.key === 'Escape' && notifDropdownOpen) {
              event.stopPropagation(); setNotifDropdownOpen(false);
              notifRef.current?.querySelector('button')?.focus();
            }
          }}>
            <button
              onClick={() => setNotifDropdownOpen((v) => !v)}
              aria-label={unreadCount ? `Thông báo (${unreadCount} chưa đọc)` : "Thông báo"}
              aria-expanded={notifDropdownOpen}
              className="workspace-icon-button relative p-2 workspace-corner-control text-ui-muted hover:bg-white/5 hover:text-ui-ink transition"
              title="Thông báo"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="min-w-[15px] h-[15px] px-1 rounded-full bg-ui-accent text-ui-accent-ink text-xs font-bold grid place-items-center absolute top-0.5 right-0.5">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifDropdownOpen && <WorkspaceNotifications state={notificationState} onOpen={openNotification}/>}
          </div>


        </div>
      </header>

      {showChannelControls && <div className="workspace-channel-tools sm:hidden" role="group" aria-label="Phòng và thành viên">
        <button type="button" aria-haspopup="dialog" onClick={() => setChannelPanel('rooms')}><ListTree size={17} aria-hidden="true" /> Danh sách phòng</button>
        {!voiceVisible && <button type="button" aria-haspopup="dialog" onClick={() => setChannelPanel('members')}><Users size={17} aria-hidden="true" /> Thành viên <span>{channelMembers.length}</span></button>}
      </div>}
      {channelPanel && showChannelControls && <ChannelModal labelledBy="channel-panel-title" onDismiss={closeChannelPanel} dismissOnBackdrop className="workspace-channel-panel">
        <header><h2 id="channel-panel-title">{channelPanel === 'rooms' ? 'Danh sách phòng' : 'Thành viên kênh'}</h2><button type="button" data-dialog-initial-focus aria-label="Đóng bảng kênh" className="workspace-icon-button rounded-lg hover:bg-white/10" onClick={closeChannelPanel}><X size={19} aria-hidden="true" /></button></header>
        {channelPanel === 'rooms' ? roomNavigation : memberNavigation}
      </ChannelModal>}

      {userSettingsOpen && <UserSettingsView currentUser={currentUser} onClose={() => setUserSettingsOpen(false)} onLogout={onLogout} />}

      {/* 2. DYNAMIC PAGE VIEW */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
        {isInLobby ? (
          <HomeHubView
            channelCodes={channelCodes}
            servers={recentServerIds.flatMap(id => { const channel = channelsById.get(id); return channel ? [channel] : []; })}
            availableServers={joinedServers}
            onSelectServer={srvId => openWorkspacePlace(() => navigate(false, "overview", srvId))}
            onOpenDm={(id) => {
              setDmFriendId(id);
              navigate(false, "dm");
            }}
            onQuickJoinVoice={(srvId, roomName) => {
              const roomId = backend
                ? backend.data.rooms.find(room => room.channel_id === srvId && room.type === 'VOICE' && room.room_name === roomName)?.room_id
                : previewVoiceRooms.find(room => room.name === roomName)?.id;
              if (roomId) openVoiceRoom(roomId, srvId);
            }}
          />
        ) : activeTab === "dm" ? (
          <DirectMessageView
            sendLimit={sendLimit}
            currentUser={currentUser}
            friendId={dmFriendId}
            onSelectFriend={setDmFriendId}
          />
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div className="hidden min-h-0 shrink-0 sm:flex">{roomNavigation}</div>
            {activeTab === "overview" && (
              <OverviewView
                channelId={currentServer.id}
                channelName={currentServer.name}
                description={currentServer.desc}
                memberCount={channelMembers.length}
                entryRoom={entryRoom}
                onCreateRoom={isCreator ? () => setCreateChannelModal('chat') : undefined}
              />
            )}
            {(activeTab === "chat" || voiceVisible) && (
              <section aria-label="Phòng chat" hidden={voiceVisible} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                <ChannelChatView
                  visible={!voiceVisible}
                  chatChannels={chatChannels}
                  channelId={currentServer.id}
                  roomId={selectedChatRoom?.id}
                  sendLimit={sendLimit}
                  currentUser={currentUser}
                  selectedChatChannel={selectedChatRoom?.name ?? selectedChatChannel}
                />
              </section>
            )}
            {(voiceVisible || (!backend && activeVoiceRoomId)) && (
              <section aria-label="Phòng thoại" hidden={!voiceVisible} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                <VoiceStageView
                  key={selectedVoiceRoomItem?.id}
                  channelId={currentServer.id}
                  visible={voiceVisible}
                  boardFocusRequest={boardFocusRequest?.roomId === selectedVoiceRoomItem?.id ? boardFocusRequest?.collaboration : undefined}
                  onBoardFocused={() => setBoardFocusRequest(undefined)}
                  roomId={selectedVoiceRoomItem?.id}
                  currentUser={currentUser}
                  onOpenInviteModal={canInviteFriends ? () => setInviteModalOpen(true) : undefined}
                  screenShares={screenShares}
                  watchedParticipantId={watchedParticipantId}
                  onShareStarted={backend ? backend.voice.publishScreen : sharing.start}
                  onStopSharing={backend ? () => void backend.voice.stopScreen() : sharing.stop}
                  onLeaveVoice={leaveVoiceRoom}
                  micMuted={micMuted}
                  onToggleMic={toggleVoiceMic}
                  onNavigate={() => navigate(false, selectedChatRoom ? "chat" : "overview")}
                  selectedVoiceRoom={selectedVoiceRoomItem?.name}
                />
              </section>
            )}
            {!voiceVisible && <div className="hidden min-h-0 shrink-0 sm:flex">{memberNavigation}</div>}
          </div>
        )}
      </div>

      {outsideActiveVoiceRoom && (localShare || localCameraTrack) && <aside
        aria-label={localShare ? "Màn hình chia sẻ thu nhỏ" : "Camera thu nhỏ"}
        className={`fixed right-4 z-40 w-64 max-w-[calc(100vw-32px)] shadow-xl ${showCallBar ? 'bottom-40' : 'bottom-28'}`}>
        {localShare ? <ShareVideo compact share={localShare} onStop={backend ? () => void backend.voice.stopScreen() : sharing.stop} onOpen={returnToActiveCall} />
          : localCameraTrack && <div className="overflow-hidden rounded-xl border border-white/15 bg-ui-panel">
            <div className="[&>div]:mb-0 [&>div]:rounded-none">
              <CameraVideo track={localCameraTrack} name="bạn" isLocal />
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-ui-ink">
              <span>Camera của bạn</span>
              {returnToActiveCall && <button type="button" onClick={returnToActiveCall} className="rounded-md px-2 py-1 hover:bg-white/10">Về phòng thoại</button>}
            </div>
          </div>}
      </aside>}

      {/* POPUP 1: MỜI BẠN BÈ */}
      {showChannelControls && canInviteFriends && inviteModalOpen && (
        <ChannelModal
          labelledBy="channel-invite-heading"
          dismissOnBackdrop
          onDismiss={() => setInviteModalOpen(false)}
          className="max-w-md overflow-y-auto workspace-corner-dialog bg-transparent p-0 backdrop:backdrop-blur-sm"
        >
          <div className="w-full workspace-corner-dialog bg-ui-panel border border-white/15 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 bg-ui-chrome border-b border-white/10 flex items-center justify-between">
              <h2 id="channel-invite-heading" className="text-sm font-bold text-ui-ink">
                Mời bạn bè vào {currentServer.name}
              </h2>
              <button
                aria-label="Đóng lời mời"
                onClick={() => setInviteModalOpen(false)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-ui-muted"
              >
                <X className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-ui-muted" />
                <input
                  type="text"
                  aria-label="Tìm bạn bè"
                  data-dialog-initial-focus
                  value={friendSearch}
                  onChange={(e) => setFriendSearch(e.target.value)}
                  placeholder="Tìm kiếm bạn bè..."
                  className="w-full bg-ui-canvas border border-white/10 rounded-xl pl-9 pr-4 py-2 text-xs text-ui-ink outline-none"
                />
              </div>

              <div className="max-h-56 overflow-y-auto space-y-2">
                {filteredFriends.map((fr) => {
                  const inviteKey = currentServer.id + ':' + fr.id;
                  const isInvited = invitedIds.includes(inviteKey) || backend?.data.invitations.some(
                    invitation => invitation.channel_id === currentServer.id && invitation.invitee_id === fr.id,
                  );
                  return (
                    <div
                      key={fr.id}
                      className="p-2.5 rounded-xl bg-ui-canvas/80 border border-white/5 flex items-center justify-between"
                    >
                      <div {...userTarget(fr.id,fr.name)} role="button" tabIndex={0} aria-label={`Xem hồ sơ ${fr.name}`} className="flex cursor-pointer items-center gap-3 rounded-md focus-visible:outline-2 focus-visible:outline-ui-accent">
                        <div className="relative shrink-0 w-9 h-9 rounded-full bg-ui-raised text-ui-accent text-xs font-bold grid place-items-center">
                          <PreviewAvatar userId={fr.id} name={fr.name} initials={fr.init} />
                        </div>
                        <div>
                          <div className="text-xs font-bold text-ui-ink">
                            {fr.name}
                          </div>
                          <div className="text-xs text-ui-muted">
                            {fr.username}
                          </div>
                        </div>
                      </div>

                      <button
                        disabled={isInvited}
                        onClick={async () => {
                          if (isInvited) return;
                          setInvitedIds(previous => [...previous, inviteKey]);
                          if (backend) {
                            try {
                              await backend.api.request(`/channels/${currentServer.id}/invitations`, "POST", { target_user_id: fr.id });
                              await backend.refresh();
                            } catch (error) {
                              backend.report(error);
                            } finally {
                              setInvitedIds(previous => previous.filter(key => key !== inviteKey));
                            }
                          }
                        }}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                          isInvited
                            ? "bg-ui-signal/20 text-ui-signal"
                            : "bg-white/5 hover:bg-ui-accent text-ui-ink hover:text-ui-accent-ink border border-ui-accent/40"
                        }`}
                      >
                        {isInvited ? "Đã mời ✓" : "Mời"}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-white/10 space-y-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-ui-muted">
                  ĐƯỜNG DẪN MỜI CỦA MÁY CHỦ
                </label>
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Đường dẫn mời vào kênh"
                    type="text"
                    readOnly
                    value={currentServer.inviteLink}
                    className="flex-1 bg-ui-canvas border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-ui-signal outline-none"
                  />
                  <button
                    disabled={!currentServer.inviteLink}
                    onClick={async () => {
                      setInviteCopyError('');
                      try {
                        await navigator.clipboard.writeText(currentServer.inviteLink);
                        setCopiedInviteLink(true);
                        setTimeout(() => setCopiedInviteLink(false), 1800);
                      } catch { setInviteCopyError('Không sao chép được. Hãy chọn và sao chép liên kết trong ô bên cạnh.'); }
                    }}
                    className="px-4 py-2 rounded-xl bg-ui-accent text-ui-accent-ink text-xs font-bold shrink-0"
                  >
                    {copiedInviteLink ? "Đã chép" : "Sao chép"}
                  </button>
                </div>
                {!currentServer.inviteLink && <p role="status" className="text-xs text-ui-muted">Chưa có liên kết mời công khai cho kênh này.</p>}
                {inviteCopyError && <p role="alert" className="text-xs text-[#ffa8b5]">{inviteCopyError}</p>}
              </div>
            </div>
          </div>
        </ChannelModal>
      )}

      {/* POPUP 2: TẠO KÊNH / PHÒNG */}
      {showChannelControls && isCreator && createChannelModal && (
        <ChannelModal
          labelledBy="create-room-title"
          dismissOnBackdrop
          onDismiss={dismissCreateRoom}
          className="max-w-md overflow-y-auto workspace-corner-dialog bg-transparent p-0 backdrop:backdrop-blur-sm"
        >
          <div className="w-full workspace-corner-dialog bg-ui-panel border border-white/15 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-ui-chrome border-b border-white/10 flex items-center justify-between">
              <h2 id="create-room-title" className="text-sm font-bold text-ui-ink">
                {createChannelModal === "chat" ? "Tạo phòng chat" : "Tạo phòng thoại"}
              </h2>
              <button
                type="button"
                aria-label="Đóng tạo phòng"
                onClick={dismissCreateRoom}
                className="p-1.5 rounded-lg bg-white/5 text-ui-muted hover:bg-white/10"
              >
                <X className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <form
              onSubmit={handleCreateChannelOrRoom}
              className="p-5 space-y-4"
            >
              <div className="space-y-1.5">
                <label htmlFor="create-room-name" className="block text-xs font-bold uppercase tracking-wider text-ui-muted">
                  TÊN PHÒNG
                </label>
                <input
                  id="create-room-name"
                  data-dialog-initial-focus
                  type="text"
                  required
                  value={newChannelName}
                  onChange={(e) => setNewChannelName(e.target.value)}
                  placeholder="Nhập tên..."
                  className="w-full bg-ui-canvas border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-ui-ink outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="create-room-description" className="block text-xs font-bold uppercase tracking-wider text-ui-muted">
                  MÔ TẢ NGẮN
                </label>
                <input
                  id="create-room-description"
                  type="text"
                  value={newChannelDesc}
                  onChange={(e) => setNewChannelDesc(e.target.value)}
                  placeholder="Mô tả..."
                  className="w-full bg-ui-canvas border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-ui-ink outline-none"
                />
              </div>

              <div className="flex items-center justify-end pt-2 border-t border-white/10">
                <button
                  type="submit"
                  disabled={creatingRoom}
                  className="px-4 py-2 rounded-xl bg-ui-accent text-ui-accent-ink text-xs font-bold disabled:opacity-50"
                >
                  {creatingRoom ? "Đang tạo…" : "Tạo ngay"}
                </button>
              </div>
            </form>
          </div>
        </ChannelModal>
      )}

      {/* POPUP 3: THÔNG BÁO / BẢO MẬT / RỜI MÁY CHỦ */}
      {showChannelControls && quickPopupType && (
        <ChannelModal
          labelledBy="channel-quick-heading"
          describedBy={quickPopupType === 'leave' ? 'channel-leave-description' : undefined}
          alert={quickPopupType === 'leave'}
          dismissOnBackdrop
          onDismiss={() => setQuickPopupType(null)}
          className="max-w-md overflow-y-auto workspace-corner-dialog bg-transparent p-0 backdrop:backdrop-blur-sm"
        >
          <div className="w-full workspace-corner-dialog bg-ui-panel border border-white/15 shadow-2xl overflow-hidden p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h2 id="channel-quick-heading" className="text-sm font-bold text-ui-ink">
                {quickPopupType === "notifications" && "Cài đặt thông báo"}
                {quickPopupType === "privacy" && "Cài đặt bảo mật"}
                {quickPopupType === "leave" &&
                  `Rời khỏi ${currentServer.name}?`}
              </h2>
              <button type="button" aria-label="Đóng" onClick={() => setQuickPopupType(null)} className="workspace-icon-button rounded-lg text-ui-muted hover:bg-white/10">
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>

            {quickPopupType === "leave" ? (
              <div className="space-y-4">
                <p id="channel-leave-description" className="text-ui-muted">
                  Bạn có chắc chắn muốn rời khỏi kênh{" "}
                  <strong className="text-ui-ink">
                    {currentServer.name}
                  </strong>
                  ?
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    data-dialog-initial-focus
                    onClick={() => setQuickPopupType(null)}
                    className="px-4 py-2 rounded-xl bg-white/5 text-ui-ink"
                  >
                    Hủy
                  </button>
                  <button
                    disabled={leavingChannel}
                    onClick={async () => {
                      if (leavingChannel) return;
                      const id = currentServer.id;
                      setLeavingChannel(true);
                      try {
                        if (backend) await backend.api.request(`/channels/${id}/members/me`, 'DELETE');
                        else setJoinedServers(servers => servers.filter(server => server.id !== id));
                        setRecentServerIds(ids => ids.filter(recent => recent !== id));
                        setQuickPopupType(null);
                        navigate(true, 'overview');
                        await backend?.refresh();
                      } catch (error) { backend?.report(error); }
                      finally { setLeavingChannel(false); }
                    }}
                    className="px-4 py-2 rounded-xl bg-red-500 text-white font-bold disabled:opacity-50"
                  >
                    Rời kênh
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="p-3 rounded-xl bg-ui-canvas border border-white/10 flex items-center justify-between">
                  <span>Bật thông báo tin nhắn mới</span>
                  <input
                    type="checkbox"
                    defaultChecked
                    className="accent-ui-accent"
                  />
                </label>
                <label className="p-3 rounded-xl bg-ui-canvas border border-white/10 flex items-center justify-between">
                  <span>Cho phép thành viên cùng kênh nhắn tin riêng</span>
                  <input
                    type="checkbox"
                    defaultChecked
                    className="accent-ui-signal"
                  />
                </label>
                <div className="flex justify-end">
                  <button
                    onClick={() => setQuickPopupType(null)}
                    className="px-4 py-2 rounded-xl bg-ui-accent text-ui-accent-ink font-bold"
                  >
                    Lưu cài đặt
                  </button>
                </div>
              </div>
            )}
          </div>
        </ChannelModal>
      )}

      {/* POPUP 4: HỒ SƠ MÁY CHỦ & QUẢN LÝ PHÂN QUYỀN */}
      {showChannelControls && isCreator && settingsModalOpen && (
        <ChannelModal
          labelledBy="channel-settings-heading"
          dismissOnBackdrop
          onDismiss={() => setSettingsModalOpen(false)}
          className="max-w-[1280px] md:w-[calc(100%-4rem)] overflow-hidden rounded-3xl bg-transparent p-0 backdrop:backdrop-blur-sm"
        >
          <div className="w-full h-[85vh] rounded-3xl bg-ui-canvas border border-white/15 shadow-2xl overflow-hidden flex flex-col">
            <div className="h-13 px-6 bg-ui-chrome border-b border-white/10 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 text-xs">
                <span className="w-2.5 h-2.5 rounded-full bg-ui-accent" />
                <h2 id="channel-settings-heading" className="font-bold text-ui-ink">
                  Cài đặt kênh — {currentServer.name}
                </h2>
              </div>
              <button
                data-dialog-initial-focus
                onClick={() => setSettingsModalOpen(false)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-red-500/20 text-ui-muted hover:text-red-300 text-xs font-semibold transition"
              >
                <span>Đóng</span>
                <X className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:flex-row">
              <nav aria-label="Mục cài đặt kênh" className="flex shrink-0 flex-wrap gap-1 border-b border-white/10 bg-ui-chrome p-2 sm:w-48 sm:flex-col sm:border-r sm:border-b-0 sm:p-3">
                {channelAdminActions.map(({ section, label, icon: Icon }) => <button
                  key={section}
                  type="button"
                  aria-pressed={channelSettingsSection === section}
                  onClick={() => setChannelSettingsSection(section)}
                  className={`workspace-action flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold ${channelSettingsSection === section ? 'bg-ui-raised text-ui-ink' : 'text-ui-secondary hover:bg-white/10'}`}
                >
                  <Icon size={16} aria-hidden="true" className="shrink-0" />{label}
                </button>)}
              </nav>
              {backend && currentChannel ? <LiveChannelAdminView
                channel={currentChannel}
                rooms={backend.data.rooms.filter(room => room.channel_id === currentServer.id)}
                section={channelSettingsSection}
                onCreateRoom={setCreateChannelModal}
              /> : <AdminRolesView
                currentUser={currentUser}
                isCreator={isCreator}
                activeMenu={channelSettingsSection}
                serverName={currentServer.name}
                serverDesc={currentServer.desc}
                serverCode={currentServer.serverCode}
                inviteLink={currentServer.inviteLink}
                onUpdateServerProfile={handleUpdateServerProfile}
                chatRooms={chatChannels}
                voiceRooms={voiceRooms}
                onCreateRoom={setCreateChannelModal}
                onNavigate={(tab) => {
                  setSettingsModalOpen(false);
                  navigate(false, tab);
                }}
              />}
            </div>
          </div>
        </ChannelModal>
      )}

      {/* 5. DOWN-BAR (Đã xóa phần không gian làm việc, chỉ hiện icon mạng + số ping và số phiên bản) */}
      {showCallBar && <ActiveCallBar
        roomName={callRoomName ?? 'Phòng thoại'}
        phase={callPhase}
        micMuted={micMuted}
        onToggleMic={toggleVoiceMic}
        onReturn={callChannelId && callRoomName && channelsById.has(callChannelId) ? returnToActiveCall : undefined}
        onLeave={leaveVoiceRoom}
      />}
      <WorkspaceDock
        servers={joinedServers}
        channelCodes={channelCodes}
        settingsOpen={userSettingsOpen}
        currentChannelId={channelContextId}
        inLobby={isInLobby}
        inDm={isInDm}
        currentUser={currentUser}
        unreadDms={backend ? backend.data.dms.reduce((total, dm) => total + dm.unread_count, 0) : 2}
        previewSharingChannelId={!backend && sharing.stream ? previewCall?.channelId : undefined}
        onHome={() => navigate(true, "overview")}
        onDm={() => { setDmFriendId(undefined); navigate(false, "dm"); }}
        onChannel={id => navigate(false, "overview", id)}
        onSettings={() => setUserSettingsOpen(true)}
      />
      <WorkspaceFooter connected={backend?.connected} pingMs={backend?.pingMs ?? null} />
    </div>
    </UserInteractions>
  );
}
