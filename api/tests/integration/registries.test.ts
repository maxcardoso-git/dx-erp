import { randomInt } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { isValidCnpj } from '../../src/modules/parties/domain/cnpj.js';
import { ApiClient, type Company } from './api-client.js';

type Method = Parameters<ApiClient['call']>[0];

let api: ApiClient;
let admin: pg.Client;
let company: Company;
let other: Company;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  // Os títulos ainda não existem: esta tabela aponta para a conta como eles vão apontar.
  // Fica fora de public, onde outro teste confere o isolamento de cada tabela.
  await admin.query(`
    DROP SCHEMA IF EXISTS apoio CASCADE;
    CREATE SCHEMA apoio;
    CREATE TABLE apoio.lancamento (
      empresa_id uuid NOT NULL,
      plano_conta_id uuid NOT NULL,
      FOREIGN KEY (empresa_id, plano_conta_id) REFERENCES public.plano_conta (empresa_id, id)
    );`);
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  company = await api.createCompany();
  other = await api.createCompany();
}, 30_000);

afterEach(() => {
  api.cnpjDown = false;
});

afterAll(async () => {
  await api?.close();
  await admin?.query('DROP SCHEMA IF EXISTS apoio CASCADE');
  await admin?.end();
});

function request(method: Method, path: string, body?: object, who = company): Promise<LightMyRequestResponse> {
  return api.call(method, `/admin/v1${path}`, {
    token: who.admin.session.accessToken,
    ...(body && { body }),
  });
}

async function created(path: string, body: object, who = company): Promise<Record<string, unknown> & { id: string }> {
  const response = await request('POST', path, body, who);
  if (response.statusCode !== 201) throw new Error(response.body);
  return response.json();
}

function expectRefusal(response: LightMyRequestResponse, status: number, code: string): void {
  expect({ status: response.statusCode, code: response.json().code }).toEqual({ status, code });
  expect(response.json().title).toEqual(expect.any(String));
}

/** Um CNPJ fictício, diferente a cada chamada, com os dígitos verificadores certos. */
function newCnpj(): string {
  const base = `99${String(randomInt(1e10)).padStart(10, '0')}`;
  for (let digits = 0; digits < 100; digits += 1) {
    const cnpj = `${base}${String(digits).padStart(2, '0')}`;
    if (isValidCnpj(cnpj)) return cnpj;
  }
  throw new Error('Nenhum dígito verificador serve');
}

const customer = (cnpj = newCnpj()) => ({
  cnpj,
  razao_social: 'Cliente Fictício Ltda',
  email_cobranca: 'cobranca@cliente.test',
  condicao_pgto_dias: 30,
  forma_pagamento: 'BOLETO',
});

const supplier = (cnpj = newCnpj()) => ({ cnpj, razao_social: 'Fornecedor Fictício Ltda', papel: 'FORNECEDOR' });

let lastCode = 0;
const newCode = (): string => {
  lastCode += 1;
  return `T.${String(lastCode).padStart(4, '0')}`;
};

const account = (changes: object = {}) => ({
  codigo: newCode(),
  nome: 'Serviços de terceiros',
  tipo: 'ANALITICA',
  linha_dre: 'CUSTO_DIRETO',
  ...changes,
});

const rate = (changes: object = {}) => ({
  tributo: 'ISS',
  aliquota: '0.05',
  vigencia_inicio: '2026-01-01',
  vigencia_fim: '2026-12-31',
  ...changes,
});

