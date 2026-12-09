import { useState } from "react";
import { Hash, Volume2 } from "lucide-react";
import { errorText, type ApiRoom, type Channel } from "@/lib/api";
import { useBackend } from "@/lib/workspace-backend";

interface LiveChannelAdminViewProps {
  channel: Channel;
  rooms: ApiRoom[];
  section: 0 | 1 | 2;
  onCreateRoom: (type: "chat" | "voice") => void;
}

const headings = ["Cài đặt kênh", "Quản lý phòng", "Thành viên & phân quyền"];
const roleNames: Record<string, string> = {
  CREATOR: "Chủ kênh",
  MODERATOR: "Điều hành viên",
  MEMBER: "Thành viên",
};
const fieldClass = "min-w-0 rounded-lg border border-white/15 bg-ui-canvas px-3 py-2 text-sm text-ui-ink";
const actionClass = "workspace-action shrink-0 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-ui-secondary hover:bg-white/10 disabled:opacity-50";

export function LiveChannelAdminView({ channel, rooms, section, onCreateRoom }: LiveChannelAdminViewProps) {
  const backend = useBackend();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ section: number; text: string; failed: boolean }>();

  if (!backend || (channel.role !== "CREATOR" && channel.role !== "MODERATOR")) return null;

  const save = async (path: string, body: Record<string, string>) => {
    if (pending) return;
    setPending(true);
    setFeedback(undefined);
    try {
      await backend.api.request(path, "PATCH", body);
      await backend.refresh();
      setFeedback({ section, text: "Đã lưu thay đổi.", failed: false });
    } catch (error) {
      setFeedback({ section, text: errorText(error), failed: true });
    } finally {
      setPending(false);
    }
  };

  const channelPath = '/channels/' + channel.channel_id;

  return (
    <section className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-7" aria-labelledby="channel-admin-title">
      <div className="mx-auto max-w-3xl space-y-4">
        <h2 id="channel-admin-title" className="text-xl font-bold">{headings[section]}</h2>
        {section === 0 && (
          <form className="space-y-4" onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const name = String(data.get("name")).trim();
            const joinMode = String(data.get("join_mode"));
            if (name) void save(channelPath, {
              channel_name: name,
              description: String(data.get("description")),
              ...(joinMode !== channel.join_mode && { join_mode: joinMode }),
            });
          }}>
            <label className="grid gap-1.5 text-sm">
              Tên kênh
              <input name="name" required maxLength={100} defaultValue={channel.channel_name} className={fieldClass} />
            </label>
            <label className="grid gap-1.5 text-sm">
              Giới thiệu kênh
              <textarea name="description" rows={4} maxLength={2000} defaultValue={channel.description ?? ""} className={fieldClass} />
            </label>
            <label className="grid gap-1.5 text-sm">
              Quyền mời và tham gia kênh
              <select key={channel.join_mode} name="join_mode" defaultValue={channel.join_mode} className={fieldClass}>
                <option value="PUBLIC_LINK">Mặc định — mọi thành viên được mời bạn bè và chia sẻ liên kết công khai</option>
                <option value="PRIVATE">Riêng tư: chỉ chủ kênh và điều hành viên được mời</option>
              </select>
            </label>
            <button type="submit" disabled={pending} className={actionClass}>Lưu cài đặt</button>
          </form>
        )}
        {section === 1 && (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-haspopup="dialog" onClick={() => onCreateRoom("chat")} className={actionClass}>Tạo phòng chat</button>
              <button type="button" aria-haspopup="dialog" onClick={() => onCreateRoom("voice")} className={actionClass}>Tạo phòng thoại</button>
            </div>
            {rooms.length === 0 && <p className="text-sm text-ui-muted">Chưa có phòng trong kênh.</p>}
            <ul className="divide-y divide-white/10">
              {rooms.map(room => {
                const Icon = room.type === "VOICE" ? Volume2 : Hash;
                return (
                  <li key={room.room_id} className="py-2">
                    <form className="flex items-center gap-2" onSubmit={event => {
                      event.preventDefault();
                      const name = String(new FormData(event.currentTarget).get("name")).trim();
                      if (name && name !== room.room_name) {
                        void save(channelPath + '/rooms/' + room.room_id, { room_name: name });
                      }
                    }}>
                      <Icon className="size-4 shrink-0 text-ui-accent" aria-hidden="true" />
                      <input
                        key={room.room_name}
                        name="name"
                        required
                        maxLength={100}
                        defaultValue={room.room_name}
                        aria-label={'Tên phòng ' + room.room_name}
                        className={'flex-1 ' + fieldClass}
                      />
                      <button type="submit" disabled={pending} className={actionClass}>Lưu tên</button>
                    </form>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {section === 2 && (
          <ul className="divide-y divide-white/10">
            {channel.members.map(member => (
              <li key={member.user_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{member.full_name}</span>
                {channel.role === "CREATOR" && (member.role === "MEMBER" || member.role === "MODERATOR") ? (
                  <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
                    event.preventDefault();
                    const role = new FormData(event.currentTarget).get("role");
                    if ((role === "MEMBER" || role === "MODERATOR") && role !== member.role) {
                      void save(channelPath + '/members/' + member.user_id + '/role', { role });
                    }
                  }}>
                    <select key={member.role} name="role" defaultValue={member.role} aria-label={'Vai trò của ' + member.full_name} className={fieldClass}>
                      <option value="MEMBER">Thành viên</option>
                      <option value="MODERATOR">Điều hành viên</option>
                    </select>
                    <button type="submit" disabled={pending} className={actionClass}>Lưu vai trò</button>
                  </form>
                ) : (
                  <span className="text-sm text-ui-accent">{roleNames[member.role] ?? member.role}</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {feedback?.section === section && <p role={feedback.failed ? "alert" : "status"} className={feedback.failed ? "text-sm text-red-300" : "text-sm text-ui-signal"}>{feedback.text}</p>}
      </div>
    </section>
  );
}
