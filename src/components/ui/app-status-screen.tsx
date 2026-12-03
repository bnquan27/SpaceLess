import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isTauri } from '@tauri-apps/api/core'
import { Activity, CircleAlert, LoaderCircle, WifiOff } from 'lucide-react'
import type { ConnectionIssue } from '@/lib/connection'

const messages: Record<ConnectionIssue, [string, string]> = {
  offline: ['Thiết bị đang mất kết nối mạng', 'Kiểm tra Wi-Fi hoặc cáp mạng rồi thử lại.'],
  unreachable: ['Không thể kết nối tới máy chủ', 'SpaceLessApp chưa nhận được phản hồi. Bạn có thể thử lại hoặc thoát ứng dụng.'],
  unavailable: ['Máy chủ đang gặp sự cố', 'Dịch vụ tạm thời không khả dụng. Vui lòng quay lại sau.'],
  maintenance: ['Máy chủ đang bảo trì', 'Bạn có thể thoát SpaceLessApp và quay lại sau.'],
  configuration_error: ['Không thể đọc cấu hình kết nối', 'Vui lòng mở đúng bản SpaceLessApp hoặc khởi động lại ứng dụng.'],
}

export function AppStatusScreen({ issue, loading, error, overlay = false, onRetry, onLogout }: {
  issue?: ConnectionIssue; loading?: string; error?: string; overlay?: boolean; onRetry?: () => void; onLogout?: () => void
}) {
  const [closeError, setCloseError] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (overlay || issue || error) heading.current?.focus() }, [overlay, issue, error])
  const reconnecting = overlay && issue === 'offline'
  const [title, detail] = reconnecting
    ? ['Đang kết nối lại…', 'Thiết bị đang mất kết nối mạng. Không gian và bản nháp của bạn vẫn được giữ nguyên.']
    : issue ? messages[issue] : error ? ['Không thể mở không gian của bạn', error] : [loading ?? 'Đang kết nối tới máy chủ…', 'Vui lòng chờ trong giây lát.']
  const busy = reconnecting || (!issue && !error)
  const Icon = busy ? LoaderCircle : issue === 'offline' ? WifiOff : issue === 'maintenance' ? Activity : CircleAlert
  return <section className={`app-status ${overlay ? 'app-status-overlay' : ''}`} aria-labelledby="app-status-title" role={overlay ? 'dialog' : undefined}>
    <div className="app-status-card">
      <div className="app-status-brand">SpaceLessApp</div>
      <Icon aria-hidden="true" className={`app-status-icon ${busy ? 'app-status-spin' : ''}`} />
      <div role={busy ? 'status' : 'alert'}>
        <h1 id="app-status-title" tabIndex={-1} ref={heading}>{title}</h1>
        <p>{detail}</p>
      </div>
      <div className="app-status-actions">
        {(issue || error) && onRetry && <button type="button" onClick={onRetry}>Thử lại</button>}
        {issue && issue !== 'offline' && isTauri() && <button type="button" onClick={() => {
          setCloseError(false)
          void getCurrentWindow().close().catch(() => setCloseError(true))
        }}>Thoát ứng dụng</button>}
        {onLogout && <button type="button" onClick={onLogout}>Đăng xuất</button>}
      </div>
      {closeError && <p role="alert">Không thể thoát ứng dụng. Vui lòng dùng nút đóng cửa sổ.</p>}
    </div>
  </section>
}

export function MessageHistoryStatus({ loading, error, empty, retry }: {
  loading: boolean; error: string; empty: boolean; retry: () => void
}) {
  if (error) return <div className="message-history-status"><p role="alert">{error}</p><button type="button" onClick={retry}>Thử lại</button></div>
  if (loading) return <div className="message-history-status" role="status"><LoaderCircle className="app-status-spin" size={17} aria-hidden="true" />Đang tải tin nhắn…</div>
  if (empty) return <p className="message-history-status">Chưa có tin nhắn.</p>
  return null
}