import { AppError } from './errors.js';

export const SYSTEM_PROFILES = {
  ADMINISTRADOR: { nome: 'Administrador', exigeTotp: true },
  FINANCEIRO: { nome: 'Financeiro', exigeTotp: true },
  AUDITOR: { nome: 'Auditor', exigeTotp: true },
  GESTOR_CONTRATO: { nome: 'Gestor de contrato', exigeTotp: false },
  COMERCIAL: { nome: 'Comercial', exigeTotp: false },
  COMPRAS: { nome: 'Compras', exigeTotp: false },
  PRESTADOR_PJ: { nome: 'Prestador PJ', exigeTotp: false },
} as const;

export type SystemProfile = keyof typeof SYSTEM_PROFILES;

/**
 * Catálogo de permissões e os perfis do sistema que têm cada uma. Cada módulo acrescenta as suas.
 * O Auditor recebe toda permissão de leitura, e nenhuma outra, sem precisar constar aqui.
 */
const CATALOG = {
  'identity:usuario:read': ['ADMINISTRADOR'],
  'identity:usuario:create': ['ADMINISTRADOR'],
  'identity:usuario:update': ['ADMINISTRADOR'],
  'identity:perfil:read': ['ADMINISTRADOR'],
  'identity:perfil:admin': ['ADMINISTRADOR'],
  'identity:sessao:admin': ['ADMINISTRADOR'],
  'identity:auditoria:read': ['ADMINISTRADOR'],
  'parties:parceiro:create': ['ADMINISTRADOR'],
  'parties:cliente:read': ['ADMINISTRADOR', 'FINANCEIRO', 'COMERCIAL'],
  'parties:cliente:create': ['ADMINISTRADOR'],
  'parties:cliente:update': ['ADMINISTRADOR'],
  'parties:fornecedor:read': ['ADMINISTRADOR', 'FINANCEIRO', 'COMPRAS'],
  'parties:fornecedor:create': ['ADMINISTRADOR'],
  'parties:fornecedor:update': ['ADMINISTRADOR'],
  'parties:banco:read': ['ADMINISTRADOR', 'FINANCEIRO'],
  'parties:banco:update': ['ADMINISTRADOR'],
  'parties:banco:approve': ['ADMINISTRADOR', 'FINANCEIRO'],
  'catalog:plano:read': ['ADMINISTRADOR', 'FINANCEIRO'],
  'catalog:plano:admin': ['ADMINISTRADOR'],
  'catalog:taxonomia:read': ['ADMINISTRADOR', 'FINANCEIRO', 'COMERCIAL', 'COMPRAS'],
  'catalog:taxonomia:admin': ['ADMINISTRADOR'],
  'catalog:fiscal:read': ['ADMINISTRADOR', 'FINANCEIRO'],
  'catalog:fiscal:admin': ['ADMINISTRADOR'],
  'approvals:alcada:read': ['ADMINISTRADOR'],
  'approvals:alcada:admin': ['ADMINISTRADOR'],
  'approvals:solicitacao:read': ['ADMINISTRADOR', 'FINANCEIRO', 'GESTOR_CONTRATO'],
  'approvals:solicitacao:decide': ['ADMINISTRADOR', 'FINANCEIRO', 'GESTOR_CONTRATO'],
  'contracts:contrato:read': ['ADMINISTRADOR', 'FINANCEIRO', 'GESTOR_CONTRATO', 'COMERCIAL'],
  'contracts:contrato:create': ['ADMINISTRADOR', 'COMERCIAL'],
  'contracts:contrato:update': ['ADMINISTRADOR', 'COMERCIAL'],
  'contracts:contrato:admin': ['ADMINISTRADOR'],
  'contracts:aditivo:create': ['ADMINISTRADOR', 'COMERCIAL'],
  'contracts:custo:update': ['ADMINISTRADOR', 'COMERCIAL', 'GESTOR_CONTRATO'],
  'contracts:previsao:update': ['ADMINISTRADOR', 'GESTOR_CONTRATO'],
  'contracts:margem:read': ['ADMINISTRADOR', 'FINANCEIRO', 'GESTOR_CONTRATO', 'COMERCIAL'],
  'contracts:margem:recalcular': ['ADMINISTRADOR', 'FINANCEIRO'],
  'documents:arquivo:read': ['ADMINISTRADOR', 'FINANCEIRO'],
  'documents:arquivo:create': ['ADMINISTRADOR', 'FINANCEIRO'],
  'billing:nota:read': ['ADMINISTRADOR', 'FINANCEIRO'],
  'billing:nota:upload': ['ADMINISTRADOR', 'FINANCEIRO'],
  'billing:nota:confirm': ['ADMINISTRADOR', 'FINANCEIRO'],
  'billing:titulo:read': ['ADMINISTRADOR', 'FINANCEIRO'],
  'billing:titulo:update': ['ADMINISTRADOR', 'FINANCEIRO'],
  'treasury:conta:read': ['ADMINISTRADOR', 'FINANCEIRO'],
  'treasury:conta:admin': ['ADMINISTRADOR'],
  'payables:lote:read': ['ADMINISTRADOR', 'FINANCEIRO'],
  'payables:lote:create': ['FINANCEIRO'],
  'payables:lote:send': ['FINANCEIRO'],
} as const satisfies Record<string, readonly SystemProfile[]>;

export type Permission = keyof typeof CATALOG;

export const PERMISSIONS = Object.keys(CATALOG) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.hasOwn(CATALOG, value);
}

export function systemProfilePermissions(profile: SystemProfile): Permission[] {
  if (profile === 'AUDITOR') return PERMISSIONS.filter((permission) => permission.endsWith(':read'));
  return PERMISSIONS.filter((permission) =>
    (CATALOG[permission] as readonly SystemProfile[]).includes(profile),
  );
}

export type ScopeType = 'EMPRESA' | 'CENTRO_CUSTO' | 'CONTRATO' | 'PROPRIO';

export interface Grant {
  permissao: Permission;
  escopoTipo: ScopeType;
  escopoIds: string[];
}

/** Quem faz a ação, já autenticado. */
export interface Principal {
  usuarioId: string;
  empresaId: string;
  sessaoId: string;
  grants: Grant[];
}

/** Devolve com que alcance a pessoa tem a permissão. Sem nenhuma, nega. */
export function authorize(principal: Principal, permission: Permission): Grant[] {
  const grants = principal.grants.filter((grant) => grant.permissao === permission);
  if (grants.length === 0) throw forbidden();
  return grants;
}

/** Para ações que valem na empresa toda: um alcance menor não serve. */
export function authorizeCompanyWide(principal: Principal, permission: Permission): void {
  if (!authorize(principal, permission).some((grant) => grant.escopoTipo === 'EMPRESA')) {
    throw forbidden();
  }
}

export function forbidden(): AppError {
  return new AppError('forbidden', 'SEM_PERMISSAO', 'Você não tem permissão para esta ação');
}
