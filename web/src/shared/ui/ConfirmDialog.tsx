import { useEffect, useId, useRef } from 'react';
import { Button } from './Button';
import { ErrorNotice } from './ErrorNotice';

interface ConfirmDialogProps {
  title: string;
  consequence: string;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  error: Error | null;
  onConfirm: () => void;
  onClose: () => void;
}

/** Decisão sem volta. O navegador prende o foco, fecha com Esc e devolve o foco a quem abriu. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-titulo`}
      aria-describedby={`${id}-efeito`}
      onCancel={props.onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-120 rounded-2xl border border-divider bg-surface p-6 text-body shadow-[0_8px_28px_rgb(1_39_108/12%)] backdrop:bg-black/50"
    >
      <h2 id={`${id}-titulo`} className="font-heading text-section font-semibold text-title">
        {props.title}
      </h2>
      <p id={`${id}-efeito`} className="my-4">
        {props.consequence}
      </p>
      <ErrorNotice error={props.error} />
      <div className="flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={props.onClose}>
          Cancelar
        </Button>
        <Button
          variant="danger"
          busy={props.busy}
          busyLabel={props.busyLabel}
          onClick={props.onConfirm}
        >
          {props.confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
