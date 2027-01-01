import type { ComponentProps } from 'react';
import { Field, type FieldProps } from './Field';

interface SelectFieldProps extends FieldProps, Omit<ComponentProps<'select'>, keyof FieldProps> {
  /** Valor e texto de cada opção. */
  options: Record<string, string>;
  /** Texto da opção vazia. Sem ele, a lista começa na primeira opção. */
  placeholder?: string;
}

/** Escolha de uma opção em uma lista curta. */
export function SelectField({
  label,
  help,
  error,
  options,
  placeholder,
  ...select
}: SelectFieldProps) {
  return (
    <Field label={label} help={help} error={error}>
      {(control) => (
        <select {...select} {...control}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {Object.entries(options).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
