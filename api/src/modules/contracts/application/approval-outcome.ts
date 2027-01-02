import { createHash } from 'node:crypto';
import { originalPlan } from './contract-access.js';
import { applyToForecast } from './forecast-outcome.js';
import { refreshMargin } from './margin-projection.js';
import type {
  Amendment,
  ApprovalDocument,
  Contract,
  ContractRepository,
  CostPlan,
  Schedule,
} from './ports/contracts.js';

interface ApprovedContent {
  contract: Contract;
  schedule: Schedule;
  /** Sem plano, o aditivo não muda os custos. */
  plan?: CostPlan | undefined;
  amendment?: Amendment | undefined;
}

/** Resumo de tudo o que o aprovador está aprovando. Calcule sempre sobre o que veio do banco. */
export function contentHash({ contract, schedule, plan, amendment = undefined }: ApprovedContent): string {
  const { status: _status, version: _version, ...terms } = contract;
  const { valorTotal, fimVigencia, condicoes, linhas } = schedule;
  const content = [
    // O que não foi informado fica fora: um campo novo não muda o resumo do que já foi enviado.
    Object.entries(terms)
      .filter(([, value]) => value !== null)
      .sort(([a], [b]) => a.localeCompare(b)),
    [valorTotal, fimVigencia],
    condicoes.map((item) => [
      item.tipo,
      item.valor,
      item.percentual,
      item.competenciaInicio,
      item.competenciaFim,
      item.observacao,
    ]),
    linhas.map(({ competencia, valor, condicao }) => [competencia, valor, condicao]),
    amendment ? [amendment.numero, amendment.descricao, amendment.vigenteDesde] : null,
    ...(plan ? [plan.itens.map(({ tipo, descricao, meses }) => [tipo, descricao, monthsOf(meses)])] : []),
  ];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

const monthsOf = (meses: CostPlan['itens'][number]['meses']): string[][] =>
  meses.map(({ competencia, valor }) => [competencia, valor]);

/** Aprova ou, sem data, recusa o aditivo com a receita e os custos que ele trouxe. */
export async function decideAmendment(
  repo: ContractRepository,
  { id, contratoId }: Amendment,
  aprovadoEm: Date | null,
): Promise<void> {
  const status = aprovadoEm ? 'APROVADO' : 'RECUSADO';
  await repo.updateAmendmentStatus(id, status);
  const schedule = (await repo.listSchedules(contratoId)).find(({ aditivoId }) => aditivoId === id);
  if (schedule) await repo.decideSchedule(schedule.id, status, aprovadoEm);
  const plan = (await repo.listCostPlans(contratoId)).find(({ aditivoId }) => aditivoId === id);
  if (plan) await repo.decideCostPlan(plan.id, status, aprovadoEm);
}

async function applyToContract(
  repo: ContractRepository,
  contratoId: string,
  approved: boolean,
  now: Date,
): Promise<void> {
  const contract = await repo.find(contratoId, null, { lock: true });
  if (contract?.status !== 'EM_APROVACAO') return;
  const [schedule] = await repo.listSchedules(contratoId);
  if (!schedule) return;
  if (approved) {
    const plan = originalPlan(await repo.listCostPlans(contratoId));
    const hash = contentHash({ contract, schedule, plan });
    if (!(await repo.isApproved({ tipoDocumento: 'CONTRATO', documentoId: contratoId }, hash))) return;
    await repo.decideSchedule(schedule.id, 'APROVADO', now);
    if (plan) await repo.decideCostPlan(plan.id, 'APROVADO', now);
    await refreshMargin(repo, contract);
  }
  const status = approved ? 'ATIVO' : 'RASCUNHO';
  await repo.update({ ...contract, status, version: contract.version + 1 });
  await repo.audit({
    action: approved ? 'CONTRATO_ATIVADO' : 'CONTRATO_DEVOLVIDO',
    entity: 'contrato',
    entityId: contratoId,
    before: { status: contract.status },
    after: { status },
  });
}

async function applyToAmendment(
  repo: ContractRepository,
  aditivoId: string,
  approved: boolean,
  now: Date,
): Promise<void> {
  const found = await repo.findAmendment(aditivoId);
  if (!found) return;
  // Trava primeiro o contrato, como fazem as rotas, e só então relê o aditivo.
  const contract = await repo.find(found.contratoId, null, { lock: true });
  const amendment = await repo.findAmendment(aditivoId);
  if (!contract || amendment?.status !== 'EM_APROVACAO') return;
  const schedule = (await repo.listSchedules(contract.id)).find((item) => item.aditivoId === aditivoId);
  if (!schedule) return;
  const { valorTotal, fimVigencia } = schedule;
  const changed = { ...contract, valorTotal, fimVigencia, version: contract.version + 1 };
  if (approved) {
    const plan = (await repo.listCostPlans(contract.id)).find((item) => item.aditivoId === aditivoId);
    const hash = contentHash({ contract, schedule, plan, amendment });
    if (!(await repo.isApproved({ tipoDocumento: 'ADITIVO', documentoId: aditivoId }, hash))) return;
    await repo.update(changed);
  }
  await decideAmendment(repo, amendment, approved ? now : null);
  if (approved) await refreshMargin(repo, changed);
  const status = approved ? 'APROVADO' : 'RECUSADO';
  await repo.audit({
    action: approved ? 'ADITIVO_APROVADO' : 'ADITIVO_RECUSADO',
    entity: 'aditivo',
    entityId: aditivoId,
    before: { valorTotal: contract.valorTotal, fimVigencia: contract.fimVigencia },
    after: { status, valorTotal: schedule.valorTotal, fimVigencia: schedule.fimVigencia },
  });
}

/** Trata a decisão de `approvals`. Reler o estado atual torna inofensivo um evento atrasado. */
export async function applyDecision(
  repo: ContractRepository,
  { tipoDocumento, documentoId }: ApprovalDocument,
  approved: boolean,
  now: Date,
): Promise<void> {
  const apply = { CONTRATO: applyToContract, ADITIVO: applyToAmendment, PREVISAO: applyToForecast };
  await apply[tipoDocumento](repo, documentoId, approved, now);
}
