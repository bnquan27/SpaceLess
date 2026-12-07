import { useId, useState, type FormEvent } from 'react'
import { Eye, EyeOff, LoaderCircle } from 'lucide-react'
import { errorText } from '@/lib/api'

export function ResetPasswordForm({ token, onReset, onLogin, onRequest }: {
  token: string; onReset?: (token: string, password: string) => Promise<void>; onLogin: () => void; onRequest: () => void
}) {
  const id = useId()
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const valid = /^[a-f0-9]{64}$/i.test(token)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !valid || !onReset) return
    const form = event.currentTarget
    const data = new FormData(form)
    const password = String(data.get('password'))
    if (Array.from(password).length < 12 || Array.from(password).length > 128) { setError('Mật khẩu phải có từ 12 đến 128 ký tự.'); return }
    if (password !== data.get('confirm')) { setError('Hai mật khẩu chưa khớp.'); return }
    setBusy(true); setError('')
    try { await onReset(token, password); form.reset(); setDone(true) }
    catch (reason) { setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  if (done) return <div><p role="status" className="form-notice">Đã đổi mật khẩu. Các phiên đăng nhập cũ đã kết thúc. Hãy đăng nhập bằng mật khẩu mới.</p><button className="login-submit" onClick={onLogin}>Về đăng nhập</button></div>
  if (!valid) return <div><p role="alert" className="form-error">Liên kết khôi phục thiếu hoặc không hợp lệ. Mở đầy đủ liên kết trong email, hoặc yêu cầu email mới.</p><button className="login-submit" onClick={onRequest}>Yêu cầu liên kết mới</button></div>
  return <form onSubmit={submit}>
    <p className="form-intro">Liên kết có hiệu lực 15 phút và chỉ dùng một lần.</p>
    <div className="field"><label htmlFor={`${id}-password`}>Mật khẩu mới</label><div className="password-field"><input id={`${id}-password`} name="password" type={show ? 'text' : 'password'} required autoComplete="new-password" disabled={busy} maxLength={256} aria-describedby={`${id}-hint`} /><button type="button" className="password-toggle" aria-label={show ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'} onClick={() => setShow(!show)}>{show ? <EyeOff size={18}/> : <Eye size={18}/>}</button></div><p id={`${id}-hint`} className="form-intro">Từ 12 đến 128 ký tự.</p></div>
    <div className="field"><label htmlFor={`${id}-confirm`}>Nhập lại mật khẩu mới</label><input id={`${id}-confirm`} name="confirm" type={show ? 'text' : 'password'} required autoComplete="new-password" disabled={busy} maxLength={256}/></div>
    {error && <p role="alert" className="form-error">{error}</p>}
    <button className="login-submit" disabled={busy || !onReset}>{busy ? <><LoaderCircle className="spin" size={18}/> Đang đổi mật khẩu…</> : 'Đổi mật khẩu'}</button>
    <button type="button" className="back-link" disabled={busy} onClick={onRequest}>Liên kết hết hạn? Yêu cầu email mới</button>
  </form>
}
