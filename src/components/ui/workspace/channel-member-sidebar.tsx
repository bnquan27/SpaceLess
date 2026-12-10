import { Crown, Shield, Users } from 'lucide-react';
import { initials } from '@/lib/workspace-backend';
import { PreviewAvatar } from './preview-images';
import { userTarget } from './user-interactions';

export interface ChannelMember {
  id: string;
  name: string;
  role: string;
}

export const previewChannelMembers: ChannelMember[] = [
  { id: 'preview-owner', name: 'Nguyễn Minh', role: 'CREATOR' },
  { id: 'f1', name: 'Hoàng Đạt', role: 'MODERATOR' },
  { id: 'f2', name: 'Thu Hà', role: 'MEMBER' },
  { id: 'f3', name: 'Quốc Bảo', role: 'MEMBER' },
  { id: 'f4', name: 'Minh Anh', role: 'MEMBER' },
  { id: 'preview-long', name: 'Hoàng Long', role: 'MEMBER' },
  { id: 'preview-khoa', name: 'Đăng Khoa', role: 'MEMBER' },
  { id: 'preview-nghia', name: 'Tuấn Nghĩa', role: 'MEMBER' },
];

interface ChannelMemberSidebarProps {
  members: ChannelMember[];
  currentUserId?: string;
  presence?: Record<string, boolean>;
  onOpenDm: (id: string) => void;
}

export function ChannelMemberSidebar({ members, currentUserId, presence, onOpenDm }: ChannelMemberSidebarProps) {
  return (
    <aside aria-label="Thành viên kênh" className="workspace-member-sidebar flex w-full min-h-0 flex-col border-l border-white/10 bg-ui-chrome sm:w-36 lg:w-44 xl:w-56">
      <h2 className="flex shrink-0 items-center gap-2 px-4 py-4 text-xs font-semibold text-ui-secondary">
        <Users aria-hidden="true" className="size-4 shrink-0" />
        <span>Thành viên</span>
        <span aria-label={members.length + ' thành viên'} className="text-[10px] text-ui-muted sm:text-xs">{members.length}</span>
      </h2>

      {members.length === 0 ? <p className="px-4 pb-4 text-xs text-ui-muted">Chưa có thành viên.</p> : (
        <ul aria-label="Danh sách thành viên kênh" tabIndex={0} data-channel-member-list className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-2 pb-3 [scrollbar-width:thin] xl:px-4">
          {members.map(member => {
            const self = member.id === currentUserId;
            return (
              <li key={member.id}>
                <button
                  type="button"
                  {...userTarget(member.id,member.name)}
                  aria-label={'Xem hồ sơ ' + member.name + (self ? ' (Bạn)' : '')}
                  title={member.name}
                  onClick={() => onOpenDm(member.id)}
                  className={'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border px-2 py-1 text-left focus-visible:-outline-offset-2 ' + (
                    self ? 'border-ui-accent/40 bg-ui-raised/80' : 'border-transparent hover:border-white/10 hover:bg-ui-raised'
                  )}
                >
                  <span className="relative grid size-7 shrink-0 place-items-center rounded-full bg-ui-raised text-[10px] font-semibold text-ui-accent sm:size-8 sm:text-xs">
                    <PreviewAvatar userId={member.id} name={member.name} initials={initials(member.name)} />
                    {(self || presence?.[member.id] !== undefined) && (() => {
                      const online = self || presence?.[member.id];
                      const label = online ? 'Đang trực tuyến' : 'Ngoại tuyến';
                      return <span className="dm-presence-dot" data-presence={online ? 'online' : 'offline'} role="img" aria-label={label} title={label} />;
                    })()}
                  </span>
                  <span className="min-w-0 flex-1 wrap-anywhere text-xs font-medium">{member.name}</span>
                  {member.role === 'CREATOR' && <Crown aria-label="Chủ kênh" className="size-3.5 shrink-0 text-ui-accent" />}
                  {member.role === 'MODERATOR' && <Shield aria-label="Điều hành viên" className="size-3.5 shrink-0 text-ui-signal" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
