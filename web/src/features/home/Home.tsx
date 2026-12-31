import { useSuspenseQuery } from '@tanstack/react-query';
import { sessionQuery } from '../../api/access';
import { PageTitle } from '../../shared/ui/PageTitle';

export function Home() {
  // Esta tela só abre com a sessão já carregada.
  const { data: session } = useSuspenseQuery(sessionQuery);
  if (!session) return null;
  const { usuario, empresa } = session;
  return (
    <div className="max-w-160">
      <PageTitle>Início</PageTitle>
      <section className="mt-6 rounded-panel border border-divider bg-surface p-4 sm:p-6">
        <h2 className="font-heading text-section font-semibold text-title">{empresa.razao_social}</h2>
        <p className="mt-2">
          Você entrou como {usuario.nome}, com o perfil{' '}
          {usuario.perfis.map((perfil) => perfil.nome).join(', ')}.
        </p>
        <p className="mt-2">As áreas do sistema aparecem no menu conforme ficam prontas.</p>
      </section>
    </div>
  );
}
