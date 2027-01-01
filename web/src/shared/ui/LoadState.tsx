import type { ReactNode } from 'react';
import { Button } from './Button';
import { ErrorNotice } from './ErrorNotice';

interface LoadStateProps<T> {
  query: {
    data: T | undefined;
    error: Error | null;
    isFetching: boolean;
    refetch: () => Promise<unknown>;
  };
  children: (data: T) => ReactNode;
}

/** Espera, falha e conteúdo de uma consulta. O que já foi carregado continua na tela. */
export function LoadState<T>({ query, children }: LoadStateProps<T>) {
  const { data, error, isFetching, refetch } = query;
  return (
    <>
      {error && (
        <div className="mt-6 max-w-160">
          <p className="mb-4 font-semibold">Não foi possível carregar os dados</p>
          <ErrorNotice error={error} />
          <Button busy={isFetching} busyLabel="Carregando…" onClick={() => void refetch()}>
            Tentar novamente
          </Button>
        </div>
      )}
      {data !== undefined && children(data)}
      {data === undefined && !error && (
        <p role="status" className="mt-6 min-h-32">
          Carregando…
        </p>
      )}
    </>
  );
}
