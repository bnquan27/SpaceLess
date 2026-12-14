import { useId, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, ExternalLink, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { changePassword, resetPassword } from '@/lib/auth';
import { SpaceLessMark } from './space-login';
import { passwordStrength, PASSWORD_RULES } from '@/lib/password-policy';
import { PasswordStrength } from './password-strength';

export function PasswordForm({ current = false, onSubmit, onComplete }: { current?: boolean; onSubmit: (password: string, oldPassword: string) => Promise<void>; onComplete: () => void }) {
  const [busy,setBusy]=useState(false), [error,setError]=useState(''), [done,setDone]=useState(false), [visible,setVisible]=useState(false);
  const pending=useRef(false);
  const rulesId=useId();
  const [newPassword,setNewPassword]=useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if(pending.current) return;
    const form=event.currentTarget, values=new FormData(form);
    const password=String(values.get('new-password')??''), oldPassword=String(values.get('current-password')??'');
    if(!passwordStrength(password).valid) {setError(PASSWORD_RULES);return;}
    if(password!==values.get('confirm-password')) {setError('Hai mật khẩu mới chưa khớp.');return;}
    if(current && password===oldPassword) {setError('Mật khẩu mới cần khác mật khẩu hiện tại.');return;}
    pending.current=true;setBusy(true);setError('');
    try {await onSubmit(password,oldPassword);form.reset();setDone(true);}
    catch(cause) {setError(cause instanceof Error ? cause.message : 'Chưa đổi được mật khẩu. Hãy thử lại.');}
    finally {pending.current=false;setBusy(false);}
  }
  if(done) return <div className="space-y-5 py-4"><CheckCircle2 className="text-ui-signal" size={32}/><h2 className="text-xl font-semibold">Đã đổi mật khẩu</h2><p role="status" className="text-sm leading-6 text-ui-secondary">Các phiên đăng nhập cũ đã kết thúc. Hãy đăng nhập lại bằng mật khẩu mới.</p><button className="ui-primary-action" onClick={onComplete}>Về đăng nhập</button></div>;
  return <form onSubmit={submit} className="space-y-5">
    <fieldset disabled={busy} className="space-y-4">
      {current && <label className="block text-sm font-medium">Mật khẩu hiện tại<input autoFocus required name="current-password" type={visible?'text':'password'} autoComplete="current-password" maxLength={256} className="mt-2 block w-full rounded-lg border border-ui-edge bg-ui-canvas px-3 py-3 text-ui-ink"/></label>}
      <label className="block text-sm font-medium">Mật khẩu mới<input autoFocus={!current} required name="new-password" type={visible?'text':'password'} autoComplete="new-password" maxLength={256} aria-describedby={rulesId} onChange={event=>setNewPassword(event.target.value)} className="mt-2 block w-full rounded-lg border border-ui-edge bg-ui-canvas px-3 py-3 text-ui-ink"/></label>
      <PasswordStrength password={newPassword} id={rulesId}/>
      <label className="block text-sm font-medium">Nhập lại mật khẩu mới<input required name="confirm-password" type={visible?'text':'password'} autoComplete="new-password" maxLength={256} className="mt-2 block w-full rounded-lg border border-ui-edge bg-ui-canvas px-3 py-3 text-ui-ink"/></label>
      <button type="button" aria-pressed={visible} onClick={()=>setVisible(!visible)} className="flex min-h-10 items-center gap-2 text-sm text-ui-secondary">{visible?<EyeOff size={17}/>:<Eye size={17}/>} {visible?'Ẩn mật khẩu':'Hiện mật khẩu'}</button>
    </fieldset>
    {error && <p role="alert" className="text-sm leading-6 text-[#ffa8b5]">{error}</p>}
    <button disabled={busy || !passwordStrength(newPassword).valid} className="ui-primary-action w-full justify-center disabled:opacity-50">{busy?'Đang đổi mật khẩu…':'Lưu mật khẩu mới'}</button>
  </form>;
}
export function ChangePasswordPanel({onComplete}:{onComplete:()=>void}) {
  return <div className="mt-6 space-y-5"><p className="text-sm leading-6 text-ui-secondary">Nhập mật khẩu hiện tại để xác nhận. Sau khi đổi, bạn cần đăng nhập lại trên các thiết bị.</p><PasswordForm current onSubmit={(password,old)=>changePassword(old,password)} onComplete={onComplete}/></div>;
}
export function ResetPasswordPage({token,onClose}:{token:string;onClose:()=>void}) {
  return <main className="grid min-h-full place-items-center bg-ui-canvas px-5 py-10 text-ui-ink"><section className="w-full max-w-md space-y-7">
    <div className="workspace-brand"><SpaceLessMark/><span>SpaceLess</span></div>
    <button onClick={onClose} className="flex min-h-10 items-center gap-2 text-sm text-ui-secondary"><ArrowLeft size={16}/>Về đăng nhập</button>
    <div><LockKeyhole className="mb-4 text-ui-accent" size={28}/><h1 className="text-2xl font-semibold">Đặt mật khẩu mới</h1><p className="mt-3 text-sm leading-6 text-ui-secondary">Liên kết trong email chỉ dùng được một lần, trong vòng 15 phút.</p></div>
    <PasswordForm onSubmit={password=>resetPassword(token,password)} onComplete={onClose}/>
  </section></main>;
}
// Emails from the desktop app carry its loopback port and state, like Google sign-in's
// redirect to 127.0.0.1; spacelessapp:// stays as the fallback some browsers block.
function resetLinkParams() {
  const hash=new URLSearchParams(window.location.hash.slice(1));
  return hash.has('token')?hash:new URLSearchParams(window.location.search);
}
export function PasswordResetLanding() {
  const scheme=window.location.pathname==='/reset-password/members'?'spacelessmembers':'spacelessapp';
  const [params]=useState(resetLinkParams);
  const token=params.get('token')??'', state=params.get('state')??'', port=Number(params.get('port'));
  const [attempted,setAttempted]=useState(false);
  const valid=/^[a-fA-F0-9]{64}$/.test(token);
  const loopback=valid && Number.isInteger(port) && port>=1024 && port<=65535 && /^[A-Za-z0-9_-]{43}$/.test(state);
  function openApp(){setAttempted(true);window.location.assign(`${scheme}://reset-password/${token}`);}
  function returnToApp(){window.location.assign(`http://127.0.0.1:${port}/reset?${new URLSearchParams({state,token})}`);}
  return <main className="grid min-h-dvh place-items-center bg-ui-canvas px-5 py-10 text-ui-ink"><section className="w-full max-w-md space-y-6"><div className="workspace-brand"><SpaceLessMark/><span>SpaceLess</span></div><h1 className="text-2xl font-semibold">{valid?'Đặt lại mật khẩu SpaceLess':'Liên kết khôi phục chưa hợp lệ'}</h1><p className="text-sm leading-6 text-ui-secondary">{valid?'Mở ứng dụng đã cài để đặt mật khẩu mới. Liên kết có hiệu lực 15 phút và chỉ dùng một lần.':'Hãy mở đầy đủ liên kết trong email hoặc yêu cầu một email khôi phục mới.'}</p>{valid && <button type="button" className="ui-primary-action w-full justify-center" onClick={loopback?returnToApp:openApp}>Mở SpaceLess 0.1.1<ExternalLink size={17}/></button>}{loopback && <><p className="text-sm leading-6 text-ui-secondary">Nút trên dùng được trên máy đã gửi yêu cầu, khi SpaceLess vẫn đang mở. Nếu trình duyệt báo không kết nối được, quay lại trang này và chọn liên kết bên dưới.</p><button type="button" className="text-sm text-ui-secondary underline underline-offset-4" onClick={openApp}>Mở bằng liên kết ứng dụng</button></>}{attempted && <p role="status" className="text-sm leading-6 text-ui-secondary">Nếu trình duyệt hỏi, chọn Mở ứng dụng. Nếu chưa thấy cửa sổ, kiểm tra SpaceLess 0.1.1 trên thanh tác vụ hoặc thử mở lại liên kết bằng Chrome.</p>}</section></main>;
}
