import { useQuery } from '@tanstack/react-query';
import { Outlet } from '@tanstack/react-router';
import { sessionQuery } from '../../api/access';
import { Button } from '../../shared/ui/Button';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { PageTitle } from '../../shared/ui/PageTitle';
import { SignIn } from './SignIn';

/** Mostra a tela pedida a quem entrou, e a entrada a quem não entrou, no mesmo endereço. */
export function RequireSession() {
  const { data: session, error, isFetching, refetch } = useQuery(sessionQuery);

  if (session) return <Outlet />;
  if (error) {
    return (
      <div className="max-w-160">
        <PageTitle>Não foi possível carregar os dados</PageTitle>
        <div className="mt-6">
          <ErrorNotice error={error} />
          <Button busy={isFetching} busyLabel="Carregando…" onClick={() => void refetch()}>
            Tentar novamente
          </Button>
        </div>
      </div>
    );
  }
  if (session === undefined) return <p role="status">Carregando…</p>;
  return <SignIn />;
}
