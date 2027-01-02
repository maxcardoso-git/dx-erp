import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { ApiClient, newCnpj, type Company, type Person } from './api-client.js';

type Method = Parameters<ApiClient['call']>[0];

interface Saved {
  id: string;
  version: number;
  status: string;
}
interface Invoice extends Saved {
  esperado: string | null;
  diferenca: string | null;
}
interface Title extends Saved {
  natureza: string;
  valor_bruto: string;
  parcelas: Array<{ numero: number; vencimento: string; valor: string }>;
  rateios: Array<{ centro_custo_id: string; percentual: string }>;
}
interface RealizedMonth {
  competencia: string;
  mes: { receita_bruta: string; impostos: string; custos: string };
}

let api: ApiClient;
let admin: pg.Client;
let company: Company;
let other: Company;
let finance: Person;
let approver: Person;
let companyCnpj: string;
let clienteId: string;
let clienteCnpj: string;
let supplierCnpj: string;
let centroCustoId: string;
let revenueAccount: string;
let costAccount: string;
let expenseAccount: string;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  api.scan = async () => 'LIMPO';
  company = await api.createCompany({ alcadaProvisoria: true });
  other = await api.createCompany();
  finance = await api.createPerson(company, 'FINANCEIRO');
  approver = await api.createPerson(company, 'FINANCEIRO');
  const { rows } = await admin.query('SELECT cnpj FROM empresa WHERE id = $1', [company.empresaId]);
  companyCnpj = rows[0].cnpj;
  clienteCnpj = newCnpj();
  supplierCnpj = newCnpj();
  clienteId = await register('/clientes', {
    cnpj: clienteCnpj,
    razao_social: 'Cliente Fictício Ltda',
    email_cobranca: 'cobranca@cliente.test',
    condicao_pgto_dias: 30,
    forma_pagamento: 'BOLETO',
  });
  await register('/fornecedores', {
    cnpj: supplierCnpj,
    razao_social: 'Fornecedor Fictício Ltda',
    papel: 'FORNECEDOR',
  });
  centroCustoId = await register('/centros-custo', { codigo: 'PRJ', nome: 'Projetos' });
  revenueAccount = await account('1.01', 'RECEITA_BRUTA');
  costAccount = await account('2.01', 'CUSTO_DIRETO');
  expenseAccount = await account('3.01', 'DESPESA_GA');
  await register('/parametros-fiscais', { tributo: 'ISS', aliquota: '0.05', vigencia_inicio: '2026-01-01' });
  await api.runJobs();
}, 60_000);

