import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError } from '../api/client';

/** Leva ao lado de cada campo o motivo que o Backend deu. Os nomes dos campos são os da API. */
export function showFieldErrors<T extends FieldValues>(
  error: Error,
  setError: UseFormSetError<T>,
): void {
  if (!(error instanceof ApiError)) return;
  for (const { field, message } of error.fields) setError(field as Path<T>, { message });
}
