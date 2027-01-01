import type { ComponentProps } from 'react';

/** Opção de marcar. O rótulo inteiro é área de toque. */
export function CheckboxField({ label, ...input }: { label: string } & ComponentProps<'input'>) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input {...input} type="checkbox" className="size-5 accent-action" />
      {label}
    </label>
  );
}
