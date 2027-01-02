import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';
import type {
  ApprovableStatus,
  CONTRACT_TYPES,
  ContractDates,
  ContractStatus,
} from '../../domain/contract.js';
import type { CostItem } from '../../domain/cost-plan.js';
import type { Adjustment } from '../../domain/forecast.js';
import type { MarginMonth, MarginScenario, RevenueTax } from '../../domain/margin.js';
import type { Condition, RevenueLine } from '../../domain/revenue-schedule.js';

export interface ContractData extends ContractDates {
  clienteId: string;
  nome: string;
  tipo: (typeof CONTRACT_TYPES)[number];
  centroCustoId: string;
  gestorId: string;
  valorTotal: string;
  condicaoPgtoDias: number;
  formaPagamento: 'BOLETO' | 'PIX' | 'TRANSFERENCIA' | 'CARTAO';
  /** Fração da receita líquida. Sem ela, o alerta é só da margem negativa. */
  margemMinima: string | null;
}

export interface Contract extends ContractData {
  id: string;
  numero: string;
  status: ContractStatus;
  criadoPor: string;
  /** Quem mudou o rascunho. Não pode aprovar, assim como quem criou e quem enviou. */
  alteradoPor: string[];
  version: number;
}

/** Uma versão da receita prevista, com as condições de que ela saiu. */
export interface Schedule {
  id: string;
  contratoId: string;
  aditivoId: string | null;
  versao: number;
  tipo: 'BASELINE' | 'FORECAST';
  competenciaReferencia: string;
  valorTotal: string;
  fimVigencia: string;
  status: ApprovableStatus;
  aprovadoEm: Date | null;
  condicoes: Condition[];
  linhas: RevenueLine[];
}

/** Uma versão dos custos previstos. Segue as mesmas regras da receita. */
export interface CostPlan {
  id: string;
  contratoId: string;
  aditivoId: string | null;
  versao: number;
  tipo: 'BASELINE' | 'FORECAST';
  competenciaReferencia: string;
  status: ApprovableStatus;
  aprovadoEm: Date | null;
  itens: CostItem[];
}

/** Uma linha da margem guardada. */
export interface MarginRow extends MarginMonth {
  cenario: MarginScenario;
}

/** Valor bruto de um título do contrato. */
export interface RealizedAmount {
  competencia: string;
  tipo: 'RECEITA' | 'CUSTO';
  valor: string;
}

/** Uma revisão da previsão: a receita e os custos que ela propõe e o que isso muda na margem. */
export interface Forecast {
  id: string;
  contratoId: string;
  cronogramaId: string;
  /** Contrato aprovado antes de haver planos não tem custos a prever. */
  planoId: string | null;
  competenciaReferencia: string;
  ajustes: Adjustment[];
  /** O realizado dos meses que já estavam fechados. Congelado com a revisão. */
  realizado: MarginMonth[];
  /** Margem final, em fração da receita líquida. */
  margemAnterior: string | null;
  margemNova: string | null;
  variacaoPontos: string;
  status: ApprovableStatus;
  criadoPor: string;
  criadoEm: Date;
  aprovadoEm: Date | null;
}

export interface Amendment {
  id: string;
  contratoId: string;
  numero: number;
  descricao: string;
  vigenteDesde: string;
  status: ApprovableStatus;
  criadoPor: string;
}

/** Os contratos que a pessoa alcança. `null` é a empresa toda. */
export type Reach = { gestorId: string; contratoIds: string[]; centroCustoIds: string[] } | null;

export interface ContractQuery {
  limit: number;
  cursor?: string | undefined;
  status?: ContractStatus | undefined;
  cliente_id?: string | undefined;
}

export interface ApprovalDocument {
  tipoDocumento: 'CONTRATO' | 'ADITIVO' | 'PREVISAO';
  documentoId: string;
}

export interface ApprovalSubmission extends ApprovalDocument {
  contratoId: string;
  /** Define a alçada. Na previsão são pontos de margem, e não dinheiro. */
  valor: string;
  conteudoHash: string;
  autorId: string;
  coautorIds?: string[];
}

