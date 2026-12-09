import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type Field = HTMLInputElement | HTMLTextAreaElement
type Action = 'cut' | 'copy' | 'paste' | 'all'
type Popup = { x: number; y: number; origin: HTMLElement; field: Field | null; editor: HTMLElement | null; selection: Range | null; text: string }

function textField(target: HTMLElement): Field | null {
  if (target instanceof HTMLTextAreaElement) return target.disabled ? null : target
  if (target instanceof HTMLInputElement && !target.disabled && /^(text|search|tel|url|email|password)$/.test(target.type)) return target
  return null
}

function isPassword(field: Field | null | undefined) {
  return field?.type === 'password' || /^(current|new)-password$/.test(field?.autocomplete ?? '')
}

export function DesktopEditContextMenu() {
  const [popup, setPopup] = useState<Popup | null>(null)
  const [notice, setNotice] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const open = (event: MouseEvent | KeyboardEvent) => {
      if (event.defaultPrevented || !(event.target instanceof HTMLElement) || event.target.closest('[role="menu"]')) return
      const editor = event.target.closest<HTMLElement>('[data-dm-editor][contenteditable="true"]')
      if (!editor && !textField(event.target) && event.target.closest('[data-message-frame]')) return
      event.preventDefault()
      const origin = event.target
      const field = textField(origin)
      const selection = window.getSelection()
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null
      const text = field
        ? isPassword(field) ? '' : field.selectionStart === null
          ? document.activeElement === field ? selection?.toString() ?? '' : ''
          : field.value.slice(field.selectionStart, field.selectionEnd ?? undefined)
        : range?.intersectsNode(origin) ? selection?.toString() ?? '' : ''
      if (!field && !editor && !text) return
      const box = (editor ?? origin).getBoundingClientRect()
      setNotice('')
      const editorRange = editor && range && editor.contains(range.commonAncestorContainer) ? range.cloneRange() : null
      setPopup({ origin, field, editor, selection: editorRange, text: editor ? editorRange?.toString() ?? '' : text, x: event instanceof MouseEvent ? event.clientX || box.left : box.left, y: event instanceof MouseEvent ? event.clientY || box.bottom : box.bottom })
    }
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) open(event)
    }
    document.addEventListener('contextmenu', open)
    document.addEventListener('keydown', keyboard)
    return () => { document.removeEventListener('contextmenu', open); document.removeEventListener('keydown', keyboard) }
  }, [])

  useLayoutEffect(() => {
    if (!popup || !menuRef.current) return
    const menu = menuRef.current
    const box = menu.getBoundingClientRect()
    menu.style.left = `${Math.max(8, Math.min(popup.x, window.innerWidth - box.width - 8))}px`
    menu.style.top = `${Math.max(8, Math.min(popup.y, window.innerHeight - box.height - 8))}px`
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [popup])

  useEffect(() => {
    if (!popup) return
    const dismiss = () => setPopup(null)
    const outside = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) dismiss() }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [popup])

  function close({ field, origin, editor, selection }: Popup) {
    setPopup(null)
    const target = editor ?? field ?? origin
    target.focus({ preventScroll: true })
    if (editor && selection && editor.contains(selection.commonAncestorContainer)) {
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(selection)
    }
  }

  async function run(action: Action, current: Popup) {
    const { field, editor, text } = current
    close(current)
    try {
      if (action === 'all') { if (editor) window.getSelection()?.selectAllChildren(editor); else field?.select(); return }
      const editorRange = window.getSelection()?.rangeCount && editor ? window.getSelection()!.getRangeAt(0).cloneRange() : null
      const editorText = editor?.textContent
      const before = field && [field.value, field.selectionStart, field.selectionEnd] as const
      if (action === 'copy' || action === 'cut') await navigator.clipboard.writeText(text)
      if (action === 'copy') return
      const paste = action === 'paste' ? await navigator.clipboard.readText() : ''
      if (editor) {
        const current = window.getSelection()
        if (!editor.isConnected || !editor.isContentEditable || document.activeElement !== editor || editor.textContent !== editorText || !editorRange || !current?.rangeCount) return
        const range = current.getRangeAt(0)
        if (range.compareBoundaryPoints(Range.START_TO_START, editorRange) || range.compareBoundaryPoints(Range.END_TO_END, editorRange)) return
        if (action === 'cut') { if (!document.execCommand('delete')) throw new Error('Edit failed') }
        else if (paste) {
          const data = new DataTransfer(); data.setData('text/plain', paste)
          editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        }
        return
      }
      if (!field?.isConnected || field !== document.activeElement || field.readOnly || field.disabled) return
      if (before && (field.value !== before[0] || field.selectionStart !== before[1] || field.selectionEnd !== before[2])) return
      if (action === 'paste' && !paste) return
      const value = field instanceof HTMLTextAreaElement ? paste : paste.replace(/[\r\n]/g, '')
      // Chromium's editing commands dispatch input to React and keep the native undo history.
      if (!document.execCommand(action === 'cut' ? 'delete' : 'insertText', false, value)) throw new Error('Edit failed')
    } catch {
      setNotice('Không thể chỉnh sửa từ menu. Hãy thử phím tắt bàn phím.')
    }
  }

  const field = popup?.field
  const items: { action: Action; label: string; shortcut: string; disabled?: boolean }[] = []
  if (popup) {
    if (popup.editor || (field && !field.readOnly && !isPassword(field))) items.push({ action: 'cut', label: 'Cắt', shortcut: 'Ctrl+X', disabled: !popup.text })
    if (!isPassword(field)) items.push({ action: 'copy', label: 'Sao chép', shortcut: 'Ctrl+C', disabled: !popup.text })
    if (popup.editor || (field && !field.readOnly)) items.push({ action: 'paste', label: 'Dán', shortcut: 'Ctrl+V' })
    if (popup.editor || field) items.push({ action: 'all', label: 'Chọn tất cả', shortcut: 'Ctrl+A' })
  }

  return createPortal(<>
    {notice && <p role="status" className="fixed bottom-4 left-1/2 z-[120] -translate-x-1/2 rounded-lg border border-white/15 bg-ui-panel px-4 py-2 text-sm text-ui-ink">{notice}</p>}
    {popup && <div ref={menuRef} role="menu" aria-label="Chỉnh sửa văn bản"
      className="fixed z-[120] w-52 max-w-[calc(100vw-16px)] rounded-xl border border-white/15 bg-ui-panel p-1.5 text-ui-ink shadow-[0_12px_36px_#0008]"
      style={{ left: popup.x, top: popup.y }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); close(popup); return }
        if (event.key === 'Tab') { close(popup); return }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
        buttons[next]?.focus()
      }}>
      {items.map(({ action, label, shortcut, disabled }) => <button key={action} type="button" role="menuitem" disabled={disabled}
        className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-ui-edge focus-visible:bg-ui-edge disabled:opacity-50"
        onClick={() => void run(action, popup)}>{label}<kbd className="font-sans text-xs text-ui-accent">{shortcut}</kbd></button>)}
    </div>}
  </>, document.body)
}