// O mês fechado vale para a empresa toda: sem isto, um teste mudaria o outro.
afterEach(async () => {
  await admin.query('DELETE FROM periodo_contabil WHERE empresa_id = $1', [company.empresaId]);
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

async function register(path: string, body: object): Promise<string> {
  const response = await api.call('POST', `/admin/v1${path}`, { token: company.admin.session.accessToken, body });
  if (response.statusCode !== 201) throw new Error(response.body);
  return response.json().id;
}

const account = (codigo: string, linha_dre: string): Promise<string> =>
  register('/plano-contas', { codigo, nome: 'Conta de teste', tipo: 'ANALITICA', linha_dre });

function request(
  who: Person,
  method: Method,
  path: string,
  body?: object,
  key?: string,
): Promise<LightMyRequestResponse> {
  return api.call(method, `/app/v1${path}`, {
    token: who.session.accessToken,
    ...(body && { body }),
    ...(key && { headers: { 'idempotency-key': key } }),
  });
}

async function ok<T = Saved>(pending: Promise<LightMyRequestResponse>): Promise<T> {
  const response = await pending;
  if (response.statusCode >= 300) throw new Error(response.body);
  return response.json();
}

function expectRefusal(response: LightMyRequestResponse, status: number, code: string): void {
  expect({ status: response.statusCode, code: response.json().code }).toEqual({ status, code });
}

async function decide(documentoId: string, who: Person, decisao = 'APROVAR'): Promise<LightMyRequestResponse> {
  const { rows } = await admin.query(
    "SELECT id, version FROM solicitacao_aprovacao WHERE documento_id = $1 AND status = 'PENDENTE'",
    [documentoId],
  );
  return request(who, 'POST', `/aprovacoes/${rows[0].id}/decidir`, {
    decisao,
    version: rows[0].version,
    ...(decisao !== 'APROVAR' && { motivo: 'Conferir de novo' }),
  });
}

/** A decisão abre o título numa volta da fila. O aviso que isso gera soma o realizado na volta seguinte. */
async function runDecision(): Promise<void> {
  await api.runJobs();
  await api.runJobs();
}

/** Ativo, com R$ 10.000,00 por mês de janeiro a março e um item de custo. */
async function activeContract(): Promise<{ id: string; itemId: string }> {
  const { id } = await ok(
    request(company.admin, 'POST', '/contratos', {
      cliente_id: clienteId,
      nome: 'Sustentação fictícia',
      tipo: 'PROJETO',
      centro_custo_id: centroCustoId,
      gestor_id: company.admin.usuarioId,
      assinatura: '2026-01-01',
      inicio_vigencia: '2026-01-01',
      inicio_faturamento: '2026-01-01',
      fim_vigencia: '2026-03-31',
      valor_total: '30000',
      condicao_pgto_dias: 30,
      forma_pagamento: 'BOLETO',
      condicoes: [{ tipo: 'MENSALIDADE', valor: '10000', competencia_inicio: '2026-01', competencia_fim: '2026-03' }],
    }),
  );
  await ok(
    request(company.admin, 'PUT', `/contratos/${id}/custos`, {
      version: 1,
      itens: [{ tipo: 'MAO_DE_OBRA', descricao: 'Equipe', meses: [{ competencia: '2026-01', valor: '6000' }] }],
    }),
  );
  // A aprovação tem os próprios testes: aqui o contrato já chega ativo.
  await admin.query("UPDATE cronograma_receita SET status = 'APROVADO' WHERE contrato_id = $1", [id]);
  await admin.query("UPDATE contrato SET status = 'ATIVO' WHERE id = $1", [id]);
  const { rows } = await admin.query('SELECT id FROM item_custo WHERE contrato_id = $1', [id]);
  return { id, itemId: rows[0].id };
}

let lastNumber = 0;
function newNumber(): string {
  lastNumber += 1;
  return String(lastNumber);
}

interface Note {
  numero?: string;
  valor?: string;
  emitente?: string;
  tomador?: string;
}
const xml = ({ numero = newNumber(), valor = '10000.00', emitente, tomador }: Note): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00"><infNFSe Id="NFS1">
  <nNFSe>${numero}</nNFSe>
  <emit><CNPJ>${emitente}</CNPJ></emit>
  <valores><vISSQN>0.00</vISSQN><vLiq>${valor}</vLiq></valores>
  <DPS><infDPS Id="DPS1">
    <dhEmi>2026-01-20T10:00:00-03:00</dhEmi><dCompet>2026-01-01</dCompet>
    <toma><CNPJ>${tomador}</CNPJ></toma>
    <valores><vServPrest><vServ>${valor}</vServ></vServPrest></valores>
  </infDPS></DPS>
</infNFSe></NFSe>`;

async function upload(content: string): Promise<string> {
  const { id } = await ok(api.upload(finance, 'nota.xml', content));
  await api.runJobs();
  return id;
}

const sendIssued = async (contrato_id: string, note: Note = {}): Promise<LightMyRequestResponse> =>
  request(finance, 'POST', '/notas', {
    arquivo_id: await upload(xml({ emitente: companyCnpj, tomador: clienteCnpj, ...note })),
    direcao: 'EMITIDA',
    contrato_id,
  });

const sendReceived = async (note: Note = {}): Promise<LightMyRequestResponse> =>
  request(finance, 'POST', '/notas', {
    arquivo_id: await upload(xml({ emitente: supplierCnpj, tomador: companyCnpj, valor: '1200.00', ...note })),
    direcao: 'RECEBIDA',
  });

const confirm = (id: string, body: object, key: string = randomUUID()): Promise<LightMyRequestResponse> =>
  request(finance, 'POST', `/notas/${id}/confirmar`, { version: 1, ...body }, key);

const expense = (contract: { id: string; itemId: string }) => ({
  plano_conta_id: costAccount,
  vencimento: '2026-02-10',
  contrato_id: contract.id,
  item_custo_id: contract.itemId,
});

const titlesOf = async (contratoId: string): Promise<Title[]> =>
  (await ok<{ items: Title[] }>(request(finance, 'GET', `/titulos?contrato_id=${contratoId}`))).items;
const titleStatus = async (id: string): Promise<string> =>
  (await ok(request(finance, 'GET', `/titulos/${id}`))).status;

const realizedOf = async (contratoId: string): Promise<RealizedMonth[]> =>
  (await ok<{ realizado: { meses: RealizedMonth[] } }>(request(finance, 'GET', `/contratos/${contratoId}/margem`)))
    .realizado.meses;

describe('nota emitida (R9)', () => {
  it('igual ao previsto fica conferida e, confirmada, gera um só título (R9.1)', async () => {
    const { id: contratoId } = await activeContract();
    const invoice = await ok<Invoice>(sendIssued(contratoId));
    expect(invoice).toMatchObject({ status: 'CONFERIDA', esperado: '10000.00', diferenca: '0.00' });

    const key = randomUUID();
    const body = { plano_conta_id: revenueAccount };
    const title = await ok<Title>(confirm(invoice.id, body, key));
    expect(title).toMatchObject({
      natureza: 'RECEBER',
      status: 'ABERTO',
      valor_bruto: '10000.00',
      parcelas: [{ numero: 1, vencimento: '2026-02-19', valor: '10000.00' }],
      rateios: [{ centro_custo_id: centroCustoId, percentual: '1' }],
    });
    expect((await ok<Title>(confirm(invoice.id, body, key))).id).toBe(title.id);
    expectRefusal(await confirm(invoice.id, body), 409, 'NOTA_JA_CONFIRMADA');
    expect((await titlesOf(contratoId)).map(({ id }) => id)).toEqual([title.id]);

    await api.runJobs();
    expect(await realizedOf(contratoId)).toMatchObject([
      { competencia: '2026-01', mes: { receita_bruta: '10000.00', impostos: '500.00', custos: '0.00' } },
    ]);
  });

  it('duas confirmações juntas geram um só título', async () => {
    const { id: contratoId } = await activeContract();
    const { id } = await ok(sendIssued(contratoId));
    const body = { plano_conta_id: revenueAccount };
    const answers = await Promise.all([confirm(id, body), confirm(id, body)]);
    expect(answers.filter(({ statusCode }) => statusCode < 300)).toHaveLength(1);
    expect(await titlesOf(contratoId)).toHaveLength(1);
  });

  it('com valor diferente fica divergente e só segue com motivo (R9.2)', async () => {
    const { id: contratoId } = await activeContract();
    const invoice = await ok<Invoice>(sendIssued(contratoId, { valor: '9000.00' }));
    expect(invoice).toMatchObject({ status: 'DIVERGENTE', diferenca: '-1000.00' });
    const body = { plano_conta_id: revenueAccount };
    expectRefusal(await confirm(invoice.id, body), 422, 'DIVERGENCIA_SEM_MOTIVO');
    expect(await titlesOf(contratoId)).toEqual([]);
    await ok(confirm(invoice.id, { ...body, motivo: 'GLOSA' }));
    expect(await titlesOf(contratoId)).toMatchObject([{ valor_bruto: '9000.00' }]);
  });

  it('repetida é recusada, e volta a entrar depois de descartada (R9.3)', async () => {
    const { id: contratoId } = await activeContract();
    const numero = newNumber();
    const { id } = await ok(sendIssued(contratoId, { numero }));
    expectRefusal(await sendIssued(contratoId, { numero }), 409, 'NOTA_REPETIDA');
    expect((await request(finance, 'DELETE', `/notas/${id}?version=1`)).statusCode).toBeLessThan(300);
    await ok(sendIssued(contratoId, { numero }));
  });

  it('de outro cliente ou com conta que não é de receita é recusada', async () => {
    const { id: contratoId } = await activeContract();
    expectRefusal(await sendIssued(contratoId, { tomador: newCnpj() }), 422, 'NOTA_DE_OUTRO_CLIENTE');
    const { id } = await ok(sendIssued(contratoId));
    expectRefusal(await confirm(id, { plano_conta_id: costAccount }), 422, 'CONTA_INVALIDA');
  });

  it('em arquivo ainda não liberado pelo antivírus não é lida', async () => {
    const { id: contratoId } = await activeContract();
    const note = xml({ emitente: companyCnpj, tomador: clienteCnpj });
    const { id } = await ok(api.upload(finance, 'nota.xml', note));
    const body = { arquivo_id: id, direcao: 'EMITIDA', contrato_id: contratoId };
    expectRefusal(await request(finance, 'POST', '/notas', body), 409, 'ARQUIVO_EM_VERIFICACAO');
  });

  it('de mês fechado recebe uma resposta clara e não gera título', async () => {
    const { id: contratoId } = await activeContract();
    const { id } = await ok(sendIssued(contratoId));
    await admin.query("INSERT INTO periodo_contabil (empresa_id, competencia, status) VALUES ($1, '2026-01', 'FECHADO')", [
      company.empresaId,
    ]);
    expectRefusal(await confirm(id, { plano_conta_id: revenueAccount }), 409, 'PERIODO_FECHADO');
    expect(await titlesOf(contratoId)).toEqual([]);
  });
});

describe('nota recebida (R10)', () => {
  it('ligada a um item, entra no custo realizado depois de aprovada por outra pessoa (R10.1)', async () => {
    const contract = await activeContract();
    const invoice = await ok(sendReceived());
    expect(invoice.status).toBe('SEM_PREVISTO');
    const title = await ok<Title>(confirm(invoice.id, expense(contract)));
    expect(title).toMatchObject({ natureza: 'PAGAR', status: 'EM_APROVACAO' });
    await api.runJobs();
    expect(await realizedOf(contract.id)).toEqual([]);

    expectRefusal(await decide(title.id, finance), 403, 'AUTOR_NAO_APROVA');
    await ok(decide(title.id, approver));
    await runDecision();
    expect(await titleStatus(title.id)).toBe('ABERTO');
    expect(await realizedOf(contract.id)).toMatchObject([{ competencia: '2026-01', mes: { custos: '1200.00' } }]);

    // O mesmo aviso entregue de novo não soma outra vez.
    await admin.query(
      `INSERT INTO outbox_event (id, empresa_id, type, aggregate_id, payload, occurred_at)
       SELECT gen_random_uuid(), empresa_id, type, aggregate_id, payload, now() FROM outbox_event
       WHERE type = 'DocumentoAprovado' AND payload->>'documentoId' = $1`,
      [title.id],
    );
    await runDecision();
    expect(await realizedOf(contract.id)).toMatchObject([{ mes: { custos: '1200.00' } }]);

    // Refazer a margem mantém o realizado.
    await ok(request(finance, 'POST', `/contratos/${contract.id}/margem/recalcular`));
    expect(await realizedOf(contract.id)).toMatchObject([{ mes: { custos: '1200.00' } }]);
  });

  it('recusada na aprovação não conta, e pode ser reenviada', async () => {
    const contract = await activeContract();
    const { id } = await ok(sendReceived());
    const title = await ok<Title>(confirm(id, expense(contract)));
    await ok(decide(title.id, approver, 'RECUSAR'));
    await runDecision();
    expect(await titleStatus(title.id)).toBe('RECUSADO');
    expect(await realizedOf(contract.id)).toEqual([]);

    await ok(request(finance, 'POST', `/titulos/${title.id}/reenviar`));
    await ok(decide(title.id, approver));
    await api.runJobs();
    expect(await titleStatus(title.id)).toBe('ABERTO');
  });

  it('com item de custo de outro contrato é recusada (R10.2)', async () => {
    const contract = await activeContract();
    const { itemId } = await activeContract();
    const { id } = await ok(sendReceived());
    expectRefusal(await confirm(id, { ...expense(contract), item_custo_id: itemId }), 422, 'ITEM_DE_OUTRO_CONTRATO');
  });

  it('sem contrato é despesa geral e exige o rateio completo (R10.3)', async () => {
    const { id } = await ok(sendReceived());
    const body = { plano_conta_id: expenseAccount, vencimento: '2026-02-10' };
    const share = (percentual: string) => ({ ...body, rateios: [{ centro_custo_id: centroCustoId, percentual }] });
    expectRefusal(await confirm(id, body), 422, 'RATEIO_OBRIGATORIO');
    expectRefusal(await confirm(id, share('0.99')), 422, 'RATEIO_INCOMPLETO');
    expect(await ok(confirm(id, share('1')))).toMatchObject({ contrato_id: null, status: 'EM_APROVACAO' });
  });

  it('sem contrato não aceita conta de custo direto nem conta que exige contrato', async () => {
    const needsContract = await register('/plano-contas', {
      codigo: '3.02',
      nome: 'Conta de teste',
      tipo: 'ANALITICA',
      linha_dre: 'DESPESA_GA',
      exige_contrato: true,
    });
    const { id } = await ok(sendReceived());
    for (const plano_conta_id of [costAccount, needsContract]) {
      const body = {
        plano_conta_id,
        vencimento: '2026-02-10',
        rateios: [{ centro_custo_id: centroCustoId, percentual: '1' }],
      };
      expectRefusal(await confirm(id, body), 422, 'CONTA_INVALIDA');
    }
  });

  it('de quem não é fornecedor cadastrado é recusada', async () => {
    expectRefusal(await sendReceived({ emitente: newCnpj() }), 422, 'FORNECEDOR_NAO_CADASTRADO');
  });
});

describe('quem vê notas e títulos', () => {
  it('outra empresa não encontra, não lista e não muda nada (R4.1)', async () => {
    const contract = await activeContract();
    const { id: confirmed } = await ok(sendIssued(contract.id));
    const title = await ok<Title>(confirm(confirmed, { plano_conta_id: revenueAccount }));
    const { id: open } = await ok(sendReceived());
    const outsider = other.admin;
    const body = { version: 1, plano_conta_id: revenueAccount };
    const answers = [
      await request(outsider, 'GET', `/notas/${open}`),
      await request(outsider, 'POST', `/notas/${open}/confirmar`, body, randomUUID()),
      await request(outsider, 'DELETE', `/notas/${open}?version=1`),
      await request(outsider, 'GET', `/titulos/${title.id}`),
      await request(outsider, 'POST', `/titulos/${title.id}/reenviar`),
    ];
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([404, 404, 404, 404, 404]);
    for (const path of ['/notas', '/titulos']) {
      expect(await ok<{ items: unknown[] }>(request(outsider, 'GET', path))).toMatchObject({ items: [] });
    }
  });
});
