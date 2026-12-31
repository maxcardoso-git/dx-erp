import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { AcceptInvite } from '../features/access/AcceptInvite';
import { RequireSession } from '../features/access/RequireSession';
import { Home } from '../features/home/Home';
import { SystemStatus } from '../features/status/SystemStatus';
import { NotFound } from '../shared/ui/NotFound';
import { Shell } from './Shell';

const root = createRootRoute({ component: Shell, notFoundComponent: NotFound });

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

/** Tudo abaixo daqui pede entrada. O endereço aberto é mantido. */
const signedIn = createRoute({
  getParentRoute: () => root,
  id: 'com-sessao',
  component: RequireSession,
});

const home = createRoute({ getParentRoute: () => signedIn, path: '/', component: Home });

const routeTree = root.addChildren([status, invite, signedIn.addChildren([home])]);

export function createAppRouter() {
  return createRouter({ routeTree });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
