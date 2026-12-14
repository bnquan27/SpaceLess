/// <reference types="vite/client" />
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { isTauri } from '@tauri-apps/api/core'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { forgotPassword } from '@/lib/auth'
import { ResetPasswordPage, PasswordResetLanding } from '@/components/ui/password-recovery'
import '@fontsource/be-vietnam-pro/400.css'
import '@fontsource/be-vietnam-pro/500.css'
import '@fontsource/be-vietnam-pro/600.css'
import '@fontsource/be-vietnam-pro/700.css'
import { SpaceLogin } from '@/components/ui/space-login'
import { SpaceWorkspace } from '@/components/ui/space-workspace'
import { DesktopTitlebar } from '@/components/ui/desktop-titlebar'
import { DesktopEditContextMenu } from '@/components/ui/desktop-edit-context-menu'
import { AppStatusScreen } from '@/components/ui/app-status-screen'
import { checkConnection, type ConnectionStatus } from '@/lib/connection'
import { authAvailability, cancelLogin, googleLogin, logout, passwordLogin, registerAccount, type AuthAvailability } from '@/lib/auth'
import { ApiClient } from '@/lib/api'
import { BackendProvider } from '@/lib/workspace-backend'
import { ChannelInvitePage } from '@/components/ui/channel-invite-page'
import { usePersonalPreferences } from '@/lib/personal-preferences'
import './index.css'
import './ui-redesign.css'
import './login-screen.css'

type SignOutReason = 'manual' | 'expired' | 'password-changed'
type AppSession =
  | { kind: 'signed-out'; notice: string }
  | { kind: 'signing-out'; reason: SignOutReason }
  | { kind: 'authenticated'; api: ApiClient; fullName: string }

function signedOutNotice(reason: SignOutReason, failure?: { error: unknown }): string {
  if (reason === 'password-changed') return 'Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.'
  if (failure) return typeof failure.error === 'string' ? failure.error : 'Đã xóa phiên trên thiết bị. Chưa thể xác nhận đăng xuất tại máy chủ.'
  return reason === 'expired' ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' : ''
}

