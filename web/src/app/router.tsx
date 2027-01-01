import { createRoute, createRouter } from '@tanstack/react-router';
import { AcceptInvite } from '../features/access/AcceptInvite';
import { ApprovalsPage } from '../features/approvals/ApprovalsPage';
import { AuditPage } from '../features/audit/AuditPage';
import { toAuditFilters } from '../features/audit/filters';
import { Home } from '../features/home/Home';
import { SystemStatus } from '../features/status/SystemStatus';
import { root, signedIn } from './baseRoutes';
import { registryRoutes } from './registryRoutes';

const status = createRoute({
  getParentRoute: () => root,
  path: '/situacao',
  component: SystemStatus,
});

const invite = createRoute({
  getParentRoute: () => root,
  path: '/convite',
  component: AcceptInvite,
});

const home = createRoute({ getParentRoute: () => signedIn, path: '/', component: Home });

const approvals = createRoute({
  getParentRoute: () => signedIn,
  path: '/aprovacoes',
  component: ApprovalsPage,
});

const audit = createRoute({
  getParentRoute: () => signedIn,
  path: '/auditoria',
  validateSearch: toAuditFilters,
  component: function Audit() {
    const navigate = audit.useNavigate();
    return (
      <AuditPage
        filters={audit.useSearch()}
        onFilter={(filters) => void navigate({ search: filters })}
      />
    );
  },
});

const routeTree = root.addChildren([
  status,
  invite,
  signedIn.addChildren([home, approvals, registryRoutes, audit]),
]);

export function createAppRouter() {
  return createRouter({ routeTree });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
