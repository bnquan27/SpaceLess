import { Crown, Shield, Users } from 'lucide-react';
import { initials } from '@/lib/workspace-backend';
import { PreviewAvatar } from './preview-images';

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
  onOpenDm: (id: string) => void;
}

export function ChannelMemberSidebar({ members, currentUserId, onOpenDm }: ChannelMemberSidebarProps) {
  return (
    <aside aria-label="Thành viên kênh" className="flex w-11 min-h-0 shrink-0 flex-col border-l border-white/10 bg-[#120f19] sm:w-40 lg:w-48 xl:w-64">
      <h2 className="flex shrink-0 flex-col items-center gap-1 px-1 py-3 text-xs font-semibold text-[#a2d9d3] sm:flex-row sm:gap-2 sm:px-3 sm:py-4 xl:px-5">
        <Users aria-hidden="true" className="size-4 shrink-0" />
        <span className="sr-only sm:not-sr-only">Thành viên</span>
        <span aria-label={members.length + ' thành viên'} className="text-[10px] text-[#b7aabe] sm:text-xs">{members.length}</span>
      </h2>

      {members.length === 0 ? <p className="sr-only px-3 text-xs text-[#b7aabe] sm:not-sr-only">Chưa có thành viên.</p> : (
        <ul aria-label="Danh sách thành viên kênh" tabIndex={0} data-channel-member-list className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-1 pb-3 [scrollbar-width:thin] sm:px-2 xl:px-4">
          {members.map(member => {
            const self = member.id === currentUserId;
            return (
              <li key={member.id}>
                <button
                  type="button"
                  disabled={self}
                  aria-label={self ? member.name + ' (Bạn)' : 'Nhắn tin với ' + member.name}
                  title={member.name}
                  onClick={() => onOpenDm(member.id)}
                  className={'flex min-h-10 w-full min-w-0 items-center justify-center gap-2 rounded-lg border px-0.5 py-1 text-left focus-visible:-outline-offset-2 sm:justify-start sm:px-2 ' + (
                    self ? 'border-[#c8b2f1]/40 bg-[#261e3a]/80' : 'border-transparent hover:border-white/10 hover:bg-[#30243f]'
                  )}
                >
                  <span className="relative grid size-7 shrink-0 place-items-center rounded-full bg-[#30243f] text-[10px] font-semibold text-[#c8b2f1] sm:size-8 sm:text-xs">
                    <PreviewAvatar userId={member.id} name={member.name} initials={initials(member.name)} />
                  </span>
                  <span className="hidden min-w-0 flex-1 wrap-anywhere text-xs font-medium sm:inline">{member.name}</span>
                  {member.role === 'CREATOR' && <Crown aria-label="Chủ kênh" className="hidden size-3.5 shrink-0 text-[#c8b2f1] sm:block" />}
                  {member.role === 'MODERATOR' && <Shield aria-label="Điều hành viên" className="hidden size-3.5 shrink-0 text-[#a2d9d3] sm:block" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
