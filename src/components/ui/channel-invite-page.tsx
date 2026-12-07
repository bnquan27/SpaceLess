import { ExternalLink, Users } from 'lucide-react';
import { channelInviteCode } from '@/lib/channel-invite';
import { SpaceLessMark } from './space-login';

export function ChannelInvitePage() {
  const code = channelInviteCode(`spacelessapp://${window.location.pathname.slice(1)}`);
  return <main className="invite-page grid min-h-dvh place-items-center bg-ui-canvas px-5 py-10 font-sans text-ui-ink">
    <section aria-labelledby="invite-title" className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/15 bg-ui-panel">
      <div className="invite-brand flex items-center justify-between px-6 py-5 sm:px-9">
        <div className="workspace-brand"><SpaceLessMark /><span>SpaceLess<span>App</span></span></div>
        <Users size={22} className="text-ui-accent" aria-hidden="true" />
      </div>
      <div className="p-6 sm:p-9">
        <h1 id="invite-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">{code ? 'Bạn được mời tham gia kênh' : 'Liên kết mời không hợp lệ'}</h1>
        {code ? <>
          <p className="mt-4 text-sm leading-6 text-ui-secondary">Mở SpaceLessApp để đăng nhập và xác nhận tham gia. Ứng dụng sẽ kiểm tra lời mời trước khi bạn vào kênh.</p>
          <a href={`spacelessapp://invite/${code}`} className="ui-primary-action mt-6 w-full justify-center">Mở SpaceLessApp<ExternalLink size={16} aria-hidden="true" /></a>
          <p className="mt-6 text-sm leading-6 text-ui-secondary">Chưa cài ứng dụng? Hãy nhờ người mời gửi bản cài SpaceLessApp. Sau khi cài, mở lại liên kết này.</p>
          <details className="mt-5 text-sm text-ui-secondary"><summary className="cursor-pointer py-2">Ứng dụng không tự mở?</summary><p className="mt-2 leading-6">Trong SpaceLessApp, chọn nút “Tham gia kênh bằng mã mời”, rồi dán liên kết từ thanh địa chỉ vào ô mã hoặc liên kết mời.</p></details>
        </> : <p className="mt-4 text-sm leading-6 text-ui-secondary">Hãy nhờ người mời gửi lại liên kết đầy đủ, rồi mở lại trang này.</p>}
      </div>
    </section>
  </main>;
}
