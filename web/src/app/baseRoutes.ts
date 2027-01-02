import { createRootRoute, createRoute } from '@tanstack/react-router';
import { RequireSession } from '../features/access/RequireSession';
import { NotFound } from '../shared/ui/NotFound';
import { Shell } from './Shell';

export const root = createRootRoute({ component: Shell, notFoundComponent: NotFound });

/** Tudo abaixo daqui pede entrada. O endereço aberto é mantido. */
export const signedIn = createRoute({
  getParentRoute: () => root,
  id: 'com-sessao',
  component: RequireSession,
});
