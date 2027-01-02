import { createHash } from 'node:crypto';
import { refreshMargin } from './margin-projection.js';
import type { ContractRepository, Forecast } from './ports/contracts.js';

/** Resumo de tudo o que o aprovador está aprovando. Calcule sempre sobre o que veio do banco. */
export async function forecastHash(repo: ContractRepository, forecast: Forecast): Promise<string> {
  const { contratoId, cronogramaId, planoId } = forecast;
  const schedule = (await repo.listSchedules(contratoId)).find(({ id }) => id === cronogramaId);
  const plan = (await repo.listCostPlans(contratoId)).find(({ id }) => id === planoId);
  const content = [
    [contratoId, forecast.competenciaReferencia],
    [forecast.margemAnterior, forecast.margemNova, forecast.variacaoPontos],
    // Campo a campo: o banco não guarda a ordem das chaves.
    forecast.ajustes.map(({ itemId, competencia, valor, motivo }) => [itemId, competencia, valor, motivo]),
    forecast.realizado.map((month) => [month.competencia, month.receitaBruta, month.impostos, month.custos]),
    schedule?.linhas.map(({ competencia, valor, condicao }) => [competencia, valor, condicao]),
    plan?.itens.map(({ id, meses }) => [id, meses.map(({ competencia, valor }) => [competencia, valor])]),
  ];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

/** Aprova ou, sem data, recusa a revisão com a receita e os custos que ela trouxe. */
export async function decideForecast(
  repo: ContractRepository,
  { id, cronogramaId, planoId }: Forecast,
  aprovadoEm: Date | null,
): Promise<void> {
  const status = aprovadoEm ? 'APROVADO' : 'RECUSADO';
  await repo.decideForecast(id, status, aprovadoEm);
  await repo.decideSchedule(cronogramaId, status, aprovadoEm);
  if (planoId) await repo.decideCostPlan(planoId, status, aprovadoEm);
}

/** Um mês ajustado pode ter fechado enquanto a revisão esperava: aí ela não pode mais valer. */
async function adjustsClosedMonth(repo: ContractRepository, { ajustes }: Forecast): Promise<boolean> {
  const months = ajustes.map(({ competencia }) => competencia);
  const closed = await repo.listClosedMonths(months);
  return months.some((month) => closed.includes(month));
}

export async function applyToForecast(
  repo: ContractRepository,
  previsaoId: string,
  approved: boolean,
  now: Date,
): Promise<void> {
  const found = await repo.findForecast(previsaoId);
  if (!found) return;
  // Trava primeiro o contrato, como fazem as rotas, e só então relê a revisão.
  const contract = await repo.find(found.contratoId, null, { lock: true });
  const forecast = await repo.findForecast(previsaoId);
  if (!contract || forecast?.status !== 'EM_APROVACAO') return;
  if (approved) {
    const document = { tipoDocumento: 'PREVISAO', documentoId: previsaoId } as const;
    if (!(await repo.isApproved(document, await forecastHash(repo, forecast)))) return;
  }
  const outdated = approved && (await adjustsClosedMonth(repo, forecast));
  const accepted = approved && !outdated;
  await decideForecast(repo, forecast, accepted ? now : null);
  if (accepted) {
    await repo.update({ ...contract, version: contract.version + 1 });
    await refreshMargin(repo, contract);
  }
  await repo.audit({
    action: accepted ? 'PREVISAO_APROVADA' : 'PREVISAO_RECUSADA',
    entity: 'previsao',
    entityId: previsaoId,
    before: { margem: forecast.margemAnterior },
    after: {
      status: accepted ? 'APROVADO' : 'RECUSADO',
      margem: accepted ? forecast.margemNova : forecast.margemAnterior,
      ...(outdated && { motivo: 'Um dos meses ajustados fechou antes da aprovação' }),
    },
  });
}
