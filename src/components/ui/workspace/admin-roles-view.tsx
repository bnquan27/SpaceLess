import React, { useState, useEffect } from "react";
import { PreviewAvatar } from "./preview-images";
import { userTarget } from './user-interactions';
import {
  FolderGit2,
  Shield,
  Check,
  X,
  Plus,
  Hash,
  Copy,
  Cloud,
  Volume2,
  Layers,
  Lock,
  Save,
} from "lucide-react";
import type { ChatChannelItem, ViewProps, VoiceRoomItem } from "./types";

interface AdminExtendedProps extends ViewProps {
  activeMenu: 0 | 1 | 2;
  serverName?: string;
  serverDesc?: string;
  serverCode?: string;
  inviteLink?: string;
  onUpdateServerProfile?: (name: string, desc: string) => void;
  chatRooms: ChatChannelItem[];
  voiceRooms: VoiceRoomItem[];
  onCreateRoom: (type: "chat" | "voice") => void;
}

export const AdminRolesView: React.FC<AdminExtendedProps> = ({
  currentUser,
  isCreator = true,
  activeMenu,
  serverName = "Nhóm Đồ Án - UI/UX",
  serverDesc = "Nghiên cứu kiến trúc hệ thống, wireframe prototype đa nền tảng cho đồ án tốt nghiệp.",
  serverCode = "WS-8849-VN",
  inviteLink = "https://meet.space.vn/inv/ui-ux-k21-992a",
  onUpdateServerProfile,
  chatRooms,
  voiceRooms,
  onCreateRoom,
}) => {
  const [editName, setEditName] = useState(serverName);
  const [editDesc, setEditDesc] = useState(serverDesc);
  const [savedToast, setSavedToast] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  useEffect(() => {
    setEditName(serverName);
    setEditDesc(serverDesc);
  }, [serverName, serverDesc]);

  const handleSaveProfile = () => {
    if (!isCreator) return;
    onUpdateServerProfile?.(editName, editDesc);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  const handleCopy = (text: string, tag: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedText(tag);
    setTimeout(() => setCopiedText(null), 1800);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
      <div className="flex-1 min-w-0 overflow-y-auto px-4 lg:px-8 py-4 sm:py-6">
        {!isCreator && (
          <div className="max-w-[1250px] mx-auto mb-5 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-400/30 flex items-center justify-between text-xs text-amber-200">
            <span className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-300 shrink-0" />
              Bạn đang xem với tư cách <strong>Thành viên</strong>. Chỉ{" "}
              <strong>Chủ kênh</strong> mới có thể sửa hồ sơ kênh hoặc thêm phòng.
            </span>
          </div>
        )}

        {/* MỤC 0 & 1: HỒ SƠ MÁY CHỦ & QUẢN LÝ KÊNH PHÒNG (Đã bỏ cột Mã hóa E2E) */}
        {(activeMenu === 0 || activeMenu === 1) && (
          <div className="max-w-[1250px] mx-auto space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-ui-ink">
                {activeMenu === 0 ? "Cài đặt kênh" : "Quản lý phòng"}
              </h2>
              <p className="text-xs text-ui-muted mt-1">
                {activeMenu === 0 ? 'Chỉnh sửa tên và giới thiệu của kênh ' : 'Quản lý các phòng trong kênh '}
                <strong className="text-ui-ink">{editName}</strong>.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-6 items-start">
              {/* CỘT TRÁI (5/12): Hồ sơ Workspace */}
              {activeMenu === 0 && <div className="space-y-5">
                <div className="p-6 rounded-2xl bg-ui-panel border border-white/10 space-y-5 shadow-lg">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-ui-signal/15 border border-ui-signal/30 text-ui-signal grid place-items-center">
                        <Layers className="w-4 h-4 shrink-0" />
                      </div>
                      <h3 className="text-base font-bold text-ui-ink">
                        Hồ sơ kênh
                      </h3>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-ui-canvas border border-white/10 text-xs font-mono text-ui-muted">
                      ID: {serverCode}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="preview-channel-name" className="block text-xs font-bold uppercase tracking-wider text-ui-muted">
                      Tên kênh
                    </label>
                    <input
                      id="preview-channel-name"
                      type="text"
                      disabled={!isCreator}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className={`w-full bg-ui-canvas border border-white/10 rounded-xl px-3.5 py-2 text-xs font-semibold text-ui-ink outline-none ${
                        isCreator
                          ? "focus:border-ui-accent/50"
                          : "opacity-60 cursor-not-allowed"
                      }`}
                    />
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="preview-channel-description" className="block text-xs font-bold uppercase tracking-wider text-ui-muted">
                      Giới thiệu kênh
                    </label>
                    <textarea
                      id="preview-channel-description"
                      rows={3}
                      disabled={!isCreator}
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      className={`w-full bg-ui-canvas border border-white/10 rounded-xl p-3.5 text-xs text-ui-ink/90 leading-relaxed outline-none resize-none ${
                        isCreator
                          ? "focus:border-ui-accent/50"
                          : "opacity-60 cursor-not-allowed"
                      }`}
                    />
                  </div>

                  {isCreator && (
                    <div className="flex items-center justify-between pt-1">
                      {savedToast ? (
                        <span className="text-xs font-semibold text-ui-signal flex items-center gap-1">
                          <Check className="w-4 h-4 shrink-0" /> Đã lưu thay
                          đổi!
                        </span>
                      ) : (
                        <span className="text-xs text-ui-muted">
                          Thay đổi hiển thị trong bản xem thử
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={handleSaveProfile}
                        className="px-4 py-2 rounded-xl bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink text-xs font-bold flex items-center gap-1.5 transition shadow"
                      >
                        <Save className="w-3.5 h-3.5 shrink-0" />
                        <span>Lưu Hồ sơ</span>
                      </button>
                    </div>
                  )}

                  <div className="p-4 rounded-xl bg-ui-canvas/80 border border-white/10 space-y-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-ui-muted">
                      ĐƯỜNG DẪN MỜI THÀNH VIÊN
                    </label>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 bg-ui-panel border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-ui-signal truncate">
                        {inviteLink}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopy(inviteLink, "invite")}
                        className="p-2.5 rounded-xl bg-ui-panel hover:bg-ui-accent text-ui-muted hover:text-ui-accent-ink border border-white/10 transition shrink-0"
                      >
                        {copiedText === "invite" ? (
                          <Check className="w-4 h-4 shrink-0" />
                        ) : (
                          <Copy className="w-4 h-4 shrink-0" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-ui-panel border border-white/10 space-y-3 shadow-lg">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-ui-ink flex items-center gap-2">
                      <Cloud className="w-4 h-4 text-ui-signal shrink-0" />
                      Dung lượng Lưu trữ Nhóm
                    </span>
                    <span className="text-xs font-semibold text-ui-ink">
                      14.2 GB / 50 GB
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-ui-canvas overflow-hidden flex">
                    <div className="w-[35%] bg-ui-accent h-full" />
                  </div>
                </div>
              </div>}

              {activeMenu === 1 && <div className="p-6 rounded-2xl bg-ui-panel border border-white/10 space-y-5 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-ui-signal/15 border border-ui-signal/30 text-ui-signal grid place-items-center">
                      <FolderGit2 className="w-5 h-5 shrink-0" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-ui-ink">
                        Danh sách phòng
                      </h3>
                      <p className="text-xs text-ui-muted mt-0.5">
                        Phòng chat và phòng thoại trong kênh
                      </p>
                    </div>
                  </div>

                  {isCreator && <div className="flex flex-wrap gap-2">
                    <button type="button" aria-haspopup="dialog" onClick={() => onCreateRoom('chat')} className="workspace-action rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/10">Tạo phòng chat</button>
                    <button type="button" aria-haspopup="dialog" onClick={() => onCreateRoom('voice')} className="workspace-action rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/10">Tạo phòng thoại</button>
                  </div>}
                </div>
                {!chatRooms.length && !voiceRooms.length && <p className="text-sm text-ui-muted">Chưa có phòng trong kênh.</p>}
                <ul className="divide-y divide-white/10 border-t border-white/10">
                  {[{ rooms: chatRooms, Icon: Hash, label: 'Phòng chat' }, { rooms: voiceRooms, Icon: Volume2, label: 'Phòng thoại' }].flatMap(({ rooms, Icon, label }) => rooms.map(room => (
                    <li key={label + ':' + room.id} className="flex min-w-0 items-center gap-3 py-2.5">
                      <Icon size={16} aria-hidden="true" className="shrink-0 text-ui-accent" />
                      <span className="min-w-0 flex-1 wrap-anywhere text-sm font-semibold">{room.name}</span>
                      <span className="shrink-0 text-xs text-ui-muted">{label}</span>
                    </li>
                  )))}
                </ul>
              </div>}
            </div>
          </div>
        )}

        {/* MỤC 2: THÀNH VIÊN & MA TRẬN PHÂN QUYỀN */}
        {activeMenu === 2 && (
          <div className="max-w-[1250px] mx-auto grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 space-y-5">
              <div>
                <h2 className="text-2xl font-bold text-ui-ink">
                  Thành viên & phân quyền
                </h2>
                <p className="text-xs text-ui-muted mt-1">
                  Quản lý danh sách thành viên và vai trò trong kênh.
                </p>
              </div>

              <div className="rounded-2xl bg-ui-panel border border-white/10 overflow-hidden shadow-lg">
                <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-ui-ink">
                    Danh sách thành viên
                  </span>
                  {isCreator && (
                    <button className="px-3.5 py-1.5 rounded-xl bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink text-xs font-bold flex items-center gap-1.5 transition">
                      <Plus className="w-3.5 h-3.5 shrink-0" /> Cấp quyền mới
                    </button>
                  )}
                </div>

                <div className="divide-y divide-white/10">
                  {[
                    {
                      init: "TĐ",
                      name: "Trần Văn Tuấn Đình",
                      role: "Creator",
                      isOwnerRole: true,
                    },
                    {
                      init: "TA",
                      name: "Phạm Tuấn Anh",
                      role: "Moderator",
                      isOwnerRole: false,
                    },
                    {
                      init: "NQ",
                      name: "Bùi Nam Quân",
                      role: "Moderator",
                      isOwnerRole: false,
                    },
                    {
                      init: "NM",
                      name: `${currentUser} (Bạn)`,
                      role: isCreator ? "Creator" : "Member",
                      isOwnerRole: isCreator,
                    },
                  ].map((m, i) => (
                    <div
                      key={i}
                      className="px-5 py-4 flex items-center justify-between hover:bg-white/[0.02] transition"
                    >
                      <div {...userTarget(undefined,m.name)} role="button" tabIndex={0} aria-label={`Xem hồ sơ ${m.name}`} className="flex cursor-pointer items-center gap-3.5">
                        <div className="relative shrink-0 w-10 h-10 rounded-full bg-ui-raised border border-ui-accent/40 text-xs font-bold grid place-items-center text-ui-accent">
                          <PreviewAvatar name={m.name} initials={m.init} />
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-ui-ink">
                            {m.name}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                          m.isOwnerRole
                            ? "bg-ui-signal/15 text-ui-signal border-ui-signal/30"
                            : "bg-ui-accent/15 text-ui-accent border-ui-accent/30"
                        }`}
                      >
                        {m.role}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-bold flex items-center gap-2 text-ui-ink">
                <Shield className="w-4 h-4 text-ui-accent shrink-0" /> Ma trận
                Phân quyền
              </h3>
              {[
                {
                  title: "Chủ kênh",
                  badge: "Toàn quyền",
                  badgeColor: "text-ui-signal bg-ui-signal/15",
                  desc: "Người tạo kênh. Có thể sửa hồ sơ kênh, quản lý phòng và phân quyền.",
                  allowed: [
                    "Sửa hồ sơ kênh",
                    "Tạo hoặc xóa phòng",
                    "Quản lý Phân quyền",
                    "Xóa thành viên",
                  ],
                  denied: [],
                },
                {
                  title: "Điều hành viên (Moderator)",
                  badge: "Trung cấp",
                  badgeColor: "text-ui-accent bg-ui-accent/15",
                  desc: "Quản lý tin nhắn trong kênh và điều phối micro trong phòng thoại.",
                  allowed: ["Quản lý mic trong phòng thoại", "Xóa tin sai phạm"],
                  denied: ["Sửa hồ sơ kênh"],
                },
                {
                  title: "Thành viên (Member)",
                  badge: "Tiêu chuẩn",
                  badgeColor: "text-ui-muted bg-white/5",
                  desc: "Tham gia nhắn tin, gửi tệp và trò chuyện trong phòng thoại.",
                  allowed: ["Gửi tin nhắn & tệp", "Tham gia Phòng thoại"],
                  denied: ["Tạo phòng", "Sửa hồ sơ kênh"],
                },
              ].map((r, i) => (
                <div
                  key={i}
                  className="p-5 rounded-2xl bg-ui-panel border border-white/10 space-y-3 shadow-md"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs text-ui-ink">
                      {r.title}
                    </span>
                    <span
                      className={`text-xs px-2.5 py-0.5 rounded-full font-semibold ${r.badgeColor}`}
                    >
                      {r.badge}
                    </span>
                  </div>
                  <p className="text-xs text-ui-muted leading-relaxed">
                    {r.desc}
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-white/10">
                    {r.allowed.map((p, idx) => (
                      <div
                        key={idx}
                        className="text-xs text-ui-ink flex items-center gap-1.5"
                      >
                        <Check className="w-3 h-3 text-ui-signal shrink-0" />{" "}
                        {p}
                      </div>
                    ))}
                    {r.denied.map((p, idx) => (
                      <div
                        key={idx}
                        className="text-xs text-ui-muted/60 line-through flex items-center gap-1.5"
                      >
                        <X className="w-3 h-3 text-red-400/70 shrink-0" /> {p}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
