import { ExternalLink, Users } from 'lucide-react';
import { channelInviteCode } from '@/lib/channel-invite';

export function ChannelInvitePage() {
  const code = channelInviteCode(`spacelessapp://${window.location.pathname.slice(1)}`);
  return <main className="grid min-h-dvh place-items-center bg-[#15121d] px-5 py-12 font-sans text-[#f4effa]">
    <section className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#1c172c] p-6 sm:p-10">
      <Users size={32} className="mb-6 text-[#c8b2f1]" aria-hidden="true" />
      <h1 className="text-2xl font-semibold">{code ? 'Bạn được mời tham gia kênh' : 'Liên kết mời không hợp lệ'}</h1>
      {code ? <>
        <p className="mt-4 text-sm leading-6 text-[#c4b8ce]">Mở SpaceLessApp để đăng nhập và xác nhận tham gia. Ứng dụng sẽ kiểm tra lời mời trước khi bạn vào kênh.</p>
        <a href={`spacelessapp://invite/${code}`} style={{ color: '#271737' }} className="mt-7 flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#c8b2f1] px-5 py-3 text-sm font-semibold hover:bg-[#d8c7f7] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c8b2f1]">Mở SpaceLessApp<ExternalLink size={16} aria-hidden="true" /></a>
        <p className="mt-6 text-sm leading-6 text-[#c4b8ce]">Chưa cài ứng dụng? Hãy nhờ người mời gửi bản cài SpaceLessApp. Sau khi cài, mở lại liên kết này.</p>
        <details className="mt-5 text-sm text-[#c4b8ce]"><summary className="cursor-pointer py-2">Ứng dụng không tự mở?</summary><p className="mt-2 leading-6">Trong SpaceLessApp, chọn nút “Tham gia kênh bằng mã mời”, rồi dán liên kết từ thanh địa chỉ vào ô mã hoặc liên kết mời.</p></details>
      </> : <p className="mt-4 text-sm leading-6 text-[#c4b8ce]">Hãy nhờ người mời gửi lại liên kết đầy đủ, rồi mở lại trang này.</p>}
    </section>
  </main>;
}
