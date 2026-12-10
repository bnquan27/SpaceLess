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

type AppSession = { kind: 'signed-out' } | { kind: 'authenticated'; api: ApiClient; fullName: string }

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
  const [session, setSession] = useState<AppSession>({ kind: 'signed-out' })
  const [availability, setAvailability] = useState<AuthAvailability>({ password: false, google: false, message: 'Đang kiểm tra cấu hình đăng nhập…' })
  const [logoutError, setLogoutError] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const [startup, setStartup] = useState<ConnectionStatus | 'checking'>(isTauri() ? 'checking' : 'ready')
  const [retry, setRetry] = useState(0)
  const logoutPending = useRef(false)
  const passwordChanged=useRef(false)

  useEffect(() => {
    if (!isTauri() || session.kind === 'authenticated' || loggingOut) return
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
  }, [retry, session.kind, loggingOut])

  const signIn = async (action: typeof googleLogin) => {
    try {
      const profile = await action()
      passwordChanged.current=false;setLogoutError(''); setSession({ kind: 'authenticated', api: new ApiClient(), fullName: profile.full_name })
    } catch (error) {
      if (isTauri()) {
        const status = await checkConnection()
        if (status !== 'ready') setStartup(status)
      }
      throw error
    }
  }

  const signOut = useCallback(async (expired = false) => {
    if (logoutPending.current) return
    logoutPending.current = true
    setLoggingOut(true)
    if (isTauri()) setStartup('checking')
    setSession({ kind: 'signed-out' })
    if (expired && !passwordChanged.current) setLogoutError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
    try { await logout() }
    catch (error) { if(!passwordChanged.current)setLogoutError(typeof error === 'string' ? error : 'Đã xóa phiên trên thiết bị. Chưa thể xác nhận đăng xuất tại máy chủ.') }
    finally { logoutPending.current = false; setLoggingOut(false) }
  }, [])
  const handleLogout = useCallback(() => { void signOut() }, [signOut])
  const handleExpired = useCallback(() => { void signOut(true) }, [signOut])
  useEffect(()=>{
    const changed=()=>{passwordChanged.current=true;setLogoutError('Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.');void signOut()}
    window.addEventListener('spaceless-password-changed',changed)
    return()=>window.removeEventListener('spaceless-password-changed',changed)
  },[signOut])

  if(resetToken) return <ResetPasswordPage token={resetToken} onClose={()=>{void invoke('clear_password_reset',{token:resetToken});setResetToken(undefined);if(session.kind==='authenticated')void signOut()}}/>
  if (session.kind === 'authenticated') return <BackendProvider api={session.api} onExpired={handleExpired} onLogout={handleLogout}>
    <SpaceWorkspace currentUser={session.fullName} onLogout={handleLogout} />
  </BackendProvider>

  if (loggingOut) return <main className="app-login"><p className="app-auth-notice" role="status">Đang đăng xuất…</p></main>
  if (startup !== 'ready') return <AppStatusScreen issue={startup === 'checking' ? undefined : startup} onRetry={() => { setStartup('checking'); setRetry(value => value + 1) }} />

  return <main className={windowsDesktop ? 'app-login app-login-desktop' : 'app-login'}>
    <SpaceLogin appLayout
      sessionNotice={logoutError}
      onDismissSessionNotice={() => setLogoutError('')}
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
