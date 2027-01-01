import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, linkOptions, Outlet } from '@tanstack/react-router';
import { sessionQuery, signOut, type Me } from '../api/access';
import { canInCompany, canSomewhere } from '../features/access/permissions';
import { canOpenRegistries } from '../features/registries/RegistriesLayout';
import { Button } from '../shared/ui/Button';
import { ErrorNotice } from '../shared/ui/ErrorNotice';
import { endSession } from './queryClient';
import { ThemeSelect } from './ThemeSelect';

const MENU = linkOptions([
  { to: '/', label: 'Início' },
  { to: '/aprovacoes', label: 'Aprovações' },
  { to: '/cadastros', label: 'Cadastros' },
  { to: '/auditoria', label: 'Auditoria' },
  { to: '/situacao', label: 'Situação do sistema' },
]);

/** Áreas que nem todo perfil consulta. As outras aparecem para todos. */
const OPENS: Partial<Record<(typeof MENU)[number]['to'], (session: Me) => boolean>> = {
  '/aprovacoes': (session) => canSomewhere(session, 'approvals:solicitacao:decide'),
  '/cadastros': canOpenRegistries,
  '/auditoria': (session) => canInCompany(session, 'identity:auditoria:read'),
};

/** Cabeçalho de todas as telas. O menu só aparece para quem entrou. */
export function Shell() {
  const client = useQueryClient();
  // Só lê o que já foi carregado: a tela pública não depende de sessão.
  const { data: session } = useQuery({ ...sessionQuery, enabled: false });
  const leave = useMutation({ mutationFn: signOut, onSuccess: () => endSession(client) });

  return (
    <>
      <a
        href="#conteudo"
        className="sr-only text-link focus:not-sr-only focus:absolute focus:m-4 focus:bg-surface focus:p-3"
      >
        Pular para o conteúdo
      </a>
      <header className="border-b border-divider bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
          <p className="font-heading text-section font-semibold text-title">
            Supply <span className="text-control text-muted">DXCA Tech</span>
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2">
            {session && <p className="min-w-0 break-words">{session.usuario.nome}</p>}
            <ThemeSelect />
            {session && (
              <Button
                variant="secondary"
                busy={leave.isPending}
                busyLabel="Saindo…"
                onClick={() => leave.mutate()}
              >
                Sair
              </Button>
            )}
          </div>
        </div>
        {session && (
          <nav aria-label="Principal" className="mx-auto max-w-7xl px-4 pb-2 sm:px-6 lg:px-8">
            <ul className="flex flex-wrap gap-2">
              {MENU.filter(({ to }) => OPENS[to]?.(session) ?? true).map(({ label, ...link }) => (
                <li key={link.to}>
                  <Link
                    {...link}
                    className="flex min-h-11 items-center rounded-control border-b-2 border-transparent px-3 text-control text-title aria-[current=page]:border-action aria-[current=page]:bg-selected aria-[current=page]:font-semibold"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>
      <main id="conteudo" tabIndex={-1} className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <ErrorNotice error={leave.error} />
        <Outlet />
      </main>
    </>
  );
}
