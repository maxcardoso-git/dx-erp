import { useSuspenseQuery } from '@tanstack/react-query';
import { Link, linkOptions, Navigate, Outlet } from '@tanstack/react-router';
import { sessionQuery, type Me } from '../../api/access';
import { PageTitle } from '../../shared/ui/PageTitle';
import { canInCompany, type Permission } from '../access/permissions';

const LINKS = linkOptions([
  { to: '/cadastros/clientes', label: 'Clientes' },
  { to: '/cadastros/fornecedores', label: 'Fornecedores e PJs' },
  { to: '/cadastros/contas', label: 'Plano de contas' },
  { to: '/cadastros/centros-custo', label: 'Centros de custo' },
  { to: '/cadastros/aliquotas', label: 'Alíquotas' },
  { to: '/cadastros/regras-aprovacao', label: 'Regras de aprovação' },
]);

const NEEDS: Record<(typeof LINKS)[number]['to'], Permission> = {
  '/cadastros/clientes': 'parties:cliente:read',
  '/cadastros/fornecedores': 'parties:fornecedor:read',
  '/cadastros/contas': 'catalog:plano:read',
  '/cadastros/centros-custo': 'catalog:taxonomia:read',
  '/cadastros/aliquotas': 'catalog:fiscal:read',
  '/cadastros/regras-aprovacao': 'approvals:alcada:read',
};

const allowed = (session: Me) => LINKS.filter(({ to }) => canInCompany(session, NEEDS[to]));

export const canOpenRegistries = (session: Me): boolean => allowed(session).length > 0;

/** Menu dos cadastros, só com os que a pessoa pode consultar. */
export function RegistriesLayout() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  if (!session) return null;
  return (
    <>
      <nav aria-label="Cadastros" className="mb-8">
        <ul className="flex flex-wrap gap-2">
          {allowed(session).map(({ label, ...link }) => (
            <li key={link.to}>
              <Link
                {...link}
                className="flex min-h-11 items-center rounded-control border border-divider bg-surface px-3 text-control text-title aria-[current=page]:border-action aria-[current=page]:bg-selected aria-[current=page]:font-semibold"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <Outlet />
    </>
  );
}

/** Abre o primeiro cadastro que a pessoa pode consultar. */
export function RegistriesHome() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const first = session && allowed(session)[0];
  if (first) return <Navigate to={first.to} replace />;
  return (
    <>
      <PageTitle>Cadastros</PageTitle>
      <p className="mt-4">Seu perfil não consulta cadastros. Fale com o Administrador.</p>
    </>
  );
}
