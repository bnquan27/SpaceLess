import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';

interface ChannelModalProps {
  labelledBy: string;
  describedBy?: string;
  alert?: boolean;
  open?: boolean;
  dismissOnBackdrop?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onDismiss: () => void;
  className: string;
  children: ReactNode;
}

function keepTabInside(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented) return;

  const dialog = event.currentTarget;
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]'))
    .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible');
  const first = controls[0];
  const last = controls.at(-1);
  const active = document.activeElement;
  if (!first || !last) {
    event.preventDefault();
  } else if (active === dialog || active === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export function ChannelModal({ labelledBy, describedBy, alert, open = true, dismissOnBackdrop, returnFocusRef, onDismiss, className, children }: ChannelModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;
    const opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]')?.focus({ preventScroll: true });

    return () => {
      dialog.close();
      const target = returnFocusRef?.current ?? opener;
      if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
    };
  }, [open, returnFocusRef]);

  return <dialog
    ref={dialogRef}
    role={alert ? 'alertdialog' : undefined}
    aria-modal="true"
    aria-labelledby={labelledBy}
    aria-describedby={describedBy}
    className={`fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overscroll-contain backdrop:bg-black/75 ${className}`}
    onKeyDown={keepTabInside}
    onCancel={event => { event.preventDefault(); onDismiss(); }}
    onClick={event => {
      if (!dismissOnBackdrop || event.target !== event.currentTarget) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) onDismiss();
    }}
  >{children}</dialog>;
}
