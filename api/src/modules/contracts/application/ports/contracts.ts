import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';
import type {
  ApprovableStatus,
  CONTRACT_TYPES,
  ContractDates,
  ContractStatus,
} from '../../domain/contract.js';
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
  tipoDocumento: 'CONTRATO' | 'ADITIVO';
  documentoId: string;
}

export interface ApprovalSubmission extends ApprovalDocument {
  contratoId: string;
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
}
