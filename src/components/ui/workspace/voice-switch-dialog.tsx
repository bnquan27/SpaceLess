import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface VoiceSwitchDialogProps {
  roomName: string;
  onCancel: () => void;
  onConfirm: (skipConfirmation: boolean) => void;
}

export function VoiceSwitchDialog({ roomName, onCancel, onConfirm }: VoiceSwitchDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [skipConfirmation, setSkipConfirmation] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); onCancel(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto workspace-corner-dialog border border-white/15 bg-[#1c172c] p-0 text-[#f4effa] shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
    >
      <div className="relative p-5 sm:p-6">
        <button
          type="button"
          aria-label="Đóng"
          onClick={onCancel}
          className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-xl text-[#b7aabe] transition hover:bg-white/5 hover:text-[#f4effa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c8b2f1]"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <h2 id={titleId} className="pr-10 text-xl font-bold sm:text-2xl">Bạn chắc chứ?</h2>
        <p id={descriptionId} className="mt-4 text-sm leading-7 text-[#b7aabe] [overflow-wrap:anywhere]">
          Bạn đang ở trong một phòng thoại. Bạn có muốn rời phòng hiện tại để chuyển sang{' '}
          <strong className="font-semibold text-[#f4effa]">{roomName}</strong> không?
        </p>
        <form
          onSubmit={event => { event.preventDefault(); onConfirm(skipConfirmation); }}
          className="mt-6 flex flex-col gap-4 min-[500px]:flex-row min-[500px]:items-center min-[500px]:justify-between"
        >
          <label className="flex min-h-8 w-fit cursor-pointer items-center gap-3 text-sm text-[#b7aabe]">
            <input
              type="checkbox"
              checked={skipConfirmation}
              onChange={event => setSkipConfirmation(event.target.checked)}
              className="h-4 w-4 shrink-0 accent-[#c8b2f1] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c8b2f1]"
            />
            Không hỏi lại
          </label>
          <div className="flex justify-end gap-3">
            <button
              ref={cancelRef}
              type="button"
              onClick={onCancel}
              className="min-h-11 flex-1 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c8b2f1] min-[500px]:min-w-28"
            >
              Hủy bỏ
            </button>
            <button
              type="submit"
              className="min-h-11 flex-1 rounded-xl bg-[#c8b2f1] px-4 py-2.5 text-sm font-semibold text-[#271737] transition hover:bg-[#d5c3f5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c8b2f1] min-[500px]:min-w-28"
            >
              Xác nhận
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
