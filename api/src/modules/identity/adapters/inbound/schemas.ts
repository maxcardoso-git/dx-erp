import { z } from 'zod';
import { PERMISSIONS } from '../../../../shared/domain/access.js';
import type { ActiveSession, ScopedProfile } from '../../application/ports/identity.js';
import type { Profile, User } from '../../domain/user.js';

const nome = z.string().trim().min(2).max(120);
const senha = z.string().min(1).max(200);
const escopo = z.enum(['EMPRESA', 'CENTRO_CUSTO', 'CONTRATO', 'PROPRIO']);
const permissao = z.enum(PERMISSIONS);

export const idParams = z.object({ id: z.uuid() });
export const empty = z.null().describe('Sem conteúdo');

export const loginBody = z.strictObject({
  email: z.string().trim().min(3).max(254),
  senha,
  codigo: z.string().max(40).optional().describe('Código do aplicativo ou de recuperação'),
});

export const acceptInviteBody = z.strictObject({
  convite: z.string().min(1).max(200),
  nome,
  senha,
});

export const setupBody = z.strictObject({
  token_configuracao: z.string().max(2000).optional().describe('Sem ele, vale a sessão aberta'),
});

export const confirmSetupBody = z.strictObject({
  ...setupBody.shape,
  codigo: z.string().min(6).max(10),
});

export const session = z.object({
  access_token: z.string(),
  expira_em: z.iso.datetime().describe('Fim da sessão. O access_token vale 15 minutos'),
});

export const loginResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('autenticado'), ...session.shape }),
  z.object({ status: z.literal('configurar_segundo_fator'), token_configuracao: z.string() }),
]);

export const setupResponse = z.object({ segredo: z.string(), uri: z.string() });

export const recoveryResponse = z.object({
  codigos_recuperacao: z.array(z.string()),
  ...session.shape,
});

const assignment = z
  .strictObject({
    perfil_id: z.uuid(),
    escopo_tipo: escopo.default('EMPRESA'),
    escopo_ids: z.array(z.uuid()).max(500).default([]),
  })
  .refine(
    ({ escopo_tipo, escopo_ids }) =>
      ['CENTRO_CUSTO', 'CONTRATO'].includes(escopo_tipo) === escopo_ids.length > 0,
    { path: ['escopo_ids'], message: 'Informe os itens quando o alcance for por contrato ou centro de custo' },
  );

const assignments = z
  .array(assignment)
  .min(1)
  .max(20)
  .refine((items) => new Set(items.map((item) => item.perfil_id)).size === items.length, {
    message: 'O mesmo perfil aparece mais de uma vez',
  });

export const inviteBody = z.strictObject({ nome, email: z.email().max(254), perfis: assignments });
export const changeProfilesBody = z.strictObject({ perfis: assignments });

export function toScopedProfiles(items: z.infer<typeof assignments>): ScopedProfile[] {
  return items.map((item) => ({
    perfilId: item.perfil_id,
    escopoTipo: item.escopo_tipo,
    escopoIds: item.escopo_ids,
  }));
}

export const profileBody = z.strictObject({
  nome,
  exige_segundo_fator: z.boolean(),
  permissoes: z.array(permissao).max(200),
});

export const pageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.uuid().optional(),
});

export const userResponse = z.object({
  id: z.uuid(),
  nome: z.string(),
  email: z.string(),
  status: z.enum(['CONVIDADO', 'ATIVO', 'BLOQUEADO']),
  segundo_fator_ativo: z.boolean(),
  ultimo_acesso_em: z.iso.datetime().nullable(),
  perfis: z.array(
    z.object({
      perfil_id: z.uuid(),
      nome: z.string(),
      escopo_tipo: escopo,
      escopo_ids: z.array(z.uuid()),
    }),
  ),
});

export const userPage = z.object({ items: z.array(userResponse), next_cursor: z.uuid().nullable() });

export function toUserResponse(user: User): z.infer<typeof userResponse> {
  return {
    id: user.id,
    nome: user.nome,
    email: user.email,
    status: user.status,
    segundo_fator_ativo: user.totpAtivo,
    ultimo_acesso_em: user.ultimoAcessoEm?.toISOString() ?? null,
    perfis: user.perfis.map(({ perfil, escopoTipo, escopoIds }) => ({
      perfil_id: perfil.id,
      nome: perfil.nome,
      escopo_tipo: escopoTipo,
      escopo_ids: escopoIds,
    })),
  };
}

export const meResponse = z.object({
  usuario: userResponse,
  empresa: z.object({ id: z.uuid(), razao_social: z.string() }),
  permissoes: z.array(
    z.object({ permissao, escopo_tipo: escopo, escopo_ids: z.array(z.uuid()) }),
  ),
});

export const profileResponse = z.object({
  id: z.uuid(),
  nome: z.string(),
  sistema: z.boolean().describe('Perfis do sistema não podem ser alterados'),
  exige_segundo_fator: z.boolean(),
  permissoes: z.array(permissao),
});

export function toProfileResponse(profile: Profile): z.infer<typeof profileResponse> {
  return {
    id: profile.id,
    nome: profile.nome,
    sistema: profile.chave !== null,
    exige_segundo_fator: profile.exigeTotp,
    permissoes: profile.permissoes,
  };
}

export const profileList = z.object({ items: z.array(profileResponse) });
export const permissionList = z.object({ items: z.array(permissao) });

export const sessionList = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      ip: z.string().nullable(),
      navegador: z.string().nullable(),
      ultimo_uso_em: z.iso.datetime(),
      expira_em: z.iso.datetime(),
      atual: z.boolean(),
    }),
  ),
});

export function toSessionList(
  sessions: ActiveSession[],
  currentId: string,
): z.infer<typeof sessionList> {
  return {
    items: sessions.map((item) => ({
      id: item.id,
      ip: item.ip,
      navegador: item.userAgent,
      ultimo_uso_em: item.ultimoUsoEm.toISOString(),
      expira_em: item.expiraEm.toISOString(),
      atual: item.id === currentId,
    })),
  };
}
