import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import { ErrorNotice } from './ErrorNotice';

interface FormProps {
  /** Para formulário que abre dentro de uma tela: recebe o foco ao abrir. */
  title?: string;
  onSubmit: () => Promise<void>;
  onCancel?: () => void;
  error: Error | null;
  busy: boolean;
  submitLabel: string;
  busyLabel?: string;
  children: ReactNode;
}

/** Painel de formulário: aviso de falha no alto e ações no fim. */
export function Form({
  title,
  onSubmit,
  onCancel,
  error,
  busy,
  submitLabel,
  busyLabel = 'Salvando…',
  children,
}: FormProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    heading.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <form
      noValidate
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void onSubmit();
      }}
      className="mt-6 grid max-w-160 gap-4 rounded-panel border border-divider bg-surface p-4 sm:p-6"
    >
      {title && (
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-heading text-section font-semibold text-title"
        >
          {title}
        </h2>
      )}
      <ErrorNotice error={error} />
      {children}
      <div className="mt-4 flex flex-wrap justify-end gap-3">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
        )}
        <Button busy={busy} busyLabel={busyLabel}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
