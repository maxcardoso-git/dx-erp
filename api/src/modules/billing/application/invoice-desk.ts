import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import {
  assertApportionment,
  assertConfirmable,
  assertIssuedBetween,
  assertReceivedBy,
  checkAgainstForecast,
  type Apportionment,
  type Conference,
  type DivergenceReason,
  type InvoiceData,
} from '../domain/invoice.js';
import type {
  BilledContract,
  BillingRepository,
  BillingStore,
  Invoice,
  InvoiceDirection,
  InvoiceQuery,
  InvoiceReader,
  Title,
} from './ports/billing.js';
import { contentHash } from './titles.js';

export interface NewInvoice {
  arquivoId: string;
  direcao: InvoiceDirection;
  contratoId: string | null;
}

export interface Confirmation {
  version: number;
  planoContaId: string;
  motivo: DivergenceReason | null;
  /** Na nota emitida, sem ele, vale o prazo do contrato. */
  vencimento: string | null;
  /** Só na nota recebida: contrato e item juntos, ou nenhum dos dois na despesa geral. */
  contratoId: string | null;
  itemCustoId: string | null;
  /** Sem ele, tudo vai para o centro de custo do contrato. */
  rateios: Apportionment[] | null;
}

/** O que muda entre a nota emitida e a recebida. */
type Linked = Pick<Invoice, 'parceiroId' | 'contratoId' | 'status' | 'esperado' | 'diferenca'>;
type Posting = Pick<Title, 'natureza' | 'contratoId' | 'itemCustoId' | 'status' | 'rateios'> & {
  vencimento: string;
};

const invalid = (code: string, message: string): AppError => new AppError('invalid', code, message);

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function activeContract(repo: BillingRepository, id: string): Promise<BilledContract> {
  const contract = await repo.lockContract(id);
  if (!contract) throw notFound();
  if (!contract.ativo) throw new AppError('conflict', 'CONTRATO_INATIVO', 'O contrato não está ativo');
  return contract;
}

/** Chame com o contrato travado: outra nota confirmada no meio mudaria o esperado. */
async function confer(
  repo: BillingRepository,
  contratoId: string,
  { competencia, valorBruto }: Pick<InvoiceData, 'competencia' | 'valorBruto'>,
): Promise<Conference> {
  const previsto = await repo.expectedRevenue(contratoId, competencia);
  return checkAgainstForecast(valorBruto, previsto, await repo.confirmedAmounts(contratoId, competencia));
}

async function linkIssued(repo: BillingRepository, data: InvoiceData, contratoId: string | null): Promise<Linked> {
  if (!contratoId) throw invalid('CONTRATO_OBRIGATORIO', 'Informe o contrato da nota emitida');
  const contract = await activeContract(repo, contratoId);
  assertIssuedBetween(data, { empresa: await repo.companyDocument(), cliente: contract.clienteDocumento });
  return { parceiroId: contract.clienteId, contratoId, ...(await confer(repo, contratoId, data)) };
}

async function linkReceived(repo: BillingRepository, data: InvoiceData, contratoId: string | null): Promise<Linked> {
  if (contratoId) throw invalid('CONTRATO_NA_CONFIRMACAO', 'O contrato da nota recebida é informado ao confirmar');
  assertReceivedBy(data, await repo.companyDocument());
  const parceiroId = await repo.findSupplier(data.emitente);
  if (!parceiroId) {
    throw invalid('FORNECEDOR_NAO_CADASTRADO', 'Quem emitiu a nota não é um fornecedor ou prestador ativo');
  }
  return { parceiroId, contratoId: null, status: 'SEM_PREVISTO', esperado: null, diferenca: null };
}

async function checkedApportionment(repo: BillingRepository, rateios: Apportionment[]): Promise<Apportionment[]> {
  assertApportionment(rateios);
  if (!(await repo.areActiveCostCenters(rateios.map(({ centroCustoId }) => centroCustoId)))) {
    throw invalid('CENTRO_CUSTO_INVALIDO', 'Um dos centros de custo do rateio não existe ou está inativo');
  }
  return rateios;
}

const wholeTo = (centroCustoId: string): Apportionment[] => [{ centroCustoId, percentual: '1' }];

