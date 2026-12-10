import { useEffect, useId, useState } from "react";
import { Hash, ImagePlus, Volume2 } from "lucide-react";
import { errorText, type ApiRoom, type Channel } from "@/lib/api";
import { initials, useBackend } from "@/lib/workspace-backend";
import { UserIdentity } from './user-interactions';
import { PreviewServerPhoto } from './preview-images';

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
  const fileId=useId();
  const [icon,setIcon]=useState<{file:File;uploadId?:string}>();
  const [iconPreview,setIconPreview]=useState('');
  useEffect(()=>{if(!icon){setIconPreview('');return}const url=URL.createObjectURL(icon.file);setIconPreview(url);return()=>URL.revokeObjectURL(url)},[icon?.file]);
  useEffect(()=>{setIcon(undefined)},[channel.channel_id]);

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
  const saveIcon=async()=>{
    if(!icon||pending)return;
    setPending(true);setFeedback(undefined);
    try {
      const uploadId=icon.uploadId??await backend.api.uploadChannelIcon(channel.channel_id,icon.file);
      setIcon({file:icon.file,uploadId});
      await backend.api.request(channelPath,'PATCH',{icon_upload_id:uploadId});
      await backend.refresh();setIcon(undefined);
      setFeedback({section:0,text:'Đã đổi ảnh đại diện kênh.',failed:false});
    }catch(error){setFeedback({section:0,text:errorText(error),failed:true})}finally{setPending(false)}
  };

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
            <section aria-labelledby={fileId+'-title'} className="rounded-xl border border-ui-edge p-4">
              <h3 id={fileId+'-title'} className="text-sm font-semibold">Ảnh đại diện kênh</h3>
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <div className="relative grid size-20 shrink-0 place-items-center overflow-hidden rounded-2xl bg-ui-raised text-xl font-semibold">{initials(channel.channel_name)}{iconPreview?<img src={iconPreview} alt="Ảnh đại diện kênh đã chọn" className="absolute inset-0 h-full w-full object-cover"/>:<PreviewServerPhoto id={channel.channel_id}/>}</div>
                <div className="min-w-0 space-y-2"><label htmlFor={fileId} className={'inline-flex min-h-10 cursor-pointer items-center gap-2 '+actionClass}><ImagePlus size={16}/>Chọn ảnh đại diện</label><input id={fileId} type="file" accept="image/png,image/jpeg,image/webp" disabled={pending} className="sr-only" aria-label="Chọn ảnh đại diện kênh" onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(!file)return;if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>2_000_000||!file.size){setFeedback({section:0,text:'Chọn ảnh PNG, JPG hoặc WebP, tối đa 2 MB.',failed:true});return}setIcon({file});setFeedback(undefined)}}/><p className="text-xs leading-5 text-ui-secondary">PNG, JPG hoặc WebP · tối đa 2 MB.</p>{icon&&<p className="max-w-64 truncate text-xs text-ui-secondary">{icon.file.name}</p>}</div>
              </div>
              {icon&&<div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={pending} onClick={()=>void saveIcon()} className="min-h-10 rounded-lg bg-ui-accent px-4 text-sm font-semibold text-ui-accent-ink disabled:opacity-50">{pending?'Đang lưu ảnh…':'Lưu ảnh đại diện'}</button><button type="button" disabled={pending} onClick={()=>setIcon(undefined)} className={actionClass}>Hủy ảnh đã chọn</button></div>}
            </section>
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
                <UserIdentity userId={member.user_id} name={member.full_name} className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]"/>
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