describe('clientes e fornecedores (R5.1)', () => {
  it('CNPJ inválido é recusado com o motivo', async () => {
    const response = await request('POST', '/clientes', customer('11.222.333/0001-82'));
    expectRefusal(response, 422, 'DOCUMENTO_INVALIDO');
  });

  it('CNPJ já cadastrado na empresa é recusado, com ou sem pontuação e como fornecedor também', async () => {
    await created('/clientes', customer('11.222.333/0001-81'));
    expectRefusal(await request('POST', '/clientes', customer('11222333000181')), 409, 'DOCUMENTO_DUPLICADO');
    expectRefusal(await request('POST', '/fornecedores', supplier('11222333000181')), 409, 'DOCUMENTO_DUPLICADO');
  });

  it('dois envios juntos do mesmo CNPJ gravam um só', async () => {
    const body = customer();
    const answers = await Promise.all([request('POST', '/clientes', body), request('POST', '/clientes', body)]);
    expect(answers.map(({ statusCode }) => statusCode).toSorted()).toEqual([201, 409]);
  });

  it('outra empresa pode cadastrar o mesmo CNPJ', async () => {
    const body = customer();
    await created('/clientes', body);
    await created('/clientes', body, other);
  });

  it('aceita CNPJ com letras e o devolve sem pontuação', async () => {
    const partner = await created('/clientes', customer('12.abc.345/01de-35'));
    expect(partner['cnpj']).toBe('12ABC34501DE35');
  });

  it('cliente sem os dados de cobrança e PJ sem regime tributário são recusados', async () => {
    const { email_cobranca: _email, ...incomplete } = customer();
    expectRefusal(await request('POST', '/clientes', incomplete), 422, 'CLIENTE_INCOMPLETO');
    const pj = { ...supplier(), papel: 'PJ' };
    expectRefusal(await request('POST', '/fornecedores', pj), 422, 'PJ_INCOMPLETO');
  });

  it('a mudança vale, fica na auditoria e não apaga o que não foi enviado', async () => {
    const { id } = await created('/clientes', customer());
    const change = { version: 1, condicao_pgto_dias: 45 };
    expect((await request('PATCH', `/clientes/${id}`, change)).statusCode).toBe(200);
    expect((await request('GET', `/clientes/${id}`)).json()).toMatchObject({
      condicao_pgto_dias: 45,
      email_cobranca: 'cobranca@cliente.test',
      version: 2,
    });
    const { rows } = await admin.query(
      'SELECT action, user_id FROM audit_log WHERE entity_id = $1 ORDER BY seq',
      [id],
    );
    const { usuarioId } = company.admin;
    expect(rows).toEqual([
      { action: 'PARCEIRO_CRIADO', user_id: usuarioId },
      { action: 'PARCEIRO_ALTERADO', user_id: usuarioId },
    ]);
  });

  it('mudança sobre uma versão antiga é recusada', async () => {
    const { id } = await created('/clientes', customer());
    await request('PATCH', `/clientes/${id}`, { version: 1, nome_fantasia: 'Primeira' });
    const late = await request('PATCH', `/clientes/${id}`, { version: 1, nome_fantasia: 'Segunda' });
    expectRefusal(late, 409, 'CONFLITO_VERSAO');
  });

  it('um fornecedor não aparece como cliente', async () => {
    const { id } = await created('/fornecedores', supplier());
    expect((await request('GET', `/fornecedores/${id}`)).statusCode).toBe(200);
    expect((await request('GET', `/clientes/${id}`)).statusCode).toBe(404);
    expect((await request('GET', '/clientes?limit=200')).body).not.toContain(id);
  });
});

describe('consulta de CNPJ', () => {
  it('a resposta é simulada e serve para preencher o cadastro', async () => {
    const cnpj = newCnpj();
    const response = await request('GET', `/cnpj/${cnpj}`);
    expect(response.json()).toEqual({
      cnpj,
      razao_social: expect.stringContaining('Empresa Fictícia'),
      situacao: 'ATIVA',
    });
  });

  it('sem resposta, avisa, e o cadastro à mão funciona', async () => {
    api.cnpjDown = true;
    const body = customer();
    expectRefusal(await request('GET', `/cnpj/${body.cnpj}`), 503, 'CONSULTA_CNPJ_INDISPONIVEL');
    await created('/clientes', body);
  });
});

describe('alíquotas (R5.2)', () => {
  const MUNICIPIO = '3550308';

  it.each([
    ['começa no último dia da outra', { vigencia_inicio: '2026-12-31', vigencia_fim: '2027-12-31' }],
    ['termina no primeiro dia da outra', { vigencia_inicio: '2025-01-01', vigencia_fim: '2026-01-01' }],
    ['não tem fim e começa antes', { vigencia_inicio: '2025-06-01', vigencia_fim: null }],
  ])('é recusada quando %s', async (_name, dates) => {
    const servico_codigo = newCode();
    await created('/parametros-fiscais', rate({ servico_codigo }));
    const response = await request('POST', '/parametros-fiscais', rate({ servico_codigo, ...dates }));
    expectRefusal(response, 409, 'VIGENCIA_SOBREPOSTA');
  });

  it('é aceita no dia seguinte, em outro município e em outro imposto', async () => {
    const servico_codigo = newCode();
    await created('/parametros-fiscais', rate({ servico_codigo }));
    const next = { servico_codigo, vigencia_inicio: '2027-01-01', vigencia_fim: null };
    await created('/parametros-fiscais', rate(next));
    await created('/parametros-fiscais', rate({ servico_codigo, municipio_ibge: MUNICIPIO }));
    await created('/parametros-fiscais', rate({ servico_codigo, tributo: 'PIS' }));
  });

  it('dois envios juntos com as mesmas datas gravam uma só', async () => {
    const body = rate({ servico_codigo: newCode() });
    const answers = await Promise.all([
      request('POST', '/parametros-fiscais', body),
      request('POST', '/parametros-fiscais', body),
    ]);
    expect(answers.map(({ statusCode }) => statusCode).toSorted()).toEqual([201, 409]);
  });

  it('pode ser encerrada, mas não esticada por cima de outra', async () => {
    const servico_codigo = newCode();
    const first = await created('/parametros-fiscais', rate({ servico_codigo }));
    await created('/parametros-fiscais', rate({ servico_codigo, vigencia_inicio: '2027-01-01', vigencia_fim: null }));
    const url = `/parametros-fiscais/${first.id}`;
    const longer = await request('PUT', url, rate({ servico_codigo, vigencia_fim: '2027-01-01' }));
    expectRefusal(longer, 409, 'VIGENCIA_SOBREPOSTA');
    expect((await request('PUT', url, rate({ servico_codigo, vigencia_fim: '2026-06-30' }))).statusCode).toBe(200);
    expect((await request('GET', url)).json()).toMatchObject({ aliquota: '0.05', vigencia_fim: '2026-06-30' });
  });

  it('fim antes do início é recusado', async () => {
    const response = await request('POST', '/parametros-fiscais', rate({ vigencia_fim: '2025-12-31' }));
    expectRefusal(response, 422, 'VIGENCIA_INVALIDA');
  });
});

