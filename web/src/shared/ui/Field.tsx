import { useId, type ReactNode } from 'react';

export interface FieldProps {
  label: string;
  help?: string | undefined;
  error?: string | undefined;
}

interface ControlProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
  className: string;
}

/** Rótulo sempre visível, ajuda e erro de um campo. Ajuda e erro são lidos junto com ele. */
export function Field({
  label,
  help,
  error,
  children,
}: FieldProps & { children: (control: ControlProps) => ReactNode }) {
  const id = useId();
  const describedBy = [help && `${id}-ajuda`, error && `${id}-erro`].filter(Boolean).join(' ');
  return (
    <div>
      <label htmlFor={id} className="text-control font-semibold">
        {label}
      </label>
      {help && (
        <p id={`${id}-ajuda`} className="text-help text-muted">
          {help}
        </p>
      )}
      {children({
        id,
        'aria-invalid': error !== undefined,
        'aria-describedby': describedBy || undefined,
        className:
          'mt-2 min-h-11 w-full rounded-control border border-control-border bg-surface px-3 text-base aria-invalid:border-danger',
      })}
      {error && (
        <p id={`${id}-erro`} className="mt-2 text-help text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
