import { useId, useLayoutEffect, useRef, type RefObject } from 'react'

export function AuthNoticeDialog({ title, message, onDismiss, returnFocus, fallbackFocus }: {
  title: string
  message: string
  onDismiss: () => void
  returnFocus: HTMLElement | null
  fallbackFocus: RefObject<HTMLInputElement | null>
}) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
  }, [])

  return <dialog ref={dialog} className="auth-notice-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-message`} onClose={event => {
    if (event.currentTarget.open) return
    onDismiss()
    const target = returnFocus?.isConnected && !returnFocus.matches(':disabled') ? returnFocus : fallbackFocus.current
    target?.focus({ preventScroll: true })
  }}>
    <h3 id={`${id}-title`}>{title}</h3>
    <p id={`${id}-message`}>{message}</p>
    <form method="dialog"><button autoFocus>Đã hiểu</button></form>
  </dialog>
}