describe('plano de contas (R5.3)', () => {
  it('conta com lançamento não é excluída, mas pode ser inativada', async () => {
    const { id } = await created('/plano-contas', account());
    await admin.query('INSERT INTO apoio.lancamento VALUES ($1, $2)', [company.empresaId, id]);
    expectRefusal(await request('DELETE', `/plano-contas/${id}`), 409, 'CONTA_EM_USO');
    const inactive = await request('PATCH', `/plano-contas/${id}`, { ativa: false });
    expect(inactive.json()).toMatchObject({ id, ativa: false, nome: 'Serviços de terceiros' });
  });

  it('conta que nunca foi usada pode ser excluída', async () => {
    const { id } = await created('/plano-contas', account());
    expect((await request('DELETE', `/plano-contas/${id}`)).statusCode).toBe(204);
    expect((await request('DELETE', `/plano-contas/${id}`)).statusCode).toBe(404);
  });

  it('só a conta sintética recebe contas abaixo, e com elas não é excluída', async () => {
    const parent = await created('/plano-contas', account({ tipo: 'SINTETICA' }));
    const child = await created('/plano-contas', account({ pai_id: parent.id }));
    expectRefusal(await request('DELETE', `/plano-contas/${parent.id}`), 409, 'CONTA_EM_USO');
    const below = await request('POST', '/plano-contas', account({ pai_id: child.id }));
    expectRefusal(below, 422, 'CONTA_PAI_INVALIDA');
  });

  it('a lista em páginas traz cada conta uma vez, na ordem do código', async () => {
    const all = (await request('GET', '/plano-contas?limit=200')).json().items;
    const pages: unknown[] = [];
    let cursor: string | null = null;
    do {
      const page = await request('GET', `/plano-contas?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      pages.push(...page.json().items);
      cursor = page.json().next_cursor;
    } while (cursor);
    expect(all.length).toBeGreaterThan(2);
    expect(pages).toEqual(all);
  });
});

it.each([
  ['plano de contas', '/plano-contas', account],
  ['centros de custo', '/centros-custo', () => ({ codigo: newCode(), nome: 'Operação' })],
])('código repetido em %s é recusado', async (_name, path, build) => {
  const body = build();
  await created(path, body);
  expectRefusal(await request('POST', path, body), 409, 'CODIGO_DUPLICADO');
});

describe('empresas diferentes (R4.1)', () => {
  it('o registro da empresa B responde 404 para a empresa A e não muda', async () => {
    const theirs = async (path: string, body: object): Promise<string> =>
      `${path}/${(await created(path, body, other)).id}`;
    const cliente = await theirs('/clientes', customer());
    const fornecedor = await theirs('/fornecedores', supplier());
    const conta = await theirs('/plano-contas', account());
    const centro = await theirs('/centros-custo', { codigo: newCode(), nome: 'Operação' });
    const aliquota = await theirs('/parametros-fiscais', rate());

    const attempts: Array<[Method, string, object?]> = [
      ['GET', cliente],
      ['PATCH', cliente, { version: 1, razao_social: 'Trocado' }],
      ['GET', fornecedor],
      ['PATCH', fornecedor, { version: 1, razao_social: 'Trocado' }],
      ['PATCH', conta, { nome: 'Trocado' }],
      ['DELETE', conta],
      ['PATCH', centro, { nome: 'Trocado' }],
      ['GET', aliquota],
      ['PUT', aliquota, rate({ aliquota: '0.99' })],
    ];
    for (const [method, url, body] of attempts) {
      expectRefusal(await request(method, url, body), 404, 'NAO_ENCONTRADO');
    }

    for (const url of [cliente, fornecedor, conta, centro, aliquota]) {
      const [, path, id] = url.split('/');
      expect((await request('GET', `/${path}?limit=200`)).body, url).not.toContain(id);
      const list = (await request('GET', `/${path}?limit=200`, undefined, other)).body;
      expect(list, url).toContain(id);
      expect(list, url).not.toMatch(/Trocado|0\.99/);
    }
  });

  it('a conta da empresa B não serve de conta acima para a empresa A', async () => {
    const parent = await created('/plano-contas', account({ tipo: 'SINTETICA' }), other);
    const response = await request('POST', '/plano-contas', account({ pai_id: parent.id }));
    expectRefusal(response, 422, 'CONTA_PAI_INVALIDA');
  });
});
