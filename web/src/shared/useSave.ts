import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { FieldValues, UseFormSetError } from 'react-hook-form';
import { showFieldErrors } from './serverErrors';

interface SaveOptions<T extends FieldValues> {
  save: (values: T) => Promise<unknown>;
  /** O que precisa ser carregado de novo. Vale também na falha: outra pessoa pode ter mudado. */
  reload: QueryKey;
  setError: UseFormSetError<T>;
  onSaved: () => void;
}

/** Gravação de um formulário. Na falha, ele continua aberto, com o que foi digitado. */
export function useSave<T extends FieldValues>({
  save,
  reload,
  setError,
  onSaved,
}: SaveOptions<T>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: save,
    onSuccess: onSaved,
    onError: (error) => showFieldErrors(error, setError),
    onSettled: () => client.invalidateQueries({ queryKey: reload }),
  });
}