function AppRoot() {
  const [resetToken,setResetToken]=useState<string>()
  useEffect(()=>{
    if(!isTauri()) return
    let active=true
    const receive=async()=>{const token=await invoke<string|null>('pending_password_reset');if(active && token && /^[a-fA-F0-9]{64}$/.test(token)) setResetToken(token)}
    const subscription=listen('password-reset',()=>void receive().catch(()=>{}))
    void subscription.then(unlisten=>{if(!active)unlisten();else void receive().catch(()=>{})})
    return()=>{active=false;void subscription.then(unlisten=>unlisten())}
  },[])
  const [session, setSession] = useState<AppSession>({ kind: 'signed-out', notice: '' })
  const [availability, setAvailability] = useState<AuthAvailability>({ password: false, google: false, message: 'Đang kiểm tra cấu hình đăng nhập…' })
  const [startup, setStartup] = useState<ConnectionStatus | 'checking'>(isTauri() ? 'checking' : 'ready')
  const [retry, setRetry] = useState(0)
  // Synchronous mirror of the 'signing-out' reason: blocks re-entry and lets a password change upgrade an in-flight sign-out.
  const signingOut = useRef<SignOutReason | null>(null)

  useEffect(() => {
    if (!isTauri() || session.kind !== 'signed-out') return
    let active = true
    const update = async () => {
      const status = await checkConnection()
      if (!active) return
      if (status !== 'ready') { setStartup(status); return }
      try {
        const config = await authAvailability()
        if (active) { setAvailability(config); setStartup(config.password ? 'ready' : 'configuration_error') }
      } catch { if (active) setStartup('configuration_error') }
    }
    void update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { active = false; window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [retry, session.kind])

  const signIn = async (action: typeof googleLogin) => {
    try {
      const profile = await action()
      setSession({ kind: 'authenticated', api: new ApiClient(), fullName: profile.full_name })
    } catch (error) {
      if (isTauri()) {
        const status = await checkConnection()
        if (status !== 'ready') setStartup(status)
      }
      throw error
    }
  }

  const signOut = useCallback(async (reason: SignOutReason) => {
    if (signingOut.current) {
      if (reason === 'password-changed') { signingOut.current = reason; setSession({ kind: 'signing-out', reason }) }
      return
    }
    signingOut.current = reason
    if (isTauri()) setStartup('checking')
    setSession({ kind: 'signing-out', reason })
    let failure: { error: unknown } | undefined
    try { await logout() }
    catch (error) { failure = { error } }
    const final = signingOut.current
    signingOut.current = null
    setSession({ kind: 'signed-out', notice: signedOutNotice(final, failure) })
  }, [])
  const handleLogout = useCallback(() => { void signOut('manual') }, [signOut])
  const handleExpired = useCallback(() => { void signOut('expired') }, [signOut])
  useEffect(()=>{
    const changed=()=>{void signOut('password-changed')}
    window.addEventListener('spaceless-password-changed',changed)
    return()=>window.removeEventListener('spaceless-password-changed',changed)
  },[signOut])

  if(resetToken) return <ResetPasswordPage token={resetToken} onClose={()=>{void invoke('clear_password_reset',{token:resetToken});setResetToken(undefined);if(session.kind==='authenticated')void signOut('manual')}}/>
  if (session.kind === 'authenticated') return <BackendProvider api={session.api} onExpired={handleExpired} onLogout={handleLogout}>
    <SpaceWorkspace currentUser={session.fullName} onLogout={handleLogout} />
  </BackendProvider>

  if (session.kind === 'signing-out') return <main className="app-login"><p className="app-auth-notice" role="status">Đang đăng xuất…</p></main>
  if (startup !== 'ready') return <AppStatusScreen issue={startup === 'checking' ? undefined : startup} onRetry={() => { setStartup('checking'); setRetry(value => value + 1) }} />

  return <main className={windowsDesktop ? 'app-login app-login-desktop' : 'app-login'}>
    <SpaceLogin appLayout
      sessionNotice={session.notice}
      onDismissSessionNotice={() => setSession({ kind: 'signed-out', notice: '' })}
      onRegister={isTauri() ? registerAccount : undefined}
      onRecover={isTauri() && import.meta.env.VITE_PASSWORD_RECOVERY_ENABLED!=='false' ? forgotPassword : undefined}
      onSubmit={availability.password ? ({ username, password }) => signIn(() => passwordLogin({ username, password })) : undefined}
      googleAuth={{ enabled: availability.google, message: availability.message, onLogin: () => signIn(googleLogin), onCancel: cancelLogin }}
    />
  </main>
}

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Không tìm thấy phần tử gốc của ứng dụng.')
const root = ReactDOM.createRoot(rootElement)
const windowsDesktop = isTauri() && /Windows/i.test(navigator.userAgent)
if (windowsDesktop) document.documentElement.classList.add('windows-desktop')
if (windowsDesktop) {
  const preventFileNavigation = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
  }
  window.addEventListener('dragover', preventFileNavigation)
  window.addEventListener('drop', preventFileNavigation)
}

function AppTheme() {
  const [{ theme }] = usePersonalPreferences()
  useLayoutEffect(() => {
    document.documentElement.dataset.workspaceTheme = theme
  }, [theme])
  return null
}

function render(content: React.ReactNode) {
  root.render(<React.StrictMode>
    <AppTheme />
    {windowsDesktop ? <div className="desktop-shell"><DesktopTitlebar /><div className="desktop-content">{content}</div>{import.meta.env.PROD && <DesktopEditContextMenu />}</div> : content}
  </React.StrictMode>)
}

if(['/reset-password','/reset-password/members'].includes(window.location.pathname)) {
  render(<PasswordResetLanding />)
} else if (window.location.pathname.startsWith('/invite/')) {
  render(<ChannelInvitePage />)
} else if (window.location.pathname === '/preview') {
  render(<div className="app-workspace-preview" data-workspace-preview>
    <p className="workspace-preview-notice" role="status">Không gian mẫu. Bạn chưa đăng nhập; dữ liệu và tương tác chỉ để xem thử.</p>
    <SpaceWorkspace currentUser="Người xem thử" onLogout={() => window.location.assign('/')} />
  </div>)
} else if (window.location.pathname === '/design') {
  import('@/components/sign-in-explorer').then(({ SignInExplorer }) => {
    render(<SignInExplorer />)
  })
} else {
  render(<AppRoot />)
}
