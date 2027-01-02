import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { simulatedPaymentBank } from '../../src/modules/payables/adapters/outbound/payment-bank.js';
import type { Remittance } from '../../src/modules/payables/domain/batch.js';
import { ApiClient, newCnpj, type Company, type Person } from './api-client.js';

type Method = Parameters<ApiClient['call']>[0];

interface Saved {
  id: string;
  version: number;
  status: string;
}
interface Batch extends Saved {
  remessa: number | null;
  total: string;
  itens: Array<{ titulo_id: string; status: string; motivo: string | null }>;
}
interface Supplier {
  id: string;
  cnpj: string;
}

const DAY = 24 * 60 * 60_000;
const ACCOUNT = { banco: '001', agencia: '1234-5', numero: '987654321-0', tipo: 'CORRENTE' };

let api: ApiClient;
let admin: pg.Client;
let company: Company;
let other: Company;
let finance: Person;
let approver: Person;
let companyCnpj: string;
let centroCustoId: string;
let expenseAccount: string;
let contaId: string;
let supplier: Supplier;
let refused: Supplier;
let remittances: Remittance[];

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  company = await api.createCompany({ alcadaProvisoria: true });
  other = await api.createCompany();
  finance = await api.createPerson(company, 'FINANCEIRO');
  approver = await api.createPerson(company, 'FINANCEIRO');
  const { rows } = await admin.query('SELECT cnpj FROM empresa WHERE id = $1', [company.empresaId]);
  companyCnpj = rows[0].cnpj;
  centroCustoId = await register('/centros-custo', { codigo: 'ADM', nome: 'Administração' });
  expenseAccount = await register('/plano-contas', {
    codigo: '3.01',
    nome: 'Conta de teste',
    tipo: 'ANALITICA',
    linha_dre: 'DESPESA_GA',
  });
  contaId = await register('/contas-bancarias', { nome: 'Principal', banco: '001', agencia: '1', numero: '55512-3' });
  supplier = await newSupplier();
  refused = await newSupplier('9999');
}, 60_000);

