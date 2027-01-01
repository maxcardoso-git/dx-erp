import type { ComponentProps } from 'react';
import { Field, type FieldProps } from './Field';

/** Campo de texto com várias linhas. */
export function TextAreaField({
  label,
  help,
  error,
  ...input
}: FieldProps & Omit<ComponentProps<'textarea'>, keyof FieldProps>) {
  return (
    <Field label={label} help={help} error={error}>
      {({ className, ...control }) => (
        <textarea rows={3} {...input} {...control} className={`${className} py-2`} />
      )}
    </Field>
  );
}
