import type { ComponentProps } from 'react';
import { Field, type FieldProps } from './Field';

/** Campo de texto, data ou senha. */
export function TextField({
  label,
  help,
  error,
  ...input
}: FieldProps & Omit<ComponentProps<'input'>, keyof FieldProps>) {
  return (
    <Field label={label} help={help} error={error}>
      {(control) => <input {...input} {...control} />}
    </Field>
  );
}
