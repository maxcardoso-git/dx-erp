import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorize, type Permission, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import type {
  Contract,
  ContractRepository,
  ContractStore,
  CostPlan,
  Reach,
  Schedule,
} from './ports/contracts.js';

/** Quem faz a mudança, em que contrato e sobre qual versão. */
export interface ChangeTarget {
  principal: Principal;
  permission: Permission;
  id: string;
  version: number;
  origin: RequestOrigin;
}

/** O gestor sempre alcança os próprios contratos, além do que o perfil dele der. */
export function reachOf(principal: Principal, permission: Permission): Reach {
  const grants = authorize(principal, permission);
  if (grants.some(({ escopoTipo }) => escopoTipo === 'EMPRESA')) return null;
  const idsOf = (type: string): string[] =>
    grants.filter(({ escopoTipo }) => escopoTipo === type).flatMap(({ escopoIds }) => escopoIds);
  return {
    gestorId: principal.usuarioId,
    contratoIds: idsOf('CONTRATO'),
    centroCustoIds: idsOf('CENTRO_CUSTO'),
  };
}

export async function readContract<T>(
  store: ContractStore,
  { principal, permission, id }: Pick<ChangeTarget, 'principal' | 'permission' | 'id'>,
  work: (repo: ContractRepository, contract: Contract) => Promise<T>,
): Promise<T> {
  const reach = reachOf(principal, permission);
  return store.run({ empresaId: principal.empresaId }, async (repo) => {
    const contract = await repo.find(id, reach);
    if (!contract) throw notFound();
    return work(repo, contract);
  });
}

export async function changeContract<T>(
  store: ContractStore,
  { principal, permission, id, version, origin }: ChangeTarget,
  work: (repo: ContractRepository, before: Contract) => Promise<T>,
): Promise<T> {
  const reach = reachOf(principal, permission);
  const { empresaId, usuarioId } = principal;
  return store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
    const before = await repo.find(id, reach, { lock: true });
    if (!before) throw notFound();
    if (before.version !== version) {
      throw new AppError(
        'conflict',
        'CONFLITO_VERSAO',
        'Outra pessoa mudou este contrato. Abra de novo e refaça a mudança',
      );
    }
    return work(repo, before);
  });
}

/** A versão que vale: a última aprovada ou, no contrato novo, o rascunho. */
export function currentSchedule(schedules: Schedule[]): Schedule {
  const current = schedules.findLast(({ status }) => status === 'APROVADO') ?? schedules[0];
  if (!current) throw notFound();
  return current;
}

/** O plano com que o contrato nasceu. Contrato aprovado antes de haver planos não tem. */
export function originalPlan(plans: CostPlan[]): CostPlan | undefined {
  return plans.find(({ aditivoId, tipo }) => aditivoId === null && tipo === 'BASELINE');
}

/** O último combinado com o cliente, sem as revisões da previsão. */
export function agreedSchedule(schedules: Schedule[]): Schedule {
  return currentSchedule(schedules.filter(({ tipo }) => tipo === 'BASELINE'));
}

export function currentPlan(plans: CostPlan[]): CostPlan | undefined {
  return plans.findLast(({ status }) => status === 'APROVADO') ?? originalPlan(plans);
}
