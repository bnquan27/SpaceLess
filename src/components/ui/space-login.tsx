import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { ArrowLeft, ArrowUpRight, Check, Eye, EyeOff, LoaderCircle, MessageCircle, Mic, MoveUpRight, Pause, Play } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SpaceSignup } from '@/components/ui/space-signup'
import { AuthNoticeDialog } from '@/components/ui/auth-notice-dialog'
import type { AuthProfile, Registration } from '@/lib/auth'

export type DesignDirection = 'orbit' | 'deep-space' | 'signal' | 'daylight'
export interface SpaceLoginProps {
  direction?: DesignDirection
  onSubmit?: (data: { username: string; password: string; rememberMe: boolean }) => Promise<void> | void
  onRegister?: (input: Registration) => Promise<AuthProfile>
  onRecover?: (email: string) => Promise<void>
  googleAuth?: { enabled: boolean; message: string; onLogin: () => Promise<void>; onCancel: () => Promise<void> }
  className?: string
  appLayout?: boolean
  sessionNotice?: string
  onDismissSessionNotice?: () => void
}

export function SpaceLessMark({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M6 19.5C.5 14 7.5 5 13 10.5l6 11C24.5 27 31.5 18 26 12.5L20 9l-8 14-6-3.5Z" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function LoginScene({ paused, onToggleMotion }: { paused: boolean; onToggleMotion: () => void }) {
  const scene = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = scene.current
    if (!element) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const coarse = window.matchMedia('(pointer: coarse)')
    const source = new URL('/assets/moments/cursor-spotlight/moment.js', window.location.href).href
    type MountSpotlight = (
      stage: HTMLElement,
      options: { rest: [number, number]; radius: number },
      preferences: { reduced: () => boolean; coarse: () => boolean },
    ) => { destroy: () => void }
    let mount: MountSpotlight | undefined
    let spotlight: ReturnType<MountSpotlight> | undefined
    let active = true
    const update = () => {
      if (!mount) return
      spotlight?.destroy()
      spotlight = mount(element, { rest: [0.55, 0.47], radius: 420 }, {
        reduced: () => paused || reduced.matches,
        coarse: () => coarse.matches,
      })
      element.dataset.momentMounted = '1'
    }
    void import(/* @vite-ignore */ source).then((module: { default: MountSpotlight }) => {
      if (!active) return
      mount = module.default
      update()
    }).catch(() => { if (active) element.dataset.momentFailed = 'Không thể tải hiệu ứng ánh sáng' })
    reduced.addEventListener('change', update)
    coarse.addEventListener('change', update)
    return () => {
      active = false
      reduced.removeEventListener('change', update)
      coarse.removeEventListener('change', update)
      spotlight?.destroy()
      delete element.dataset.momentMounted
      delete element.dataset.momentFailed
    }
  }, [paused])

  return <div ref={scene} className="app-login-scene" data-visual data-moment="cursor-spotlight" data-motion-playing={!paused}>
    <div className="login-orbit-art">
      <img className="login-astronaut" src="/assets/astronaut.png" width="346" height="346" alt="Phi hành gia SpaceLess đang lơ lửng trong không gian" draggable={false} fetchPriority="high" />
    </div>
    <button type="button" className="motion-toggle" onClick={onToggleMotion} aria-label={paused ? 'Chạy chuyển động' : 'Dừng chuyển động'} title={paused ? 'Chạy chuyển động' : 'Dừng chuyển động'}>{paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}</button>
  </div>
}