async function postReceivable(
  repo: BillingRepository,
  invoice: Invoice,
  { motivo, vencimento, contratoId: given, itemCustoId, rateios }: Confirmation,
): Promise<Posting> {
  const { contratoId } = invoice;
  if (!contratoId) throw new Error('Nota emitida sem contrato');
  if (given || itemCustoId) {
    throw invalid('NOTA_JA_TEM_CONTRATO', 'A nota emitida já tem contrato e não usa item de custo');
  }
  const contract = await activeContract(repo, contratoId);
  // A previsão ou outra nota pode ter mudado desde o envio: vale a conferência de agora.
  assertConfirmable(await confer(repo, contratoId, invoice), motivo);
  return {
    natureza: 'RECEBER',
    contratoId,
    itemCustoId: null,
    status: 'ABERTO',
    vencimento: vencimento ?? addDays(invoice.emissao, contract.condicaoPgtoDias),
    rateios: rateios ? await checkedApportionment(repo, rateios) : wholeTo(contract.centroCustoId),
  };
}

async function expenseApportionment(
  repo: BillingRepository,
  { contratoId, itemCustoId, rateios }: Confirmation,
): Promise<Apportionment[]> {
  if (!contratoId) {
    if (!rateios) throw invalid('RATEIO_OBRIGATORIO', 'Informe os centros de custo da despesa geral');
    return checkedApportionment(repo, rateios);
  }
  const contract = await activeContract(repo, contratoId);
  if (!itemCustoId || !(await repo.isCostItemOf(contratoId, itemCustoId))) {
    throw invalid('ITEM_DE_OUTRO_CONTRATO', 'O item de custo não é deste contrato');
  }
  return rateios ? checkedApportionment(repo, rateios) : wholeTo(contract.centroCustoId);
}

async function postPayable(repo: BillingRepository, confirmation: Confirmation): Promise<Posting> {
  const { contratoId, itemCustoId, vencimento, motivo } = confirmation;
  if (motivo) throw invalid('MOTIVO_SEM_DIVERGENCIA', 'A nota recebida ainda não é comparada com um previsto');
  if (!vencimento) throw invalid('VENCIMENTO_OBRIGATORIO', 'Informe o vencimento do título a pagar');
  if ((contratoId === null) !== (itemCustoId === null)) {
    throw invalid('ITEM_DE_CUSTO_OBRIGATORIO', 'Informe o contrato e o item de custo, ou nenhum dos dois');
  }
  const rateios = await expenseApportionment(repo, confirmation);
  return { natureza: 'PAGAR', contratoId, itemCustoId, status: 'EM_APROVACAO', vencimento, rateios };
}

function toTitle({ vencimento, ...posting }: Posting, invoice: Invoice, planoContaId: string, criadoPor: string): Title {
  const { id: notaId, parceiroId, competencia, emissao, valorBruto, retencoes, valorLiquido } = invoice;
  if (vencimento < emissao) {
    throw invalid('VENCIMENTO_INVALIDO', 'O vencimento não pode ser antes da emissão da nota');
  }
  return {
    ...posting,
    id: newId(),
    notaId,
    parceiroId,
    planoContaId,
    competencia,
    valorBruto,
    retencoes,
    valorLiquido,
    criadoPor,
    version: 1,
    parcelas: [{ numero: 1, vencimento, valor: valorLiquido }],
  };
}

/** Entrada, conferência e confirmação de notas. Só a nota confirmada vira título. */
export class InvoiceDesk {
  readonly #store: BillingStore;
  readonly #read: InvoiceReader;

  constructor(store: BillingStore, read: InvoiceReader) {
    this.#store = store;
    this.#read = read;
  }

