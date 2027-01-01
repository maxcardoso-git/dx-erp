import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ApiClient, newCnpj, type Company, type Person } from './api-client.js';

type Method = Parameters<ApiClient['call']>[0];

interface Figures {
  receita_liquida: string;
  custos: string;
  margem: string;
  margem_percentual: string | null;
}
interface Scenario {
  total: Figures;
  meses: Array<{ competencia: string; mes: Figures; acumulado: Figures }>;
}
interface Margin {
  abaixo_do_minimo: boolean;
  original: Scenario;
  atual: Scenario;
  realizado: Scenario;
}

let api: ApiClient;
let admin: pg.Client;
let company: Company;
let other: Company;
let sales: Person;
let finance: Person;
let manager: Person;
let otherManager: Person;
let clienteId: string;
let centroCustoId: string;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  company = await api.createCompany({ alcadaProvisoria: true });
  other = await api.createCompany();
  sales = await api.createPerson(company, 'COMERCIAL');
  finance = await api.createPerson(company, 'FINANCEIRO');
  manager = await api.createPerson(company, 'GESTOR_CONTRATO');
  otherManager = await api.createPerson(company, 'GESTOR_CONTRATO');
  clienteId = await register('/clientes', {
    cnpj: newCnpj(),
    razao_social: 'Cliente Fictício Ltda',
    email_cobranca: 'cobranca@cliente.test',
    condicao_pgto_dias: 30,
    forma_pagamento: 'BOLETO',
  });
  centroCustoId = await register('/centros-custo', { codigo: 'PRJ', nome: 'Projetos' });
  await rate('ISS', '0.05', { vigencia_inicio: '2026-01-01', vigencia_fim: '2026-02-28' });
  await rate('ISS', '0.02', { vigencia_inicio: '2026-03-01' });
  await rate('PIS', '0.0065');
  await rate('COFINS', '0.03');
  // Nenhuma destas entra: uma é de uma cidade só, a outra é imposto sobre o lucro.
  await rate('ISS', '0.5', { municipio_ibge: '3550308' });
  await rate('IRPJ', '0.15');
  await api.runJobs();
}, 60_000);

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

async function register(path: string, body: object): Promise<string> {
  const response = await api.call('POST', `/admin/v1${path}`, { token: company.admin.session.accessToken, body });
  if (response.statusCode !== 201) throw new Error(response.body);
  return response.json().id;
}

const rate = (tributo: string, aliquota: string, changes: object = {}): Promise<string> =>
  register('/parametros-fiscais', { tributo, aliquota, vigencia_inicio: '2026-01-01', ...changes });

function request(who: Person, method: Method, path = '', body?: object): Promise<LightMyRequestResponse> {
  return api.call(method, `/app/v1/contratos${path}`, { token: who.session.accessToken, ...(body && { body }) });
}

async function ok<T = { id: string; version: number; status: string }>(
  pending: Promise<LightMyRequestResponse>,
): Promise<T> {
  const response = await pending;
  if (response.statusCode >= 300) throw new Error(response.body);
  return response.json();
}

function expectRefusal(response: LightMyRequestResponse, status: number, code: string): void {
  expect({ status: response.statusCode, code: response.json().code }).toEqual({ status, code });
}

const months = (valores: Record<string, string>) =>
  Object.entries(valores).map(([competencia, valor]) => ({ competencia, valor }));
const team = (valores: Record<string, string>, changes: object = {}) => ({
  tipo: 'MAO_DE_OBRA',
  descricao: 'Equipe',
  meses: months(valores),
  ...changes,
});
const HAND_MADE = [
  team({ '2026-01': '6000', '2026-02': '6000.33', '2026-03': '9000' }),
  team({ '2026-02': '500' }, { tipo: 'LICENCA_SW', descricao: 'Licença' }),
];

/** Três meses de R$ 10.000,00. */
const create = (changes: object = {}) =>
  ok(
    request(sales, 'POST', '', {
      cliente_id: clienteId,
      nome: 'Sustentação fictícia',
      tipo: 'PROJETO',
      centro_custo_id: centroCustoId,
      gestor_id: manager.usuarioId,
      assinatura: '2026-01-01',
      inicio_vigencia: '2026-01-01',
      inicio_faturamento: '2026-01-01',
      fim_vigencia: '2026-03-31',
      valor_total: '30000',
      condicao_pgto_dias: 30,
      forma_pagamento: 'BOLETO',
      condicoes: [
        { tipo: 'MENSALIDADE', valor: '10000', competencia_inicio: '2026-01', competencia_fim: '2026-03' },
      ],
      ...changes,
    }),
  );

