import { QueryClient } from '@tanstack/react-query';
import { sessionQuery } from '../api/access';
import { ApiError, whenSessionEnds } from '../api/client';

const MAX_RETRIES = 2;

/** Só consultas se repetem sozinhas. Gravação espera a pessoa tentar de novo. */
export function createQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failures, error) =>
          failures < MAX_RETRIES && error instanceof ApiError && error.isUnavailable,
        staleTime: 30_000,
      },
      mutations: { retry: false },
    },
  });
  whenSessionEnds(() => endSession(client));
  return client;
}

/** Quem entrar depois, no mesmo navegador, não vê o que a pessoa anterior carregou. */
export function endSession(client: QueryClient): void {
  client.removeQueries({ predicate: (query) => query.queryKey[0] !== sessionQuery.queryKey[0] });
  client.setQueryData(sessionQuery.queryKey, null);
}
