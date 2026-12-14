import { useId, useState, type FormEvent } from 'react'
import { ArrowUpRight, Eye, EyeOff } from 'lucide-react'
import type { AuthProfile, Registration } from '@/lib/auth'
import { passwordStrength, PASSWORD_RULES } from '@/lib/password-policy'
import { PasswordStrength } from './password-strength'
import { useExclusiveTask } from '@/lib/use-exclusive-task'

type Field = keyof Registration | 'confirmPassword'
type Errors = Partial<Record<Field, string>>

export function SpaceSignup({ onBack, onRegister, onCreated, onPending }: {
  onBack: () => void
  onRegister?: (input: Registration) => Promise<AuthProfile>
  onCreated: (username: string) => void
  onPending: (pending: boolean) => void
}) {
  const id = useId()
  const [errors, setErrors] = useState<Errors>({})
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmation, setShowConfirmation] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const submission = useExclusiveTask()
  const pending = submission.busy
  const [newPassword, setNewPassword] = useState('')
  const today = new Date()
  const maxDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submission.isRunning()) return
    const form = event.currentTarget
    const data = new FormData(form)
    const value = (name: Field) => String(data.get(name) ?? '')
    const next: Errors = {}
    if (!value('username').trim()) next.username = 'Vui lòng nhập tên đăng nhập.'
    if (!value('full_name').trim()) next.full_name = 'Vui lòng nhập họ và tên.'
    const email = form.elements.namedItem('email') as HTMLInputElement
    if (!value('email').trim()) next.email = 'Vui lòng nhập email.'
    else if (email.validity.typeMismatch) next.email = 'Vui lòng nhập email hợp lệ, ví dụ ban@example.com.'
    if (!value('phone').trim()) next.phone = 'Vui lòng nhập số điện thoại.'
    if (!value('date_of_birth')) next.date_of_birth = 'Vui lòng chọn ngày sinh.'
    else if (value('date_of_birth') > maxDate) next.date_of_birth = 'Ngày sinh không thể ở tương lai.'
    const passwordLength = Array.from(value('password')).length
    if (!passwordLength) next.password = 'Vui lòng nhập mật khẩu.'
    else if (!passwordStrength(value('password')).valid) next.password = PASSWORD_RULES
    if (!value('confirmPassword')) next.confirmPassword = 'Vui lòng xác nhận mật khẩu.'
    else if (value('password') !== value('confirmPassword')) next.confirmPassword = 'Mật khẩu xác nhận không khớp.'
    setErrors(next)
    setNotice('')
    setError('')
    const first = Object.keys(next)[0] as Field | undefined
    if (first) { (form.elements.namedItem(first) as HTMLInputElement)?.focus(); return }
    if (!onRegister) { setNotice('Thông tin đã hợp lệ. Đây là bản xem thử, tài khoản chưa được tạo.'); return }
    onPending(true)
    await submission.run(async () => {
      try {
        const profile = await onRegister({ username: value('username'), full_name: value('full_name'), email: value('email'), phone: value('phone'), date_of_birth: value('date_of_birth'), password: value('password') })
        onCreated(profile.username)
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Không thể tạo tài khoản. Vui lòng thử lại.')
      } finally { onPending(false) }
    })
  }

  const fields: { name: Field; label: string; type: string; placeholder?: string; maxLength?: number; autoComplete?: string }[] = [
    { name: 'username', label: 'Tên đăng nhập', type: 'text', placeholder: 'Tên đăng nhập của bạn', maxLength: 50, autoComplete: 'username' },
    { name: 'full_name', label: 'Họ và tên', type: 'text', placeholder: 'Tên của bạn', maxLength: 100, autoComplete: 'name' },
    { name: 'email', label: 'Email', type: 'email', placeholder: 'ban@example.com', maxLength: 100, autoComplete: 'email' },
    { name: 'phone', label: 'Số điện thoại', type: 'tel', placeholder: 'Số điện thoại của bạn', maxLength: 15, autoComplete: 'tel' },
    { name: 'date_of_birth', label: 'Ngày sinh', type: 'date', autoComplete: 'bday' },
    { name: 'password', label: 'Mật khẩu', type: showPassword ? 'text' : 'password', placeholder: 'Ít nhất 8 ký tự', maxLength: 256, autoComplete: 'new-password' },
    { name: 'confirmPassword', label: 'Xác nhận mật khẩu', type: showConfirmation ? 'text' : 'password', placeholder: 'Nhập lại mật khẩu', maxLength: 256, autoComplete: 'new-password' },
  ]

  return <form className="signup-form" onSubmit={submit} noValidate>
    <div className="signup-fields">{fields.map(field => {
      const confirmation = field.name === 'confirmPassword'
      const secret = confirmation || field.name === 'password'
      const visible = confirmation ? showConfirmation : showPassword
      const toggle = confirmation ? setShowConfirmation : setShowPassword
      return <div className="field" key={field.name}>
      <label htmlFor={`${id}-${field.name}`}>{field.label}</label>
      <div className={secret ? 'password-field' : undefined}>
        <input id={`${id}-${field.name}`} name={field.name} type={field.type} placeholder={field.placeholder} maxLength={field.maxLength} max={field.name === 'date_of_birth' ? maxDate : undefined} autoComplete={field.autoComplete} required disabled={pending} aria-invalid={!!errors[field.name]} aria-describedby={[errors[field.name] ? `${id}-${field.name}-error` : '',field.name==='password'?`${id}-strength`:''].filter(Boolean).join(' ') || undefined} onChange={event => { if(field.name==='password')setNewPassword(event.target.value); setErrors(previous => ({ ...previous, ...(field.name === 'password' ? { confirmPassword: undefined } : {}), [field.name]: undefined })); setNotice(''); setError('') }} />
        {secret && <button type="button" className="password-toggle" onClick={() => toggle(value => !value)} aria-label={`${visible ? 'Ẩn' : 'Hiện'} mật khẩu${confirmation ? ' xác nhận' : ''}`} aria-pressed={visible}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>}
      </div>
      {field.name==='password' && <PasswordStrength password={newPassword} id={`${id}-strength`}/>}
      {errors[field.name] && <p id={`${id}-${field.name}-error`} className="field-error" role="alert">{errors[field.name]}</p>}
    </div>})}</div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="login-submit" type="submit" disabled={pending || !passwordStrength(newPassword).valid}>{pending ? 'Đang tạo tài khoản…' : 'Tạo tài khoản'} <ArrowUpRight size={18} /></button>
    {notice && <p className="form-notice" role="status">{notice}</p>}
    <p className="signup-prompt">Đã có tài khoản? <button type="button" onClick={onBack} disabled={pending}>Đăng nhập <ArrowUpRight size={13} /></button></p>
  </form>
}