const putCosts = (id: string, version: number, itens: object[], who = sales) =>
  request(who, 'PUT', `/${id}/custos`, { version, itens });
const marginOf = (id: string, who = manager): Promise<Margin> => ok(request(who, 'GET', `/${id}/margem`));

async function decide(documentoId: string, who: Person): Promise<LightMyRequestResponse> {
  const { rows } = await admin.query(
    "SELECT id, version FROM solicitacao_aprovacao WHERE documento_id = $1 AND status = 'PENDENTE'",
    [documentoId],
  );
  const response = await api.call('POST', `/app/v1/aprovacoes/${rows[0].id}/decidir`, {
    token: who.session.accessToken,
    body: { decisao: 'APROVAR', version: rows[0].version },
  });
  await api.runJobs();
  return response;
}

async function approve(documentoId: string): Promise<void> {
  for (const who of [finance, company.admin]) await ok(decide(documentoId, who));
}

async function activeContract() {
  const { id } = await create();
  const { version } = await ok(putCosts(id, 1, HAND_MADE));
  await ok(request(sales, 'POST', `/${id}/submeter`, { version }));
  await approve(id);
  return ok(request(sales, 'GET', `/${id}`));
}

describe('margem do contrato (R7)', () => {
  it('bate com o exemplo feito à mão, por mês e no total, só com as alíquotas gerais (R7.1)', async () => {
    const { id } = await create();
    await ok(putCosts(id, 1, HAND_MADE));
    const { atual, original, realizado } = await marginOf(id);
    expect(atual.meses.map(({ competencia, mes, acumulado }) => [competencia, mes.margem, acumulado.margem])).toEqual([
      ['2026-01', '3135.00', '3135.00'],
      ['2026-02', '2634.67', '5769.67'],
      ['2026-03', '435.00', '6204.67'],
    ]);
    expect(atual.total).toMatchObject({
      receita_liquida: '27705.00',
      custos: '21500.33',
      margem: '6204.67',
      margem_percentual: '0.2240',
    });
    expect(original).toEqual(atual);
    expect(realizado.meses).toEqual([]);
  });

  it('o custo que leva a margem abaixo do mínimo gera o alerta (R7.3)', async () => {
    const { id } = await create({ margem_minima: '0.2' });
    await ok(putCosts(id, 1, HAND_MADE));
    expect((await marginOf(id)).abaixo_do_minimo).toBe(false);
    await ok(putCosts(id, 2, [team({ '2026-01': '25000' })]));
    expect((await marginOf(id)).abaixo_do_minimo).toBe(true);

    // Sem mínimo, os mesmos custos não alertam: a margem ainda é positiva.
    await ok(request(sales, 'PATCH', `/${id}`, { version: 3, margem_minima: null }));
    expect((await marginOf(id)).abaixo_do_minimo).toBe(false);
  });

  it('o aditivo aprovado muda a margem atual e mantém a original (R7.2)', async () => {
    const { id, version } = await activeContract();
    const { items } = await ok<{ items: Array<{ itens: Array<{ id: string; descricao: string }> }> }>(
      request(sales, 'GET', `/${id}/custos`),
    );
    const known = (descricao: string) => items[0]?.itens.find((item) => item.descricao === descricao)?.id;
    const amendment = await ok(
      request(sales, 'POST', `/${id}/aditivos`, {
        version,
        descricao: 'Equipe menor em março',
        vigente_desde: '2026-03-01',
        valor_total: '30000',
        fim_vigencia: '2026-03-31',
        condicoes: [
          { tipo: 'MENSALIDADE', valor: '10000', competencia_inicio: '2026-01', competencia_fim: '2026-03' },
        ],
        custos: [
          team({ '2026-01': '6000', '2026-02': '6000.33', '2026-03': '8000' }, { id: known('Equipe') }),
          team({ '2026-02': '500' }, { id: known('Licença'), tipo: 'LICENCA_SW', descricao: 'Licença' }),
        ],
      }),
    );
    expect((await marginOf(id)).atual.total.margem).toBe('6204.67');

    await approve(amendment.id);
    const margin = await marginOf(id);
    expect(margin.original.total.margem).toBe('6204.67');
    expect(margin.atual.total.margem).toBe('7204.67');
  });
});

