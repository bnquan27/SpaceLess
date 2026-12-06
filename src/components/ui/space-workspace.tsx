import React, { useState, useRef, useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import {
  Bell,
  ChevronDown,
  Search,
  Users,
  LayoutGrid,
  Plus,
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
} from "lucide-react";
import {
  WorkspaceTab,
  ChatChannelItem,
  VoiceRoomItem,
  VoiceRoomMember,
} from "./workspace/types";
import { OverviewView } from "./workspace/overview-view";
import { ChannelChatView } from "./workspace/channel-chat-view";
import { ChannelSidebar } from "./workspace/channel-sidebar";
import { ChannelMemberSidebar, previewChannelMembers } from "./workspace/channel-member-sidebar";
import { LiveChannelAdminView } from "./workspace/live-channel-admin-view";
import { useMessageSendLimit } from "@/lib/use-message-send-limit";
import { DirectMessageView } from "./workspace/direct-message-view";
import { getPreviewVoiceRoom, VoiceStageView } from "./workspace/voice-stage-view";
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
import { ShareVideo } from "./workspace/share-video";
import { useScreenShare } from "@/lib/use-screen-share";
import { useBackend, initials } from "@/lib/workspace-backend";
import { useSpellcheck } from "@/lib/spellcheck";
import { channelInviteUrl } from "@/lib/channel-invite";
import { VoiceSwitchDialog } from "./workspace/voice-switch-dialog";

type VoiceDestination = { roomId: string; channelId: string; name: string };

export interface SpaceWorkspaceProps {
  currentUser?: string;
  onLogout?: () => void;
}

function WorkspaceFooter({ pingMs }: { pingMs: number | null }) {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void getVersion().then(value => { if (active) setVersion(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return <footer className="h-7 bg-[#100d16] border-t border-white/10 px-6 flex items-center justify-end gap-4 text-xs text-[#b7aabe] shrink-0 z-30">
    <span className="text-[#a2d9d3] flex items-center gap-1 font-medium" title="Độ trễ" aria-label={pingMs === null ? 'Chưa đo được độ trễ' : `Độ trễ ${pingMs} mili giây`}>
      <Wifi className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{pingMs === null ? '—' : `${pingMs} ms`}</span>
    </span>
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
  return <Workspace key={backend?.data.profile.user_id ?? 'preview'} {...props} />;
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
  const [previewCall, setPreviewCall] = useState<{ channelId: string; roomId: string }>();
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
  const [settingsInitialMenu, setSettingsInitialMenu] = useState<0 | 1 | 2>(0);
  const [createChannelModal, setCreateChannelModal] = useState<
    "chat" | "voice" | null
  >(null);
  const [creatingRoom, setCreatingRoom] = useState(false);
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

  const joinedServers: ServerExtendedItem[] = backend ? backend.data.channels.map(channel => ({ id: channel.channel_id, name: channel.channel_name, shortName: initials(channel.channel_name), category: "Kênh của bạn", desc: channel.description || "", membersCount: channel.members.length, onlineCount: 0, icon: LayoutGrid, serverCode: channel.channel_id, inviteLink: channelInviteUrl(channel.invite_code), isOwner: channel.role === "CREATOR" || channel.role === "MODERATOR" })) : previewServers;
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
  const selectedChatRoom = chatChannels.find(room => room.id === noticeRoomId)
    ?? chatChannels.find(room => room.id === selectedChatRoomIds[currentServer.id])
    ?? chatChannels[0];
  const selectChatRoom = (id: string) => {
    const room = chatChannels.find(candidate => candidate.id === id);
    if (!room) return;
    setNoticeRoomId(undefined);
    setSelectedChatRoomIds(ids => ({ ...ids, [currentServer.id]: room.id }));
    setSelectedChatChannel(room.name);
  };
  const selectChatChannel = (name: string) => {
    const room = chatChannels.find(candidate => candidate.name === name);
    if (room) selectChatRoom(room.id);
  };
  const currentChannel = backend?.data.channels.find(channel => channel.channel_id === currentServer.id);
  const channelMembers = backend
    ? (currentChannel?.members ?? []).map(member => ({ id: member.user_id, name: member.full_name, role: member.role }))
    : previewChannelMembers;
  const currentRole = currentChannel?.role ?? (currentServer.isOwner ? 'CREATOR' : 'MEMBER');
  const isCreator = currentRole === 'CREATOR' || currentRole === 'MODERATOR';
  const currentRoleLabel = currentRole === 'CREATOR' ? 'Chủ kênh' : currentRole === 'MODERATOR' ? 'Điều hành viên' : 'Thành viên';
  const selectedVoiceRoomItem = voiceRooms.find(room => room.id === selectedVoiceRoomIds[currentServer.id])
    ?? voiceRooms[0];
  const sharing = useScreenShare(previewCall?.channelId ?? "", previewCall?.roomId ?? "");
  const screenShares = backend ? backend.voice.shares : sharing.stream ? [{ owner: currentUser, stream: sharing.stream, isLocal: true }] : [];
  const localShare = screenShares.find(share => share.isLocal);

  useEffect(() => {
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
    else setPreviewCall({ channelId, roomId });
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

  const handleCreateChannelOrRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingRoom || !isCreator || !newChannelName.trim() || !createChannelModal) return;
    if (backend) {
      if (newChannelPrivate) { backend.report(new Error("Phòng riêng cần danh sách thành viên. Hãy tạo phòng công khai trước.")); return; }
      setCreatingRoom(true);
      try {
        await backend.api.request(`/channels/${currentServer.id}/rooms`, "POST", {
          room_name: newChannelName.trim(),
          type: createChannelModal === "chat" ? "TEXT" : "VOICE",
          is_private: false,
        });
        await backend.refresh();
        setNewChannelName("");
        setNewChannelDesc("");
        setCreateChannelModal(null);
      } catch (error) {
        backend.report(error);
      } finally {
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

    setNewChannelName("");
    setNewChannelDesc("");
    setNewChannelPrivate(false);
    setCreateChannelModal(null);
  };

  const openChannelSettings = (section: 0 | 1 | 2) => {
    if (!isCreator || !showChannelControls) return;
    setSettingsInitialMenu(section);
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

  const filteredFriends = friendsList.filter(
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
      setSelectedChatChannel(notice.target);
      setNoticeRoomId(notice.room_id || undefined);
      navigate(false, 'chat', notice.channel_id || activeServerId);
    }
  };

  return (
    <div spellCheck={spellcheck} className="space-workspace flex flex-col h-dvh w-full bg-[#15121d] text-[#f4effa] font-sans antialiased overflow-hidden relative">
      <WorkspacePreferences />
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
        <div className="fixed top-16 right-3 sm:right-6 z-50 w-80 max-w-[calc(100%-1.5rem)] p-3.5 rounded-2xl bg-[#1c172c]/95 backdrop-blur-xl border border-[#c8b2f1]/50 shadow-[0_15px_40px_rgba(0,0,0,0.8)] flex items-start gap-3">
          <button
            type="button"
            aria-label={`Mở thông báo của ${toastPopup.sender}`}
            onClick={() => {
              openNotification(toastPopup);
              setToastPopup(null);
            }}
            className="absolute inset-0 rounded-2xl"
          />
          <div className="w-9 h-9 rounded-xl bg-[#c8b2f1] text-[#271737] font-bold text-xs grid place-items-center shrink-0">
            <Bell className="w-4 h-4 shrink-0" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#f4effa] truncate">
                {toastPopup.sender}
              </span>
              <span className="text-xs text-[#a2d9d3] shrink-0">
                {toastPopup.time}
              </span>
            </div>
            <div className="text-xs text-[#c8b2f1] truncate">
              {toastPopup.target}
            </div>
            <p className="text-xs text-[#b7aabe] truncate mt-0.5">
              {toastPopup.text}
            </p>
          </div>
          <button
            onClick={() => setToastPopup(null)}
            aria-label="Đóng thông báo"
              className="workspace-icon-button relative workspace-corner-control text-[#b7aabe] hover:text-[#f4effa] hover:bg-white/10"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 1. TOP NAVIGATION BAR */}
      <header className="min-h-14 px-3 pt-1 sm:pt-0 sm:px-6 border-b border-white/10 bg-[#120f19] flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-0 sm:gap-4 shrink-0 z-50">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
          {!isInLobby && <button
            onClick={handleGoBack}
            title="Quay lại một cấp"
            className="p-2 rounded-xl bg-[#1c172c] hover:bg-[#261e3a] border border-white/10 text-[#b7aabe] hover:text-[#f4effa] transition"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
          </button>}

          {showChannelControls && <div className="relative min-w-0" ref={dropdownRef}>
            <button
              onClick={() => setServerDropdownOpen((v) => !v)}
              aria-label={`Tùy chọn kênh: ${currentServer.name}`}
              aria-expanded={serverDropdownOpen}
              className={`workspace-action max-w-full flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl transition border font-semibold ${
                serverDropdownOpen
                  ? "bg-[#261e3a] border-[#c8b2f1]/60 text-[#f4effa]"
                  : "bg-[#1c172c] hover:bg-[#261e3a] border-white/10 text-[#f4effa]"
              }`}
            >
              <span className="w-2 h-2 shrink-0 rounded-full bg-[#c8b2f1]" />
              <span className="hidden max-w-40 truncate sm:inline">{currentServer.name}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#b7aabe] transition-transform duration-200 ${
                  serverDropdownOpen ? "rotate-180 text-[#c8b2f1]" : ""
                }`}
              />
            </button>

            {/* SERVER DROPDOWN MENU */}
            {serverDropdownOpen && (
              <div className="absolute left-0 top-full mt-16 sm:mt-2 w-64 max-w-[calc(100vw-5rem)] rounded-2xl bg-[#110e18]/98 backdrop-blur-xl border border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.85)] p-2 z-50 space-y-1">
                <div className="px-3 py-2 rounded-xl bg-[#1c172c]/70 border border-white/5 flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-[#b7aabe]">
                    Vai trò:
                  </span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full font-bold flex items-center gap-1 ${
                      isCreator
                        ? "bg-[#a2d9d3]/20 text-[#a2d9d3]"
                        : "bg-white/10 text-[#b7aabe]"
                    }`}
                  >
                    {currentRole === 'CREATOR' ? <Crown className="w-3 h-3 shrink-0" /> : currentRole === 'MODERATOR' ? <Shield className="w-3 h-3 shrink-0" /> : null}
                    {currentRoleLabel}
                  </span>
                </div>

                <button
                  onClick={() => {
                    setServerDropdownOpen(false);
                    setInviteModalOpen(true);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-[#c8b2f1] hover:bg-[#c8b2f1] hover:text-[#271737] flex items-center justify-between transition"
                >
                  <span>Mời vào Kênh</span>
                  <UserPlus className="w-4 h-4 shrink-0" />
                </button>

                {isCreator && (
                  <>
                    <button
                      onClick={() => {
                        setServerDropdownOpen(false);
                        setCreateChannelModal("chat");
                      }}
                      className="w-full px-3 py-2 rounded-xl text-xs font-medium text-[#f4effa] hover:bg-white/10 flex items-center justify-between transition"
                    >
                      <span>Tạo Kênh / Phòng mới</span>
                      <Plus className="w-4 h-4 text-[#a2d9d3] shrink-0" />
                    </button>
                  </>
                )}

                <div className="h-[1px] bg-white/10 my-1" />

                <button
                  onClick={() => {
                    setServerDropdownOpen(false);
                    setQuickPopupType("notifications");
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-medium text-[#f4effa] hover:bg-white/10 flex items-center justify-between transition"
                >
                  <span>Cài đặt thông báo</span>
                  <Bell className="w-4 h-4 text-[#b7aabe] shrink-0" />
                </button>

                <button
                  onClick={() => {
                    setServerDropdownOpen(false);
                    setQuickPopupType("privacy");
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-medium text-[#f4effa] hover:bg-white/10 flex items-center justify-between transition"
                >
                  <span>Cài đặt bảo mật</span>
                  <Shield className="w-4 h-4 text-[#a2d9d3] shrink-0" />
                </button>

                <div className="h-[1px] bg-white/10 my-1" />

                <button
                  onClick={() => {
                    setServerDropdownOpen(false);
                    setQuickPopupType("leave");
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/20 hover:text-red-300 flex items-center justify-between transition"
                >
                  <span>Rời khỏi kênh</span>
                  <LeaveIcon className="w-4 h-4 shrink-0" />
                </button>

                <div className="h-[1px] bg-white/10 my-1" />

                <button
                  onClick={handleCopyServerId}
                  className="w-full px-3 py-2 rounded-xl text-xs font-medium text-[#b7aabe] hover:bg-white/10 hover:text-[#f4effa] flex items-center justify-between transition"
                >
                  <span>
                    {copiedServerId ? "Đã sao chép ID!" : "Sao chép ID Kênh"}
                  </span>
                  {copiedServerId ? (
                    <Check className="w-4 h-4 text-[#a2d9d3] shrink-0" />
                  ) : (
                    <Copy className="w-4 h-4 shrink-0" />
                  )}
                </button>
              </div>
            )}
          </div>}

          <nav aria-label="Đường dẫn hiện tại" className="flex min-w-0 items-center gap-1 whitespace-nowrap text-xs sm:gap-2 sm:text-sm text-[#d4c9dd]">
            {isInLobby ? (
              <span aria-current="page" className="font-semibold text-[#c8b2f1]">Sảnh chờ</span>
            ) : (
              <>
                <button onClick={() => navigate(true, "overview")} className="min-h-8 hover:text-[#c8b2f1]">Sảnh chờ</button>
                <span aria-hidden="true" className="text-white/20">/</span>
                {isInDm ? (
                  <span aria-current="page" className="font-semibold text-[#a2d9d3]">Tin nhắn trực tiếp</span>
                ) : (
                  <button
                    onClick={() => navigate(false, "overview")}
                    aria-current={activeTab === "overview" ? "page" : undefined}
                    className="min-h-8 font-semibold text-[#f4effa] hover:text-[#c8b2f1]"
                  >
                    Kênh & Phòng
                  </button>
                )}
              </>
            )}
          </nav>
        </div>

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-2">
          {showChannelControls && <button
            disabled={!!backend}
            onClick={toggleRoleForDemo}
            title={backend ? currentRoleLabel : "Chuyển thử nghiệm Chủ kênh / Thành viên"}
            className={`hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
              isCreator
                ? "bg-[#a2d9d3]/15 border-[#a2d9d3]/40 text-[#a2d9d3]"
                : "bg-white/5 border-white/15 text-[#b7aabe]"
            }`}
          >
            {currentRole === 'CREATOR' ? <Crown className="w-3.5 h-3.5 shrink-0" /> : currentRole === 'MODERATOR' ? <Shield className="w-3.5 h-3.5 shrink-0" /> : <Users className="w-3.5 h-3.5 shrink-0" />}
            <span>{currentRoleLabel}</span>
          </button>}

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
              className="workspace-icon-button relative p-2 workspace-corner-control text-[#b7aabe] hover:bg-white/5 hover:text-[#f4effa] transition"
              title="Thông báo"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="min-w-[15px] h-[15px] px-1 rounded-full bg-[#c8b2f1] text-[#271737] text-xs font-bold grid place-items-center absolute top-0.5 right-0.5">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifDropdownOpen && <WorkspaceNotifications state={notificationState} onOpen={openNotification}/>}
          </div>


        </div>
      </header>

      {userSettingsOpen && <UserSettingsView currentUser={currentUser} onClose={() => setUserSettingsOpen(false)} onLogout={onLogout} />}

      {/* 2. DYNAMIC PAGE VIEW */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
        {isInLobby ? (
          <HomeHubView
            channelCodes={channelCodes}
            servers={recentServerIds.flatMap(id => { const channel = channelsById.get(id); return channel ? [channel] : []; })}
            onSelectServer={(srvId) => {
              navigate(false, "overview", srvId);
            }}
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
            <ChannelSidebar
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
              onOverview={() => navigate(false, "overview")}
              onChatRoom={id => { selectChatRoom(id); navigate(false, "chat"); }}
              onVoiceRoom={openVoiceRoom}
              onCreateRoom={isCreator ? setCreateChannelModal : undefined}
            />
            {activeTab === "overview" && (
              <OverviewView
                channelId={currentServer.id}
                serverName={currentServer.name}
                serverDescription={currentServer.desc}
                memberCount={channelMembers.length}
                currentUser={currentUser}
                isCreator={isCreator}
                onNavigate={(tab) =>
                  navigate(false, tab)
                }
                chatChannels={chatChannels}
                voiceRooms={voiceRooms}
                selectedChatChannel={selectedChatRoom?.name ?? selectedChatChannel}
                onSelectChatRoom={id => { selectChatRoom(id); navigate(false, "chat"); }}
                onSelectChatChannel={(chName) => {
                  selectChatChannel(chName);
                  navigate(false, "chat");
                }}
                onSelectVoiceRoomId={openVoiceRoom}
                onOpenInviteModal={() => setInviteModalOpen(true)}
                onOpenSettingsModal={(section = 0) => {
                  if (section === 0 || section === 1 || section === 2) openChannelSettings(section);
                }}
                onOpenCreateModal={(type) => setCreateChannelModal(type)}
              />
            )}
            {(activeTab === "chat" || voiceVisible) && (
              <section aria-label="Phòng chat" hidden={voiceVisible} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                <ChannelChatView
                  visible={!voiceVisible}
                  chatChannels={chatChannels}
                  roomId={backend ? selectedChatRoom?.id : undefined}
                  sendLimit={sendLimit}
                  currentUser={currentUser}
                  selectedChatChannel={selectedChatRoom?.name ?? selectedChatChannel}
                />
              </section>
            )}
            {(voiceVisible || (!backend && activeVoiceRoomId)) && (
              <section aria-label="Phòng đàm thoại" hidden={!voiceVisible} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                <VoiceStageView
                  key={selectedVoiceRoomItem?.id}
                  visible={voiceVisible}
                  boardFocusRequest={boardFocusRequest?.roomId === selectedVoiceRoomItem?.id ? boardFocusRequest?.collaboration : undefined}
                  onBoardFocused={() => setBoardFocusRequest(undefined)}
                  roomId={selectedVoiceRoomItem?.id}
                  currentUser={currentUser}
                  onOpenInviteModal={() => setInviteModalOpen(true)}
                  screenShares={screenShares}
                  onShareStarted={backend ? backend.voice.publishScreen : sharing.start}
                  onStopSharing={backend ? () => void backend.voice.stopScreen() : sharing.stop}
                  onLeaveVoice={leaveVoiceRoom}
                  onNavigate={() => navigate(false, selectedChatRoom ? "chat" : "overview")}
                  selectedVoiceRoom={selectedVoiceRoomItem?.name}
                />
              </section>
            )}
            {!voiceVisible && <ChannelMemberSidebar
              members={channelMembers}
              currentUserId={backend?.data.profile.user_id}
              onOpenDm={id => { setDmFriendId(id); navigate(false, "dm"); }}
            />}
          </div>
        )}
      </div>

      {localShare && (!voiceVisible || activeVoiceRoomId !== selectedVoiceRoomItem?.id) && <aside aria-label="Màn hình chia sẻ thu nhỏ" className="fixed bottom-28 right-4 z-40 w-64 max-w-[calc(100vw-32px)] shadow-xl">
        <ShareVideo compact share={localShare} onStop={backend ? () => void backend.voice.stopScreen() : sharing.stop} onOpen={() => {
          const room = backend?.data.rooms.find(room => room.room_id === backend.voice.roomId);
          if (room?.channel_id) openVoiceRoom(room.room_id, room.channel_id);
          else if (previewCall) openVoiceRoom(previewCall.roomId, previewCall.channelId);
        }} />
      </aside>}

      {/* POPUP 1: MỜI BẠN BÈ */}
      {showChannelControls && inviteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setInviteModalOpen(false)}
        >
          <div
              className="w-full max-w-md workspace-corner-dialog bg-[#1c172c] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#120f19] border-b border-white/10 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#f4effa]">
                Mời bạn bè vào {currentServer.name}
              </h3>
              <button
                aria-label="Đóng lời mời"
                onClick={() => setInviteModalOpen(false)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[#b7aabe]"
              >
                <X className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#b7aabe]" />
                <input
                  type="text"
                  value={friendSearch}
                  onChange={(e) => setFriendSearch(e.target.value)}
                  placeholder="Tìm kiếm bạn bè..."
                  className="w-full bg-[#15121d] border border-white/10 rounded-xl pl-9 pr-4 py-2 text-xs text-[#f4effa] outline-none"
                />
              </div>

              <div className="max-h-56 overflow-y-auto space-y-2">
                {filteredFriends.map((fr) => {
                  const isInvited = invitedIds.includes(fr.id);
                  return (
                    <div
                      key={fr.id}
                      className="p-2.5 rounded-xl bg-[#15121d]/80 border border-white/5 flex items-center justify-between"
                    >
                      <div className="flex items-center gap-3">
                        <div className="relative shrink-0 w-9 h-9 rounded-full bg-[#261e3a] text-[#c8b2f1] text-xs font-bold grid place-items-center">
                          <PreviewAvatar name={fr.name} initials={fr.init} />
                        </div>
                        <div>
                          <div className="text-xs font-bold text-[#f4effa]">
                            {fr.name}
                          </div>
                          <div className="text-xs text-[#b7aabe]">
                            {fr.username}
                          </div>
                        </div>
                      </div>

                      <button
                        onClick={async () => {
                          if (isInvited) return;
                          if (backend) {
                            try { await backend.api.request(`/channels/${currentServer.id}/invitations`, "POST", { target_user_id: fr.id }); setInvitedIds(previous => [...previous, fr.id]); await backend.refresh(); } catch (error) { backend.report(error); }
                          } else setInvitedIds([...invitedIds, fr.id]);
                        }}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                          isInvited
                            ? "bg-[#a2d9d3]/20 text-[#a2d9d3]"
                            : "bg-white/5 hover:bg-[#c8b2f1] text-[#f4effa] hover:text-[#271737] border border-[#c8b2f1]/40"
                        }`}
                      >
                        {isInvited ? "Đã mời ✓" : "Mời"}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-white/10 space-y-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-[#b7aabe]">
                  ĐƯỜNG DẪN MỜI CỦA MÁY CHỦ
                </label>
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Đường dẫn mời của máy chủ"
                    type="text"
                    readOnly
                    value={currentServer.inviteLink}
                    className="flex-1 bg-[#15121d] border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-[#a2d9d3] outline-none"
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
                    className="px-4 py-2 rounded-xl bg-[#c8b2f1] text-[#271737] text-xs font-bold shrink-0"
                  >
                    {copiedInviteLink ? "Đã chép" : "Sao chép"}
                  </button>
                </div>
                {!currentServer.inviteLink && <p role="status" className="text-xs text-[#b7aabe]">Chưa có liên kết mời công khai cho kênh này.</p>}
                {inviteCopyError && <p role="alert" className="text-xs text-[#ffa8b5]">{inviteCopyError}</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* POPUP 2: TẠO KÊNH / PHÒNG */}
      {showChannelControls && isCreator && createChannelModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!creatingRoom) setCreateChannelModal(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-room-title"
            className="w-full max-w-md workspace-corner-dialog bg-[#1c172c] border border-white/15 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#120f19] border-b border-white/10 flex items-center justify-between">
              <h3 id="create-room-title" className="text-sm font-bold text-[#f4effa]">
                {createChannelModal === "chat" ? "Tạo phòng chat" : "Tạo phòng thoại"}
              </h3>
              <button
                type="button"
                aria-label="Đóng tạo phòng"
                disabled={creatingRoom}
                onClick={() => setCreateChannelModal(null)}
                className="p-1.5 rounded-lg bg-white/5 text-[#b7aabe] disabled:opacity-50"
              >
                <X className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <form
              onSubmit={handleCreateChannelOrRoom}
              className="p-5 space-y-4"
            >
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-[#b7aabe]">
                  TÊN PHÒNG
                </label>
                <input
                  type="text"
                  required
                  value={newChannelName}
                  onChange={(e) => setNewChannelName(e.target.value)}
                  placeholder="Nhập tên..."
                  className="w-full bg-[#15121d] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-[#f4effa] outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-[#b7aabe]">
                  MÔ TẢ NGẮN
                </label>
                <input
                  type="text"
                  value={newChannelDesc}
                  onChange={(e) => setNewChannelDesc(e.target.value)}
                  placeholder="Mô tả..."
                  className="w-full bg-[#15121d] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-[#f4effa] outline-none"
                />
              </div>

              <div className="flex items-center justify-end pt-2 border-t border-white/10">
                <button
                  type="submit"
                  disabled={creatingRoom}
                  className="px-4 py-2 rounded-xl bg-[#c8b2f1] text-[#271737] text-xs font-bold disabled:opacity-50"
                >
                  {creatingRoom ? "Đang tạo…" : "Tạo ngay"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* POPUP 3: THÔNG BÁO / BẢO MẬT / RỜI MÁY CHỦ */}
      {showChannelControls && quickPopupType && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setQuickPopupType(null)}
        >
          <div
              className="w-full max-w-md workspace-corner-dialog bg-[#1c172c] border border-white/15 shadow-2xl overflow-hidden p-5 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-sm font-bold text-[#f4effa]">
                {quickPopupType === "notifications" && "Cài đặt thông báo"}
                {quickPopupType === "privacy" && "Cài đặt bảo mật"}
                {quickPopupType === "leave" &&
                  `Rời khỏi ${currentServer.name}?`}
              </h3>
              <button onClick={() => setQuickPopupType(null)}>
                <X className="w-4 h-4 text-[#b7aabe]" />
              </button>
            </div>

            {quickPopupType === "leave" ? (
              <div className="space-y-4">
                <p className="text-[#b7aabe]">
                  Bạn có chắc chắn muốn rời khỏi kênh{" "}
                  <strong className="text-[#f4effa]">
                    {currentServer.name}
                  </strong>
                  ?
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setQuickPopupType(null)}
                    className="px-4 py-2 rounded-xl bg-white/5 text-[#f4effa]"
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
                <label className="p-3 rounded-xl bg-[#15121d] border border-white/10 flex items-center justify-between">
                  <span>Bật thông báo tin nhắn mới</span>
                  <input
                    type="checkbox"
                    defaultChecked
                    className="accent-[#c8b2f1]"
                  />
                </label>
                <label className="p-3 rounded-xl bg-[#15121d] border border-white/10 flex items-center justify-between">
                  <span>Cho phép thành viên cùng kênh nhắn tin riêng</span>
                  <input
                    type="checkbox"
                    defaultChecked
                    className="accent-[#a2d9d3]"
                  />
                </label>
                <div className="flex justify-end">
                  <button
                    onClick={() => setQuickPopupType(null)}
                    className="px-4 py-2 rounded-xl bg-[#c8b2f1] text-[#271737] font-bold"
                  >
                    Lưu cài đặt
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* POPUP 4: HỒ SƠ MÁY CHỦ & QUẢN LÝ PHÂN QUYỀN */}
      {showChannelControls && isCreator && settingsModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 md:p-8"
          onClick={() => setSettingsModalOpen(false)}
        >
          <div
            className="w-full max-w-[1280px] h-[85vh] rounded-3xl bg-[#15121d] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-13 px-6 bg-[#120f19] border-b border-white/10 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 text-xs">
                <span className="w-2.5 h-2.5 rounded-full bg-[#c8b2f1]" />
                <span className="font-bold text-[#f4effa]">
                  Cài đặt Kênh — {currentServer.name}
                </span>
              </div>
              <button
                onClick={() => setSettingsModalOpen(false)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-red-500/20 text-[#b7aabe] hover:text-red-300 text-xs font-semibold transition"
              >
                <span>Đóng</span>
                <X className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <div className="flex-1 flex overflow-hidden">
              {backend && currentChannel ? <LiveChannelAdminView
                channel={currentChannel}
                rooms={backend.data.rooms.filter(room => room.channel_id === currentServer.id)}
                section={settingsInitialMenu}
                onCreateRoom={type => { setSettingsModalOpen(false); setCreateChannelModal(type); }}
              /> : <AdminRolesView
                currentUser={currentUser}
                isCreator={isCreator}
                initialMenu={settingsInitialMenu}
                serverName={currentServer.name}
                serverDesc={currentServer.desc}
                serverCode={currentServer.serverCode}
                inviteLink={currentServer.inviteLink}
                onUpdateServerProfile={handleUpdateServerProfile}
                onOpenCreateChannel={() => {
                  setSettingsModalOpen(false);
                  setCreateChannelModal("chat");
                }}
                onNavigate={(tab) => {
                  setSettingsModalOpen(false);
                  navigate(false, tab);
                }}
              />}
            </div>
          </div>
        </div>
      )}

      {/* 5. DOWN-BAR (Đã xóa phần không gian làm việc, chỉ hiện icon mạng + số ping và số phiên bản) */}
      <WorkspaceDock
        servers={joinedServers}
        channelCodes={channelCodes}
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
      <WorkspaceFooter pingMs={backend?.pingMs ?? null} />
    </div>
  );
}