function SpaceArtwork({ direction, paused }: { direction: DesignDirection; paused: boolean }) {
  const artwork = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    let intersects = true
    const update = () => setVisible(intersects && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => { intersects = entry.isIntersecting; update() })
    if (artwork.current) observer.observe(artwork.current)
    document.addEventListener('visibilitychange', update)
    update()
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', update) }
  }, [])
  return <div ref={artwork} className="space-artwork" data-motion-playing={visible && !paused} aria-hidden="true">
    <div className="starfield">{Array.from({ length: direction === 'orbit' ? 160 : 42 }, (_, i) => { const x = Math.abs(Math.sin(i * 127.1 + 17) * 43758.5453) % 1; const y = Math.abs(Math.sin(i * 311.7 + 29) * 23421.631) % 1; const size = i % 17 === 0 ? 3 : i % 4 === 0 ? 2 : 1; return <i key={i} style={{ left: `${x * 100}%`, top: `${y * 96}%`, opacity: .3 + (i % 5) * .14, width: size, height: size }} /> })}</div>
    {direction === 'orbit' && <div className="meteor-field"><span className="meteor meteor-one" /><span className="meteor meteor-two" /></div>}
    <div className="orbit-line orbit-line-one" /><div className="orbit-line orbit-line-two" />
    <div className="planet" /><div className="planet-horizon" />
    <span className="art-cross cross-one">+</span><span className="art-cross cross-two">+</span>
    {(direction === 'orbit' || direction === 'deep-space') && <div className="astronaut-wrap"><img src="/assets/astronaut.png" alt="" className="astronaut" draggable={false} /><span className="astronaut-spark" /></div>}
    {(direction === 'signal' || direction === 'daylight') && <div className="conversation-art"><div className="message-line"><span className="message-avatar">L</span><div>Ở đây, cùng nhau.<span>Khoảng cách chỉ là một con số.</span></div></div><div className="voice-line"><Mic size={19} /><div className="waveform">{Array.from({ length: 29 }, (_, i) => <i key={i} style={{ height: `${8 + (i * 17 % 29)}px` }} />)}</div><span>0:12</span></div><div className="reply-line">Nghe rõ rồi, bắt đầu thôi.<Check size={15} /></div></div>}
  </div>
}