beforeEach(() => {
  remittances = [];
  api.pay = async (remittance) => {
    remittances.push(remittance);
    return simulatedPaymentBank.pay(remittance);
  };
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

function adminCall(who: Person, method: Method, path: string, body: object): Promise<LightMyRequestResponse> {
  return api.call(method, `/admin/v1${path}`, { token: who.session.accessToken, body });
}

function request(who: Person, method: Method, path: string, body?: object, key = randomUUID() as string) {
  return api.call(method, `/app/v1${path}`, {
    token: who.session.accessToken,
    headers: { 'idempotency-key': key },
    ...(body && { body }),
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

const register = async (path: string, body: object): Promise<string> =>
  (await ok(adminCall(company.admin, 'POST', path, body))).id;

/** Cada código do segundo fator só vale uma vez: o relógio anda até o próximo. */
async function changeAccount({ id }: Supplier, version: number, conta: object): Promise<void> {
  api.ahead += 60_000;
  const codigo = api.code(company.admin.segredo ?? '');
  await ok(adminCall(company.admin, 'PUT', `/fornecedores/${id}/dados-bancarios`, { version, conta, codigo }));
}

async function newSupplier(agencia = ACCOUNT.agencia): Promise<Supplier> {
  const cnpj = newCnpj();
  const razao_social = 'Fornecedor Fictício Ltda';
  const found = { cnpj, id: await register('/fornecedores', { cnpj, razao_social, papel: 'FORNECEDOR' }) };
  await changeAccount(found, 1, { ...ACCOUNT, agencia });
  await ok(adminCall(finance, 'POST', `/fornecedores/${found.id}/dados-bancarios/confirmar`, { version: 2 }));
  return found;
}

async function decide(documentoId: string, who: Person): Promise<LightMyRequestResponse> {
  const { rows } = await admin.query(
    "SELECT id, version FROM solicitacao_aprovacao WHERE documento_id = $1 AND status = 'PENDENTE'",
    [documentoId],
  );
  return request(who, 'POST', `/aprovacoes/${rows[0].id}/decidir`, { decisao: 'APROVAR', version: rows[0].version });
}

let lastNumber = 0;
/** Uma despesa geral de R$ 1.200,00, ainda por aprovar. */
async function newTitle({ cnpj }: Supplier): Promise<string> {
  lastNumber += 1;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00"><infNFSe Id="NFS1">
  <nNFSe>${lastNumber}</nNFSe>
  <emit><CNPJ>${cnpj}</CNPJ></emit>
  <valores><vISSQN>0.00</vISSQN><vLiq>1200.00</vLiq></valores>
  <DPS><infDPS Id="DPS1">
    <dhEmi>2026-01-20T10:00:00-03:00</dhEmi><dCompet>2026-01-01</dCompet>
    <toma><CNPJ>${companyCnpj}</CNPJ></toma>
    <valores><vServPrest><vServ>1200.00</vServ></vServPrest></valores>
  </infDPS></DPS>
</infNFSe></NFSe>`;
  const { id: arquivo_id } = await ok(api.upload(finance, 'nota.xml', xml));
  await api.runJobs();
  const note = await ok(request(finance, 'POST', '/notas', { arquivo_id, direcao: 'RECEBIDA' }));
  const title = await ok(
    request(finance, 'POST', `/notas/${note.id}/confirmar`, {
      version: 1,
      plano_conta_id: expenseAccount,
      vencimento: '2026-02-10',
      rateios: [{ centro_custo_id: centroCustoId, percentual: '1' }],
    }),
  );
  return title.id;
}

async function openTitle(from = supplier): Promise<string> {
  const id = await newTitle(from);
  await ok(decide(id, approver));
  await api.runJobs();
  expect((await titleOf(id)).status).toBe('ABERTO');
  return id;
}

const assemble = (titles: string[], key?: string): Promise<LightMyRequestResponse> =>
  request(
    finance,
    'POST',
    '/lotes-pagamento',
    {
      conta_id: contaId,
      data_pagamento: new Date(api.now().getTime() + 5 * DAY).toISOString().slice(0, 10),
      itens: titles.map((titulo_id) => ({ titulo_id, parcela: 1 })),
    },
    key,
  );
const submit = (id: string) => request(finance, 'POST', `/lotes-pagamento/${id}/submeter`);
const send = (id: string, key?: string) => request(finance, 'POST', `/lotes-pagamento/${id}/enviar`, undefined, key);
const batchOf = (id: string): Promise<Batch> => ok<Batch>(request(finance, 'GET', `/lotes-pagamento/${id}`));
const titleOf = (id: string): Promise<Saved> => ok(request(finance, 'GET', `/titulos/${id}`));

async function approvedBatch(titles: string[]): Promise<string> {
  const { id } = await ok(assemble(titles));
  await ok(submit(id));
  await ok(decide(id, approver));
  await api.runJobs();
  expect((await batchOf(id)).status).toBe('APROVADO');
  return id;
}

async function settlements(tituloId: string): Promise<number> {
  const { rows } = await admin.query('SELECT count(*)::int AS total FROM baixa WHERE titulo_id = $1', [tituloId]);
  return rows[0].total;
}

describe('lote de pagamento (R11)', () => {
  it('só aceita título aprovado e fora de outro lote (R11.1)', async () => {
    expectRefusal(await assemble([await newTitle(supplier)]), 409, 'TITULO_NAO_PAGAVEL');
    const title = await openTitle();
    const key = randomUUID();
    const batch = await ok<Batch>(assemble([title], key));
    expect(batch).toMatchObject({ status: 'RASCUNHO', total: '1200.00', remessa: null });
    expect((await ok(assemble([title], key))).id).toBe(batch.id);
    expectRefusal(await assemble([title]), 409, 'TITULO_EM_OUTRO_LOTE');
    await ok(request(finance, 'POST', `/lotes-pagamento/${batch.id}/cancelar`));
    await ok(assemble([title]));
  });

  it('quem criou não aprova, e o motivo aparece (R8.1)', async () => {
    const { id } = await ok(assemble([await openTitle()]));
    await ok(submit(id));
    expectRefusal(await decide(id, finance), 403, 'AUTOR_NAO_APROVA');
  });

  it('o retorno misto baixa o pago e libera o recusado para outro lote (R11.1, R2.2)', async () => {
    const good = await openTitle();
    const bad = await openTitle(refused);
    const id = await approvedBatch([good, bad]);
    await ok(send(id));
    await api.runJobs();
    const batch = await batchOf(id);
    expect(batch.status).toBe('COM_ERRO');
    expect(batch.itens.find(({ titulo_id }) => titulo_id === good)?.status).toBe('PAGO');
    expect(batch.itens.find(({ titulo_id }) => titulo_id === bad)).toMatchObject({
      status: 'RECUSADO',
      motivo: 'Conta do favorecido não encontrada',
    });
    expect((await titleOf(good)).status).toBe('PAGO');
    expect((await titleOf(bad)).status).toBe('ABERTO');
    await ok(assemble([bad]));
    expectRefusal(await assemble([good]), 409, 'TITULO_NAO_PAGAVEL');
  });

  it('envios juntos e repetidos geram uma só remessa e uma só baixa (R11.2)', async () => {
    const title = await openTitle();
    const id = await approvedBatch([title]);
    const key = randomUUID();
    const answers = await Promise.all([send(id, key), send(id), send(id)]);
    expect(answers.filter(({ statusCode }) => statusCode === 200)).toHaveLength(1);
    expectRefusal(await send(id), 409, 'LOTE_NAO_APROVADO');
    await api.runJobs();
    expect(remittances).toHaveLength(1);
    expect((await batchOf(id)).status).toBe('PROCESSADO');

    // A mesma tarefa entregue de novo, como depois de uma queda.
    await admin.query(
      `INSERT INTO job (id, empresa_id, type, payload)
       SELECT gen_random_uuid(), empresa_id, type, payload FROM job
        WHERE type = 'payables.enviar_remessa' AND payload->>'loteId' = $1`,
      [id],
    );
    await api.runJobs();
    expect(remittances.map(({ numero }) => numero)).toEqual([remittances[0]?.numero, remittances[0]?.numero]);
    expect(await settlements(title)).toBe(1);
  });

  it('mudar um título de lote aprovado anula a aprovação e barra o envio (R11.3)', async () => {
    const title = await openTitle();
    const id = await approvedBatch([title]);
    const { version } = await titleOf(title);
    const parcelas = [{ numero: 1, vencimento: '2026-03-10' }];
    await ok(request(finance, 'PATCH', `/titulos/${title}`, { version, parcelas }));
    expect((await batchOf(id)).status).toBe('RASCUNHO');
    expectRefusal(await send(id), 409, 'LOTE_NAO_APROVADO');
  });
});

describe('favorecido com dados bancários por confirmar (R12.2)', () => {
  it('é barrado ao montar, ao pedir aprovação e ao enviar', async () => {
    const changing = await newSupplier();
    const [forDraft, forSending, late] = [
      await openTitle(changing),
      await openTitle(changing),
      await openTitle(changing),
    ];
    const { id: draft } = await ok(assemble([forDraft]));
    const approvedId = await approvedBatch([forSending]);
    await changeAccount(changing, 3, { ...ACCOUNT, numero: '111-1' });

    for (const answer of [await assemble([late]), await submit(draft), await send(approvedId)]) {
      expect(answer.json().code).toBe('DADOS_BANCARIOS_NAO_CONFIRMADOS');
    }

    // Confirmada a conta nova, a aprovação antiga não vale para ela.
    await ok(adminCall(finance, 'POST', `/fornecedores/${changing.id}/dados-bancarios/confirmar`, { version: 4 }));
    expectRefusal(await send(approvedId), 409, 'APROVACAO_INVALIDA');
    expect((await batchOf(approvedId)).status).toBe('RASCUNHO');
    expect(remittances).toEqual([]);
  });
});

describe('quem vê lotes e contas (R4.1)', () => {
  it('outra empresa não encontra nem lista', async () => {
    const { id } = await ok(assemble([await openTitle()]));
    expect((await request(other.admin, 'GET', `/lotes-pagamento/${id}`)).statusCode).toBe(404);
    expect(await ok(request(other.admin, 'GET', '/lotes-pagamento'))).toMatchObject({ items: [] });
    const body = { ativa: false, version: 1 };
    expect((await adminCall(other.admin, 'PATCH', `/contas-bancarias/${contaId}`, body)).statusCode).toBe(404);
  });

  it('o número da conta fica cifrado e não volta na resposta', async () => {
    const { rows } = await admin.query('SELECT numero_cifrado FROM conta_bancaria WHERE id = $1', [contaId]);
    expect(rows[0].numero_cifrado).not.toContain('55512');
    const token = finance.session.accessToken;
    const response = await api.call('GET', '/admin/v1/contas-bancarias', { token });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain('55512');
  });
});