/** Tudo dentro de uma transação, só com os dados da empresa do contexto. */
export interface ContractRepository {
  list(reach: Reach, query: ContractQuery): Promise<Contract[]>;
  /** Fora do alcance é o mesmo que não existir. Com `lock`, trava até o fim da transação. */
  find(id: string, reach: Reach, options?: { lock: boolean }): Promise<Contract | null>;
  create(contract: Contract): Promise<void>;
  update(contract: Contract): Promise<void>;
  /** O próximo número da série, sem repetir. */
  nextNumber(serie: string): Promise<number>;

  /** Da versão mais antiga à mais nova. */
  listSchedules(contratoId: string): Promise<Schedule[]>;
  createSchedule(schedule: Schedule): Promise<void>;
  /** Troca a versão ainda não aprovada, com as condições e as linhas. */
  replaceSchedule(schedule: Schedule): Promise<void>;
  decideSchedule(id: string, status: ApprovableStatus, aprovadoEm: Date | null): Promise<void>;

  /** Da versão mais antiga à mais nova. */
  listCostPlans(contratoId: string): Promise<CostPlan[]>;
  /** Grava o plano e os itens que ainda não existem no contrato. */
  createCostPlan(plan: CostPlan): Promise<void>;
  /** Apaga o plano ainda não aprovado, com os itens dele. */
  deleteCostPlan(plan: CostPlan): Promise<void>;
  decideCostPlan(id: string, status: ApprovableStatus, aprovadoEm: Date | null): Promise<void>;

  listIds(): Promise<string[]>;
  /** As alíquotas que incidem sobre a nota, de todas as vigências. */
  listRevenueTaxes(): Promise<RevenueTax[]>;
  listMargin(contratoId: string): Promise<MarginRow[]>;
  /** Troca a margem prevista. O realizado vem dos títulos e fica como está. */
  replaceMargin(contratoId: string, rows: MarginRow[]): Promise<void>;
  /** O que já virou título no contrato, por mês. A despesa conta depois de aprovada. */
  listRealized(contratoId: string): Promise<RealizedAmount[]>;
  /** Troca a margem realizada, e só ela. */
  replaceRealized(contratoId: string, months: MarginMonth[]): Promise<void>;

  /** Os meses fechados da empresa. Os de `lock` não fecham nem reabrem até o fim da transação. */
  listClosedMonths(lock?: string[]): Promise<string[]>;
  /** Da revisão mais antiga à mais nova. */
  listForecasts(contratoId: string): Promise<Forecast[]>;
  findForecast(id: string): Promise<Forecast | null>;
  createForecast(forecast: Forecast): Promise<void>;
  decideForecast(id: string, status: ApprovableStatus, aprovadoEm: Date | null): Promise<void>;

  listAmendments(contratoId: string): Promise<Amendment[]>;
  findAmendment(id: string): Promise<Amendment | null>;
  createAmendment(amendment: Amendment): Promise<void>;
  updateAmendmentStatus(id: string, status: ApprovableStatus): Promise<void>;

  isActiveCustomer(id: string): Promise<boolean>;
  isActiveCostCenter(id: string): Promise<boolean>;
  isActivePerson(id: string): Promise<boolean>;

  submitApproval(submission: ApprovalSubmission): Promise<void>;
  annulApproval(document: ApprovalDocument): Promise<void>;
  isApproved(document: ApprovalDocument, conteudoHash: string): Promise<boolean>;
  audit(entry: AuditEntry): Promise<void>;
}

export interface ContractStore {
  run<T>(context: TenantContext, work: (repo: ContractRepository) => Promise<T>): Promise<T>;
}

/** O que `contracts` pergunta aos outros módulos, na mesma transação. */
export interface ContractReferences<Tx> {
  isActiveCustomer(tx: Tx, id: string): Promise<boolean>;
  isActiveCostCenter(tx: Tx, id: string): Promise<boolean>;
  isActivePerson(tx: Tx, id: string): Promise<boolean>;
  listRevenueTaxes(tx: Tx): Promise<RevenueTax[]>;
  listRealized(tx: Tx, contratoId: string): Promise<RealizedAmount[]>;
  listClosedMonths(tx: Tx, empresaId: string, lock?: string[]): Promise<string[]>;
}
