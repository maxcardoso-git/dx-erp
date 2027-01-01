import { useSuspenseQuery } from '@tanstack/react-query';
import { sessionQuery, type Me } from '../../api/access';

export type Permission = Me['permissoes'][number]['permissao'];

/**
 * Diz o que mostrar. Quem nega de verdade é o Backend.
 * Cadastros e auditoria são da empresa inteira: perfil limitado a alguns contratos não os abre.
 */
export const canInCompany = (session: Me, permission: Permission): boolean =>
  session.permissoes.some(
    ({ permissao, escopo_tipo }) => permissao === permission && escopo_tipo === 'EMPRESA',
  );

/** Aprovações também valem para quem cuida só de alguns contratos. */
export const canSomewhere = (session: Me, permission: Permission): boolean =>
  session.permissoes.some(({ permissao }) => permissao === permission);

/** Só para telas abaixo de `RequireSession`, que já carregou a sessão. */
export function usePermissions() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  return {
    userId: session?.usuario.id,
    can: (permission: Permission) => session !== null && canInCompany(session, permission),
  };
}