  async list(principal: Principal, query: InvoiceQuery): Promise<Invoice[]> {
    authorizeCompanyWide(principal, 'billing:nota:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.listInvoices(query));
  }

  async get(principal: Principal, id: string): Promise<Invoice> {
    authorizeCompanyWide(principal, 'billing:nota:read');
    return this.#store.run({ empresaId: principal.empresaId }, async (repo) => {
      const invoice = await repo.findInvoice(id);
      if (!invoice) throw notFound();
      return invoice;
    });
  }

  async submit(principal: Principal, input: NewInvoice, origin: RequestOrigin): Promise<Invoice> {
    authorizeCompanyWide(principal, 'billing:nota:upload');
    const { arquivoId, direcao, contratoId } = input;
    // Fora da transação: a leitura do XML pode demorar.
    const { tomador, ...data } = await this.#read(principal, arquivoId);
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      const link = direcao === 'EMITIDA' ? linkIssued : linkReceived;
      const invoice: Invoice = {
        ...data,
        ...(await link(repo, { ...data, tomador }, contratoId)),
        id: newId(),
        direcao,
        arquivoId,
        motivo: null,
        enviadoPor: usuarioId,
        confirmadoPor: null,
        version: 1,
      };
      if (!(await repo.createInvoice(invoice))) {
        throw new AppError('conflict', 'NOTA_REPETIDA', 'Esta nota já foi enviada');
      }
      const { numero, status, valorBruto, diferenca } = invoice;
      await repo.audit({
        action: 'NOTA_ENVIADA',
        entity: 'nota_fiscal',
        entityId: invoice.id,
        after: { direcao, numero, status, valorBruto, diferenca },
      });
      return invoice;
    });
  }

  /** Gera o título na mesma transação. Repetir com a mesma chave devolve o mesmo título. */
  async confirm(
    principal: Principal,
    id: string,
    { key, ...confirmation }: Confirmation & { key: string },
    origin: RequestOrigin,
  ): Promise<Title> {
    authorizeCompanyWide(principal, 'billing:nota:confirm');
    const { empresaId, usuarioId } = principal;
    const request = { key, route: `POST /app/v1/notas/${id}/confirmar`, body: confirmation };
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, (repo) =>
      repo.once(request, () => this.#post(repo, usuarioId, id, confirmation)),
    );
  }

  /** Tira a nota enviada por engano. Depois de confirmada, ela fica: o título vem dela. */
  async discard(principal: Principal, id: string, version: number, origin: RequestOrigin): Promise<void> {
    authorizeCompanyWide(principal, 'billing:nota:upload');
    const { empresaId, usuarioId } = principal;
    await this.#store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      const { numero, direcao, valorBruto } = await this.#open(repo, id, version);
      await repo.deleteInvoice(id);
      await repo.audit({
        action: 'NOTA_DESCARTADA',
        entity: 'nota_fiscal',
        entityId: id,
        before: { numero, direcao, valorBruto },
      });
    });
  }

  async #post(repo: BillingRepository, usuarioId: string, id: string, confirmation: Confirmation): Promise<Title> {
    const { version, planoContaId, motivo } = confirmation;
    const invoice = await this.#open(repo, id, version);
    const posting =
      invoice.direcao === 'EMITIDA'
        ? await postReceivable(repo, invoice, confirmation)
        : await postPayable(repo, confirmation);
    if (!(await repo.isUsableAccount(planoContaId, posting))) {
      throw invalid('CONTA_INVALIDA', 'A conta não existe, está inativa ou não serve para este tipo de título');
    }
    const title = toTitle(posting, invoice, planoContaId, usuarioId);
    await repo.updateInvoice({ ...invoice, status: 'CONFIRMADA', motivo, confirmadoPor: usuarioId, version: version + 1 });
    await repo.createTitle(title);
    await repo.audit({
      action: 'NOTA_CONFIRMADA',
      entity: 'nota_fiscal',
      entityId: id,
      before: { status: invoice.status },
      after: { status: 'CONFIRMADA', motivo, tituloId: title.id, valorBruto: title.valorBruto },
    });
    if (title.natureza === 'PAGAR') {
      await repo.submitApproval({ titulo: title, autorId: invoice.enviadoPor, conteudoHash: contentHash(title) });
    } else if (title.contratoId) {
      await repo.publishRealized(title.contratoId);
    }
    return title;
  }

  /** A nota ainda não confirmada, travada, na versão que a pessoa viu. */
  async #open(repo: BillingRepository, id: string, version: number): Promise<Invoice> {
    const invoice = await repo.findInvoice(id, { lock: true });
    if (!invoice) throw notFound();
    if (invoice.status === 'CONFIRMADA') {
      throw new AppError('conflict', 'NOTA_JA_CONFIRMADA', 'Esta nota já foi confirmada');
    }
    if (invoice.version !== version) {
      throw new AppError('conflict', 'CONFLITO_VERSAO', 'Outra pessoa mudou esta nota. Abra de novo e refaça a mudança');
    }
    return invoice;
  }
}
