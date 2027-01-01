import { createHash } from 'node:crypto';
import type {
  Amendment,
  ApprovalDocument,
  Contract,
  ContractRepository,
  Schedule,
} from './ports/contracts.js';

/** Resumo de tudo o que o aprovador está aprovando. Calcule sempre sobre o que veio do banco. */
export function contentHash(contract: Contract, schedule: Schedule, amendment: Amendment | null): string {
  const { status: _status, version: _version, ...terms } = contract;
  const { valorTotal, fimVigencia, condicoes, linhas } = schedule;
  const content = [
    Object.entries(terms).sort(([a], [b]) => a.localeCompare(b)),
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
    amendment && [amendment.numero, amendment.descricao, amendment.vigenteDesde],
  ];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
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
    const hash = contentHash(contract, schedule, null);
    if (!(await repo.isApproved({ tipoDocumento: 'CONTRATO', documentoId: contratoId }, hash))) return;
    await repo.decideSchedule(schedule.id, 'APROVADO', now);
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
  if (approved) {
    const hash = contentHash(contract, schedule, amendment);
    if (!(await repo.isApproved({ tipoDocumento: 'ADITIVO', documentoId: aditivoId }, hash))) return;
    const { valorTotal, fimVigencia } = schedule;
    await repo.update({ ...contract, valorTotal, fimVigencia, version: contract.version + 1 });
  }
  const status = approved ? 'APROVADO' : 'RECUSADO';
  await repo.updateAmendmentStatus(aditivoId, status);
  await repo.decideSchedule(schedule.id, status, approved ? now : null);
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
  const apply = tipoDocumento === 'CONTRATO' ? applyToContract : applyToAmendment;
  await apply(repo, documentoId, approved, now);
}
