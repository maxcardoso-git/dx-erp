import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import { assertCanAmend, assertDates, assertDraft, nextStatus, type Transition } from '../domain/contract.js';
import { assertCosts, assertKeepsPastCosts, assertSameItems } from '../domain/cost-plan.js';
import {
  assertAddsUp,
  assertKeepsPast,
  competenceOf,
  generateSchedule,
  type Condition,
} from '../domain/revenue-schedule.js';
import { contentHash, decideAmendment } from './approval-outcome.js';
import { decideForecast } from './forecast-outcome.js';
import {
  agreedSchedule,
  changeContract,
  currentPlan,
  currentSchedule,
  originalPlan,
  reachOf,
  readContract,
  type ChangeTarget,
} from './contract-access.js';
import { toCostItems, type NewCostItem } from './cost-registry.js';
import { refreshMargin } from './margin-projection.js';
import type {
  Amendment,
  Contract,
  ContractData,
  ContractQuery,
  ContractRepository,
  ContractStore,
  CostPlan,
  Forecast,
  Schedule,
} from './ports/contracts.js';

export interface NewContract {
  data: ContractData;
  condicoes: Condition[];
}

export interface ContractChange {
  /** Só os campos que mudam. */
  data: Partial<ContractData>;
  condicoes?: Condition[] | undefined;
  version: number;
}

export interface NewAmendment {
  descricao: string;
  vigenteDesde: string;
  valorTotal: string;
  fimVigencia: string;
  condicoes: Condition[];
  /** Todos os custos do contrato com o aditivo. Sem eles, os custos seguem como estão. */
  custos?: NewCostItem[] | undefined;
  version: number;
}

export interface StatusChange {
  motivo: string | null;
  version: number;
}

export interface ContractDetail {
  contract: Contract;
  /** As condições que valem hoje, ou as do rascunho. */
  condicoes: Condition[];
}

async function assertReferences(repo: ContractRepository, data: Partial<ContractData>): Promise<void> {
  if (data.clienteId && !(await repo.isActiveCustomer(data.clienteId))) {
    throw new AppError('invalid', 'CLIENTE_INVALIDO', 'Escolha um cliente ativo');
  }
  if (data.centroCustoId && !(await repo.isActiveCostCenter(data.centroCustoId))) {
    throw new AppError('invalid', 'CENTRO_CUSTO_INVALIDO', 'Escolha um centro de custo ativo');
  }
  if (data.gestorId && !(await repo.isActivePerson(data.gestorId))) {
    throw new AppError('invalid', 'GESTOR_INVALIDO', 'Escolha um gestor com acesso ativo');
  }
}

function draftOf(contract: Contract, condicoes: Condition[], id: string): Schedule {
  return {
    id,
    contratoId: contract.id,
    aditivoId: null,
    versao: 1,
    tipo: 'BASELINE',
    competenciaReferencia: competenceOf(contract.inicioFaturamento),
    valorTotal: contract.valorTotal,
    fimVigencia: contract.fimVigencia,
    status: 'RASCUNHO',
    aprovadoEm: null,
    condicoes,
    linhas: generateSchedule({ ...contract, condicoes }),
  };
}

async function pendingForecast(repo: ContractRepository, contratoId: string): Promise<Forecast | undefined> {
  return (await repo.listForecasts(contratoId)).find(({ status }) => status === 'EM_APROVACAO');
}

/** O contrato acabou: o aditivo ou a previsão que esperava aprovação deixa de valer. */
async function refusePending(repo: ContractRepository, contratoId: string): Promise<void> {
  const amendment = (await repo.listAmendments(contratoId)).find(({ status }) => status === 'EM_APROVACAO');
  if (amendment) {
    await repo.annulApproval({ tipoDocumento: 'ADITIVO', documentoId: amendment.id });
    await decideAmendment(repo, amendment, null);
  }
  const forecast = await pendingForecast(repo, contratoId);
  if (forecast) {
    await repo.annulApproval({ tipoDocumento: 'PREVISAO', documentoId: forecast.id });
    await decideForecast(repo, forecast, null);
  }
}

/** Os custos que passam a valer com o aditivo, já conferidos. `null` quando ele não os muda. */
async function amendedPlan(
  repo: ContractRepository,
  contract: Contract,
  amendment: Amendment,
  { custos, fimVigencia }: NewAmendment,
): Promise<CostPlan | null> {
  const plans = await repo.listCostPlans(contract.id);
  const current = currentPlan(plans);
  const dates = { inicioVigencia: contract.inicioVigencia, fimVigencia };
  if (!custos) {
    assertCosts(current?.itens ?? [], dates);
    return null;
  }
  const own = plans.flatMap(({ itens }) => itens);
  const itens = toCostItems(custos, own);
  assertCosts(itens, dates);
  assertSameItems(own, itens);
  if (current) assertKeepsPastCosts(current.itens, itens, amendment.vigenteDesde);
  return {
    id: newId(),
    contratoId: contract.id,
    aditivoId: amendment.id,
    versao: Math.max(0, ...plans.map(({ versao }) => versao)) + 1,
    tipo: 'BASELINE',
    competenciaReferencia: competenceOf(amendment.vigenteDesde),
    status: 'EM_APROVACAO',
    aprovadoEm: null,
    itens,
  };
}