export function SpaceLogin({ direction = 'orbit', onSubmit, onRegister, onRecover, googleAuth, className, appLayout, sessionNotice, onDismissSessionNotice }: SpaceLoginProps) {
  const id = useId()
  const [mode, setMode] = useState<'login' | 'reset' | 'register'>('login')
  const [showPassword, setShowPassword] = useState(false)
  const [pending, setLoading] = useState<'form' | 'google' | null>(null)
  const loading = pending !== null
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'notice'; message: string } | null>(null)
  const setNotice = (message: string) => setFeedback({ tone: 'notice', message })
  const setError = (message: string) => setFeedback({ tone: 'error', message })
  const clearFeedback = () => setFeedback(null)
  const [registeredUsername, setRegisteredUsername] = useState('')
  const [registerPending, setRegisterPending] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({})
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const noticeTrigger = useRef<HTMLElement | null>(null)
  const [motionPaused, setMotionPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const googleHelp = pending === 'google' ? 'Đang chờ Google trong trình duyệt. Hoàn tất đăng nhập trong 3 phút rồi quay lại ứng dụng.' : ''
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setMotionPaused(preference.matches)
    preference.addEventListener('change', update)
    return () => preference.removeEventListener('change', update)
  }, [])

  function changeMode(next: typeof mode) { setMode(next); clearFeedback(); setFieldErrors({}) }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    noticeTrigger.current = document.activeElement instanceof HTMLElement && event.currentTarget.contains(document.activeElement)
      ? document.activeElement : event.currentTarget.querySelector('button[type="submit"]')
    const data = new FormData(event.currentTarget)
    clearFeedback()
    const username = usernameRef.current!
    const errors: { username?: string; password?: string } = {}
    if (!username.value.trim()) errors.username = mode === 'reset' ? 'Vui lòng nhập email đã đăng ký.' : 'Vui lòng nhập tên đăng nhập.'
    else if (mode === 'reset' && username.validity.typeMismatch) errors.username = 'Vui lòng nhập email hợp lệ, ví dụ ban@example.com.'
    if (mode === 'login' && !passwordRef.current?.value) errors.password = 'Vui lòng nhập mật khẩu.'
    setFieldErrors(errors)
    if (errors.username || errors.password) { (errors.username ? usernameRef : passwordRef).current?.focus(); return }
    if (mode === 'reset') {
      if(!onRecover) {setNotice('Bản thử này chưa bật gửi email khôi phục mật khẩu. Yêu cầu chưa được gửi.');return}
      setLoading('form')
      try {await onRecover(username.value.trim());setNotice('Đã tiếp nhận yêu cầu. Bạn sẽ nhận được email nếu địa chỉ đã đăng ký. Hãy kiểm tra cả thư rác. Liên kết có hiệu lực 15 phút.')}
      catch(cause) {setError(cause instanceof Error?cause.message:'Chưa gửi được yêu cầu. Hãy thử lại.')}
      finally {setLoading(null)}
      return
    }
    if (!onSubmit) { setNotice('Thông tin đã hợp lệ. Đây là bản xem thử giao diện, chưa kết nối đăng nhập.'); return }
    setLoading('form')
    try {
      await onSubmit({ username: String(data.get('username')).trim(), password: String(data.get('password')), rememberMe: data.get('remember') === 'on' })
      setNotice('Đăng nhập thành công.')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không thể đăng nhập. Vui lòng thử lại.')
    } finally { setLoading(null) }
  }

  async function signInWithGoogle(event: MouseEvent<HTMLButtonElement>) {
    if (!googleAuth?.enabled || loading) return
    noticeTrigger.current = event.currentTarget
    clearFeedback(); setLoading('google')
    try { await googleAuth.onLogin() }
    catch (error) { setError(error instanceof Error ? error.message : 'Không thể đăng nhập Google. Vui lòng thử lại.') }
    finally { setLoading(null) }
  }

  async function cancelGoogle() {
    try { await googleAuth?.onCancel() }
    catch { setError('Chưa thể hủy đăng nhập. Vui lòng thử lại.') }
  }

  const FormHeading = appLayout ? 'h1' : 'h2'
  const heading = appLayout
    ? { login: 'Đăng nhập không gian trò chuyện nhóm', reset: 'Khôi phục mật khẩu', register: 'Tạo tài khoản' }[mode]
    : { login: 'Kết nối lại nhé.', reset: 'Tìm lại kết nối.', register: 'Bắt đầu kết nối.' }[mode]

  const form = <div className="login-form-area">
      <div className="login-form-inner" id={appLayout ? `${id}-auth-form` : undefined} tabIndex={appLayout ? -1 : undefined}>
        {appLayout && <div className="workspace-brand auth-brand"><span>SpaceLess</span><SpaceLessMark /></div>}
        {mode !== 'login' && <button className="back-link" disabled={registerPending} onClick={() => changeMode('login')}><ArrowLeft size={15} /> Quay lại đăng nhập</button>}
        {!appLayout && <div className="form-symbol"><MessageCircle size={24} strokeWidth={1.6} /><span /></div>}
        <FormHeading data-enter={appLayout ? '' : undefined}>{heading}</FormHeading>
        <p className="form-intro">{mode === 'login' ? appLayout ? 'Nhắn tin, gọi thoại và chia sẻ màn hình cùng nhóm.' : 'Đăng nhập để vào không gian của bạn.' : mode === 'reset' ? 'Nhập email đã đăng ký để khôi phục mật khẩu.' : 'Tạo tài khoản để bắt đầu trò chuyện.'}</p>
        {mode === 'register' ? <SpaceSignup onBack={() => changeMode('login')} onRegister={onRegister} onPending={setRegisterPending} onCreated={username => {
          setRegisteredUsername(username)
          setShowPassword(false)
          changeMode('login')
          noticeTrigger.current = null
          setNotice('Đã tạo tài khoản. Bạn có thể đăng nhập.')
        }} /> : <form onSubmit={submit} noValidate>
          <div className="field"><label htmlFor={`${id}-username`}>{mode === 'reset' ? 'Email' : 'Tên đăng nhập'}</label><input ref={usernameRef} id={`${id}-username`} key={mode} name={mode === 'reset' ? 'email' : 'username'} type={mode === 'reset' ? 'email' : 'text'} defaultValue={mode === 'login' ? registeredUsername : undefined} placeholder={mode === 'reset' ? 'ban@example.com' : 'Tên đăng nhập của bạn'} required maxLength={mode === 'reset' ? 100 : 50} autoComplete={mode === 'reset' ? 'email' : 'username'} disabled={loading} aria-invalid={!!fieldErrors.username} aria-describedby={fieldErrors.username ? `${id}-username-error` : undefined} onChange={() => { clearFeedback(); setFieldErrors(prev => ({ ...prev, username: undefined })) }} />{fieldErrors.username && <p id={`${id}-username-error`} className="field-error" role="alert">{fieldErrors.username}</p>}</div>
          {mode === 'login' && <><div className="field"><label htmlFor={`${id}-password`}>Mật khẩu</label><div className="password-field"><input ref={passwordRef} id={`${id}-password`} name="password" type={showPassword ? 'text' : 'password'} placeholder="Nhập mật khẩu" autoComplete="current-password" required maxLength={128} disabled={loading} aria-invalid={!!fieldErrors.password} aria-describedby={fieldErrors.password ? `${id}-password-error` : undefined} onChange={() => { clearFeedback(); setFieldErrors(prev => ({ ...prev, password: undefined })) }} /><button type="button" className="password-toggle" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>{fieldErrors.password && <p id={`${id}-password-error`} className="field-error" role="alert">{fieldErrors.password}</p>}</div><div className="form-options">{!onSubmit && <label><span>Ghi nhớ đăng nhập</span><input type="checkbox" name="remember" disabled={loading} /></label>}<button type="button" disabled={loading} onClick={() => changeMode('reset')}>Quên mật khẩu?</button></div></>}
          <button className="login-submit" type="submit" disabled={loading}>{loading ? <><LoaderCircle className="spin" size={18} /> {mode === 'reset' ? 'Đang gửi yêu cầu…' : 'Đang đăng nhập…'}</> : <>{mode === 'login' ? 'Đăng nhập SpaceLess' : 'Gửi yêu cầu khôi phục'}<ArrowUpRight size={18} /></>}</button>
          {mode === 'login' && googleAuth && <div className="google-auth">
            <div className="auth-divider"><span />hoặc<span /></div>
            <button type="button" className="google-signin" disabled={!googleAuth.enabled || loading} onClick={signInWithGoogle} aria-describedby={googleHelp ? `${id}-auth-progress` : undefined}>
              <img src="/assets/google-g.svg" width="20" height="20" alt="" />Vào SpaceLess bằng Google
            </button>
            {pending === 'google' && <button type="button" className="auth-cancel" onClick={cancelGoogle}>Hủy đăng nhập Google</button>}
          </div>}
          <p id={`${id}-auth-progress`} className="auth-help auth-progress" role="status">{pending === 'form' ? (mode === 'reset' ? 'Đang gửi yêu cầu khôi phục…' : 'Đang xác thực tài khoản…') : googleHelp}</p>
          {mode === 'login' && <p className="signup-prompt">Chưa có tài khoản? <button type="button" disabled={loading} onClick={() => changeMode('register')}>Tạo tài khoản <ArrowUpRight size={13} /></button></p>}
        </form>}
        {appLayout ? <small className="auth-copyright">© {new Date().getFullYear()} SpaceLess</small> : <>
          <div className="form-bottom"><span /><SpaceLessMark /><span /></div><p className="form-bottom-copy">Cuộc trò chuyện hay bắt đầu từ đây.</p>
        </>}
      </div>
    </div>

  const noticeDialog = (sessionNotice || feedback?.message) && <AuthNoticeDialog
      title={sessionNotice ? 'Thông báo phiên đăng nhập' : feedback?.tone === 'error' ? (mode === 'reset' ? 'Chưa gửi được yêu cầu' : 'Chưa thể đăng nhập') : 'Thông báo'}
      message={sessionNotice || feedback?.message || ''}
      returnFocus={sessionNotice ? null : noticeTrigger.current}
      fallbackFocus={usernameRef}
      onDismiss={() => { if (sessionNotice) onDismissSessionNotice?.(); else clearFeedback() }}
    />

  if (appLayout) return <section className={cn('space-login app-login-layout hero', mode === 'register' && 'is-register', className)} data-enter aria-label={mode === 'register' ? 'Đăng ký SpaceLess' : 'Đăng nhập SpaceLess'}>
    <div className="wrap">
      <div className="hero-text auth-hero-grid">
        <a className="auth-skip-link skip-link" href={`#${id}-auth-form`}>Đến biểu mẫu <span lang="en">· Skip to form</span></a>
        {form}
        <LoginScene paused={motionPaused} onToggleMotion={() => setMotionPaused(value => !value)} />
      </div>
      {noticeDialog}
    </div>
  </section>

  return <section className={cn('space-login', `direction-${direction}`, mode === 'register' && 'is-register', className)} data-motion-enabled={!motionPaused} aria-label={mode === 'register' ? 'Đăng ký SpaceLess' : 'Đăng nhập SpaceLess'}>
    <div className="login-brand"><SpaceLessMark /><span>SpaceLess<span className="brand-app">App</span></span></div>
    <div className="login-scene">
      <SpaceArtwork direction={direction} paused={motionPaused} />
      {(direction === 'orbit' || direction === 'deep-space') && <button className="motion-toggle" onClick={() => setMotionPaused(v => !v)} aria-pressed={motionPaused}>{motionPaused ? <Play size={12} /> : <Pause size={12} />}{motionPaused ? 'Chạy chuyển động' : 'Dừng chuyển động'}</button>}
      <div className="scene-copy"><h2>Xa bao nhiêu.<br /><span>Gần bấy nhiêu.</span></h2><p>Một tin nhắn. Một cuộc gọi.<br />Một không gian dành cho chúng ta.</p></div>
      <div className="scene-caption"><span className="small-orbit" /> Không khoảng cách. Chỉ kết nối.<MoveUpRight size={15} /></div>
    </div>
    {form}
    <div className="login-footer"><span>© {new Date().getFullYear()} SpaceLess</span><span>Không gian của bạn, kết nối của bạn.</span></div>
    {noticeDialog}
  </section>
}
