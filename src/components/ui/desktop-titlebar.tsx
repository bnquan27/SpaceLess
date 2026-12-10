import { useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Copy, Minus, Square, X } from 'lucide-react'

const edges = ['North', 'South', 'West', 'East', 'NorthWest', 'NorthEast', 'SouthWest', 'SouthEast'] as const

export function DesktopTitlebar() {
  const app = getCurrentWindow()
  const [maximized, setMaximized] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    const sync = () => void app.isMaximized().then(value => { if (active) setMaximized(value) }).catch(() => {})
    const listener = app.onResized(sync)
    void listener.then(sync).catch(() => {})
    return () => { active = false; void listener.then(unlisten => unlisten()).catch(() => {}) }
  }, [app.label])

  async function run(action: () => Promise<void>) {
    setError(false)
    try { await action() } catch { setError(true) }
  }

  const maximize = maximized ? 'Khôi phục kích thước' : 'Phóng to'
  return <div className="desktop-titlebar" role="group" aria-label="Điều khiển cửa sổ">
    <div className="desktop-drag" data-tauri-drag-region><span>SpaceLess 0.1.1</span></div>
    <button type="button" title="Thu nhỏ" aria-label="Thu nhỏ" onClick={() => void run(() => app.minimize())}><Minus size={16} /></button>
    <button type="button" title={maximize} aria-label={maximize} onClick={() => void run(async () => { await app.toggleMaximize(); setMaximized(await app.isMaximized()) })}>{maximized ? <Copy size={13} /> : <Square size={13} />}</button>
    <button type="button" className="desktop-close" title="Đóng cửa sổ" aria-label="Đóng cửa sổ" onClick={() => void run(() => app.close())}><X size={17} /></button>
    {!maximized && edges.map(edge => <div key={edge} className={`desktop-resize desktop-resize-${edge.toLowerCase()}`} aria-hidden="true" onMouseDown={event => {
      if (event.button === 0) { event.preventDefault(); void run(() => app.startResizeDragging(edge)) }
    }} />)}
    {error && <span className="desktop-window-error" role="alert">Không thể điều khiển cửa sổ. Vui lòng thử lại.</span>}
  </div>
}