describe('a margem guardada continua certa', () => {
  it('recalcular dá o mesmo valor', async () => {
    const { id } = await create();
    await ok(putCosts(id, 1, HAND_MADE));
    const before = await marginOf(id);
    expect(await ok(request(finance, 'POST', `/${id}/margem/recalcular`))).toEqual(before);
    expect(await marginOf(id)).toEqual(before);
  });

  it('a conferência diária acusa margem alterada no banco, e recalcular a corrige', async () => {
    const { id } = await create();
    await ok(putCosts(id, 1, HAND_MADE));
    expect(await api.checkMargins(company.empresaId)).toBeNull();
    await admin.query(
      "UPDATE margem_contrato SET custos = 0 WHERE contrato_id = $1 AND cenario = 'ATUAL' AND competencia = '2026-01'",
      [id],
    );
    expect(await api.checkMargins(company.empresaId)).toBe('MARGEM_DIVERGENTE');
    await ok(request(finance, 'POST', `/${id}/margem/recalcular`));
    expect(await api.checkMargins(company.empresaId)).toBeNull();
  });

  it('uma alíquota nova refaz a margem dos contratos', async () => {
    const { id } = await create();
    await ok(putCosts(id, 1, HAND_MADE));
    const created = await rate('CBS', '0.01', { vigencia_fim: '2026-01-31' });
    await api.runJobs();
    expect((await marginOf(id)).atual.meses[0]?.mes.margem).toBe('3035.00');

    await ok(
      api.call('PUT', `/admin/v1/parametros-fiscais/${created}`, {
        token: company.admin.session.accessToken,
        body: { tributo: 'CBS', aliquota: '0.02', vigencia_inicio: '2030-01-01' },
      }),
    );
    await api.runJobs();
    expect((await marginOf(id)).atual.meses[0]?.mes.margem).toBe('3135.00');
  });
});

describe('quem muda o plano de custos, e quando', () => {
  it('item de outro contrato é recusado', async () => {
    const first = await create();
    const { items } = await ok<{ items: Array<{ itens: Array<{ id: string }> }> }>(putCosts(first.id, 1, HAND_MADE));
    const second = await create();
    const stolen = team({ '2026-01': '1' }, { id: items[0]?.itens[0]?.id });
    expectRefusal(await putCosts(second.id, 1, [stolen]), 422, 'ITEM_DE_OUTRO_CONTRATO');
  });

  it('plano aprovado não muda pela API nem por quem administra o banco', async () => {
    const { id, version } = await activeContract();
    expectRefusal(await putCosts(id, version, HAND_MADE), 409, 'CONTRATO_NAO_EDITAVEL');
    await expect(
      admin.query('UPDATE linha_custo SET valor = 1 WHERE contrato_id = $1', [id]),
    ).rejects.toThrow('plano de custos aprovado');
  });

  it('quem alterou o custo não aprova o contrato', async () => {
    const { id } = await create();
    const { version } = await ok(putCosts(id, 1, HAND_MADE, company.admin));
    await ok(request(sales, 'POST', `/${id}/submeter`, { version }));
    await ok(decide(id, finance));
    expectRefusal(await decide(id, company.admin), 403, 'AUTOR_NAO_APROVA');
  });

  it('o gestor muda o custo só do próprio contrato, e outra empresa recebe 404', async () => {
    const { id } = await create();
    await ok(putCosts(id, 1, HAND_MADE, manager));
    for (const who of [otherManager, other.admin]) {
      expectRefusal(await putCosts(id, 2, HAND_MADE, who), 404, 'NAO_ENCONTRADO');
      expectRefusal(await request(who, 'GET', `/${id}/custos`), 404, 'NAO_ENCONTRADO');
      expectRefusal(await request(who, 'GET', `/${id}/margem`), 404, 'NAO_ENCONTRADO');
    }
    expectRefusal(await request(other.admin, 'POST', `/${id}/margem/recalcular`), 404, 'NAO_ENCONTRADO');
  });

  it('a segunda mudança sobre a mesma versão recebe 409', async () => {
    const { id } = await create();
    await ok(putCosts(id, 1, HAND_MADE));
    expectRefusal(await putCosts(id, 1, HAND_MADE), 409, 'CONFLITO_VERSAO');
  });
});