async function moveTo(
  repo: ContractRepository,
  before: Contract,
  status: Contract['status'],
  motivo: string | null,
): Promise<ContractDetail> {
  const contract = { ...before, status, version: before.version + 1 };
  await repo.update(contract);
  await repo.audit({
    action: 'CONTRATO_MUDOU_ESTADO',
    entity: 'contrato',
    entityId: before.id,
    before: { status: before.status },
    after: { status, ...(motivo && { motivo }) },
  });
  return { contract, condicoes: currentSchedule(await repo.listSchedules(before.id)).condicoes };
}

export class ContractRegistry {
  readonly #store: ContractStore;
  readonly #now: () => Date;

  constructor(store: ContractStore, now: () => Date) {
    this.#store = store;
    this.#now = now;
  }

  async list(principal: Principal, query: ContractQuery): Promise<Contract[]> {
    const reach = reachOf(principal, 'contracts:contrato:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.list(reach, query));
  }

  async get(principal: Principal, id: string): Promise<ContractDetail> {
    return this.#read(principal, id, async (repo, contract) => ({
      contract,
      condicoes: currentSchedule(await repo.listSchedules(id)).condicoes,
    }));
  }

  async schedules(principal: Principal, id: string): Promise<Schedule[]> {
    return this.#read(principal, id, (repo) => repo.listSchedules(id));
  }

  async amendments(principal: Principal, id: string): Promise<Amendment[]> {
    return this.#read(principal, id, (repo) => repo.listAmendments(id));
  }

  async create(
    principal: Principal,
    { data, condicoes }: NewContract,
    origin: RequestOrigin,
  ): Promise<ContractDetail> {
    authorizeCompanyWide(principal, 'contracts:contrato:create');
    assertDates(data);
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      await assertReferences(repo, data);
      const serie = `CT-${this.#now().getUTCFullYear()}`;
      const contract: Contract = {
        ...data,
        id: newId(),
        numero: `${serie}-${String(await repo.nextNumber(serie)).padStart(4, '0')}`,
        status: 'RASCUNHO',
        criadoPor: usuarioId,
        alteradoPor: [],
        version: 1,
      };
      await repo.create(contract);
      await repo.createSchedule(draftOf(contract, condicoes, newId()));
      await refreshMargin(repo, contract);
      await repo.audit({
        action: 'CONTRATO_CRIADO',
        entity: 'contrato',
        entityId: contract.id,
        after: { ...contract, condicoes },
      });
      return { contract, condicoes };
    });
  }

  async update(
    principal: Principal,
    id: string,
    { data, condicoes, version }: ContractChange,
    origin: RequestOrigin,
  ): Promise<ContractDetail> {
    const target = { principal, permission: 'contracts:contrato:update', id, version, origin } as const;
    return this.#change(target, async (repo, before) => {
      assertDraft(before.status);
      const alteradoPor = [...new Set([...before.alteradoPor, principal.usuarioId])];
      const contract: Contract = { ...before, ...data, alteradoPor, version: version + 1 };
      assertDates(contract);
      await assertReferences(repo, data);
      const draft = currentSchedule(await repo.listSchedules(id));
      const terms = condicoes ?? draft.condicoes;
      await repo.update(contract);
      await repo.replaceSchedule(draftOf(contract, terms, draft.id));
      await refreshMargin(repo, contract);
      await repo.audit({
        action: 'CONTRATO_ALTERADO',
        entity: 'contrato',
        entityId: id,
        before: { ...before, condicoes: draft.condicoes },
        after: { ...contract, condicoes: terms },
      });
      return { contract, condicoes: terms };
    });
  }

  /** Exige o plano de custos: o aprovador decide vendo a margem. */
  async submit(
    principal: Principal,
    id: string,
    version: number,
    origin: RequestOrigin,
  ): Promise<ContractDetail> {
    const target = { principal, permission: 'contracts:contrato:update', id, version, origin } as const;
    return this.#change(target, async (repo, before) => {
      const status = nextStatus(before.status, 'submeter');
      await assertReferences(repo, before);
      const draft = currentSchedule(await repo.listSchedules(id));
      assertAddsUp(draft.linhas, before.valorTotal);
      const plan = originalPlan(await repo.listCostPlans(id));
      if (!plan) {
        throw new AppError(
          'invalid',
          'PLANO_CUSTO_AUSENTE',
          'Monte o plano de custos antes de enviar o contrato para aprovação',
        );
      }
      assertCosts(plan.itens, before);
      await repo.submitApproval({
        tipoDocumento: 'CONTRATO',
        documentoId: id,
        contratoId: id,
        valor: before.valorTotal,
        conteudoHash: contentHash({ contract: before, schedule: draft, plan }),
        autorId: before.criadoPor,
        coautorIds: before.alteradoPor,
      });
      return moveTo(repo, before, status, null);
    });
  }

  async changeStatus(
    principal: Principal,
    id: string,
    transition: Exclude<Transition, 'submeter'>,
    { motivo, version }: StatusChange,
    origin: RequestOrigin,
  ): Promise<ContractDetail> {
    const target = { principal, permission: 'contracts:contrato:admin', id, version, origin } as const;
    return this.#change(target, async (repo, before) => {
      const status = nextStatus(before.status, transition);
      if (transition === 'encerrar' || transition === 'cancelar') await refusePending(repo, id);
      return moveTo(repo, before, status, motivo);
    });
  }

  /** Cria o aditivo e já o envia para aprovação. Até lá, o contrato segue como está. */
  async amend(
    principal: Principal,
    id: string,
    change: NewAmendment,
    origin: RequestOrigin,
  ): Promise<Amendment> {
    const { version, descricao, vigenteDesde, valorTotal, fimVigencia, condicoes } = change;
    const target = { principal, permission: 'contracts:aditivo:create', id, version, origin } as const;
    return this.#change(target, async (repo, contract) => {
      assertCanAmend(contract.status);
      assertDates({ ...contract, fimVigencia });
      if (vigenteDesde < contract.inicioVigencia || vigenteDesde > fimVigencia) {
        throw new AppError('invalid', 'VIGENCIA_INVALIDA', 'O aditivo precisa começar dentro da vigência do contrato');
      }
      const previous = await repo.listAmendments(id);
      if (previous.some(({ status }) => status === 'EM_APROVACAO')) {
        throw new AppError('conflict', 'ADITIVO_PENDENTE', 'Este contrato já tem um aditivo em aprovação');
      }
      if (await pendingForecast(repo, id)) {
        throw new AppError('conflict', 'PREVISAO_PENDENTE', 'Este contrato já tem uma previsão em aprovação');
      }
      const linhas = generateSchedule({ ...contract, valorTotal, fimVigencia, condicoes });
      assertAddsUp(linhas, valorTotal);
      const schedules = await repo.listSchedules(id);
      assertKeepsPast(agreedSchedule(schedules).linhas, linhas, vigenteDesde);

      const amendment: Amendment = {
        id: newId(),
        contratoId: id,
        numero: previous.length + 1,
        descricao,
        vigenteDesde,
        status: 'EM_APROVACAO',
        criadoPor: principal.usuarioId,
      };
      const plan = await amendedPlan(repo, contract, amendment, change);
      await repo.createAmendment(amendment);
      if (plan) await repo.createCostPlan(plan);
      await repo.createSchedule({
        id: newId(),
        contratoId: id,
        aditivoId: amendment.id,
        versao: Math.max(...schedules.map(({ versao }) => versao)) + 1,
        tipo: 'BASELINE',
        competenciaReferencia: competenceOf(vigenteDesde),
        valorTotal,
        fimVigencia,
        status: 'EM_APROVACAO',
        aprovadoEm: null,
        condicoes,
        linhas,
      });
      await this.#sendAmendment(repo, contract, amendment);
      return amendment;
    });
  }

  async #sendAmendment(repo: ContractRepository, contract: Contract, amendment: Amendment): Promise<void> {
    // Relido do banco, como quem trata a aprovação vai ler: o resumo precisa ser o mesmo.
    const saved = (await repo.listSchedules(contract.id)).find(({ aditivoId }) => aditivoId === amendment.id);
    if (!saved) throw notFound();
    const plan = (await repo.listCostPlans(contract.id)).find(({ aditivoId }) => aditivoId === amendment.id);
    await repo.submitApproval({
      tipoDocumento: 'ADITIVO',
      documentoId: amendment.id,
      contratoId: contract.id,
      // O novo total, e não a diferença: vários aditivos pequenos não fogem da alçada.
      valor: saved.valorTotal,
      conteudoHash: contentHash({ contract, schedule: saved, plan, amendment }),
      autorId: amendment.criadoPor,
    });
    await repo.audit({
      action: 'ADITIVO_CRIADO',
      entity: 'aditivo',
      entityId: amendment.id,
      after: {
        ...amendment,
        valorTotal: saved.valorTotal,
        fimVigencia: saved.fimVigencia,
        condicoes: saved.condicoes,
        ...(plan && { custos: plan.itens }),
      },
    });
  }

  async #read<T>(
    principal: Principal,
    id: string,
    work: (repo: ContractRepository, contract: Contract) => Promise<T>,
  ): Promise<T> {
    return readContract(this.#store, { principal, permission: 'contracts:contrato:read', id }, work);
  }

  async #change<T>(
    target: ChangeTarget,
    work: (repo: ContractRepository, before: Contract) => Promise<T>,
  ): Promise<T> {
    return changeContract(this.#store, target, work);
  }
}
