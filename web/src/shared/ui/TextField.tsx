import { useId, type ComponentProps } from 'react';

interface TextFieldProps extends ComponentProps<'input'> {
  label: string;
  help?: string;
  error?: string | undefined;
}

/** Campo com rótulo sempre visível. Ajuda e erro são lidos junto com ele. */
export function TextField({ label, help, error, ...input }: TextFieldProps) {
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
      <input
        {...input}
        id={id}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy || undefined}
        className="mt-2 min-h-11 w-full rounded-control border border-control-border bg-surface px-3 text-base aria-invalid:border-danger"
      />
      {error && (
        <p id={`${id}-erro`} className="mt-2 text-help text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
