import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { sessionQuery } from '../../api/access';

/** Depois da entrada, carrega a pessoa. Quem veio do convite vai para o início. */
export function useOpenSession(): () => Promise<void> {
  const client = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    // Uma falha aqui aparece na tela, com a opção de tentar de novo.
    await client.prefetchQuery({ ...sessionQuery, staleTime: 0 });
    if (window.location.pathname === '/convite') await navigate({ to: '/', replace: true });
  };
}
