import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ApiClient, newCnpj, type Company, type Person } from './api-client.js';

type Method = Parameters<ApiClient['call']>[0];
interface Saved {
  id: string;
  version: number;
  status: string;
  [field: string]: unknown;
}

let api: ApiClient;
let admin: pg.Client;
let company: Company;
let other: Company;
let sales: Person;
let finance: Person;
let manager: Person;
let otherManager: Person;
let secondAdmin: Person;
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
  secondAdmin = await api.createPerson(company, 'ADMINISTRADOR');
  clienteId = await register('/clientes', {
    cnpj: newCnpj(),
    razao_social: 'Cliente Fictício Ltda',
    email_cobranca: 'cobranca@cliente.test',
    condicao_pgto_dias: 30,
    forma_pagamento: 'BOLETO',
  });
  centroCustoId = await register('/centros-custo', { codigo: 'PRJ', nome: 'Projetos' });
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

function request(who: Person, method: Method, path = '', body?: object): Promise<LightMyRequestResponse> {
  return api.call(method, `/app/v1/contratos${path}`, { token: who.session.accessToken, ...(body && { body }) });
}

async function ok(pending: Promise<LightMyRequestResponse>): Promise<Saved> {
  const response = await pending;
  if (response.statusCode >= 300) throw new Error(response.body);
  return response.json();
}

function expectRefusal(response: LightMyRequestResponse, status: number, code: string): void {
  expect({ status: response.statusCode, code: response.json().code }).toEqual({ status, code });
  expect(response.json().title).toEqual(expect.any(String));
}

const monthly = (from: string, to: string, valor: string) => ({
  tipo: 'MENSALIDADE',
  valor,
  competencia_inicio: from,
  competencia_fim: to,
});

const contractBody = (changes: object = {}) => ({
  cliente_id: clienteId,
  nome: 'Sustentação fictícia',
  tipo: 'PROJETO',
  centro_custo_id: centroCustoId,
  gestor_id: manager.usuarioId,
  assinatura: '2026-01-01',
  inicio_vigencia: '2026-01-01',
  inicio_faturamento: '2026-01-01',
  fim_vigencia: '2026-12-31',
  valor_total: '12000',
  condicao_pgto_dias: 30,
  forma_pagamento: 'BOLETO',
  condicoes: [monthly('2026-01', '2026-12', '1000')],
  ...changes,
});

const create = (changes: object = {}): Promise<Saved> => ok(request(sales, 'POST', '', contractBody(changes)));
const open = (id: string): Promise<Saved> => ok(request(sales, 'GET', `/${id}`));
const planCosts = ({ id, version }: Saved, who = sales): Promise<Saved> =>
  ok(
    request(who, 'PUT', `/${id}/custos`, {
      version,
      itens: [{ tipo: 'MAO_DE_OBRA', descricao: 'Equipe', meses: [{ competencia: '2026-01', valor: '500' }] }],
    }),
  );

/** Monta os custos, que o envio exige, e envia o contrato. */
async function submit(contract: Saved, who = sales): Promise<Saved> {
  const { version } = await planCosts(contract);
  return ok(request(who, 'POST', `/${contract.id}/submeter`, { version }));
}

/** Decide o pedido que está valendo para o documento e entrega a decisão a quem a espera. */
async function decide(documentoId: string, who: Person, body: object = {}): Promise<LightMyRequestResponse> {
  const { rows } = await admin.query(
    "SELECT id, version FROM solicitacao_aprovacao WHERE documento_id = $1 AND status = 'PENDENTE'",
    [documentoId],
  );
  const response = await api.call('POST', `/app/v1/aprovacoes/${rows[0].id}/decidir`, {
    token: who.session.accessToken,
    body: { decisao: 'APROVAR', version: rows[0].version, ...body },
  });
  await api.runJobs();
  return response;
}

async function approve(documentoId: string): Promise<void> {
  for (const who of [finance, company.admin]) {
    const response = await decide(documentoId, who);
    if (response.statusCode !== 200) throw new Error(response.body);
  }
}

async function activeContract(changes: object = {}): Promise<Saved> {
  const { id } = await submit(await create(changes));
  await approve(id);
  return open(id);
}

/** Seis meses a mais, com o valor mensal maior a partir de julho. */
const amendmentBody = (version: number, changes: object = {}) => ({
  version,
  descricao: 'Prorrogação com novo valor',
  vigente_desde: '2026-07-01',
  valor_total: '24000.00',
  fim_vigencia: '2027-06-30',
  condicoes: [monthly('2026-01', '2026-06', '1000'), monthly('2026-07', '2027-06', '1500')],
  ...changes,
});

async function schedules(id: string): Promise<Array<Record<string, unknown> & { meses: object[] }>> {
  return (await request(sales, 'GET', `/${id}/cronogramas`)).json().items;
}

describe('criar e enviar o contrato (R6)', () => {
  it('mostra a receita de cada mês e numera em sequência', async () => {
    const first = await create();
    const second = await create();
    expect(first).toMatchObject({ status: 'RASCUNHO', version: 1, valor_total: '12000.00' });
    expect(Number(String(second['numero']).slice(-4))).toBe(Number(String(first['numero']).slice(-4)) + 1);

    const [draft] = await schedules(first.id);
    expect(draft?.meses).toHaveLength(12);
    expect(draft?.meses[0]).toEqual({ competencia: '2026-01', valor: '1000.00' });
  });

  it('o rascunho pode ficar incompleto, mas só é enviado quando a soma bate com o total', async () => {
    const draft = await create({ valor_total: '12000.02' });
    expectRefusal(
      await request(sales, 'POST', `/${draft.id}/submeter`, { version: 1 }),
      422,
      'CRONOGRAMA_DIFERENTE_DO_TOTAL',
    );
    const fixed = await ok(request(sales, 'PATCH', `/${draft.id}`, { version: 1, valor_total: '12000' }));
    expect((await submit(fixed)).status).toBe('EM_APROVACAO');
  });

  it('cliente que não existe na empresa é recusado', async () => {
    expectRefusal(
      await request(sales, 'POST', '', contractBody({ cliente_id: randomUUID() })),
      422,
      'CLIENTE_INVALIDO',
    );
  });

  it('a segunda mudança sobre a mesma versão recebe 409', async () => {
    const { id } = await create();
    await ok(request(sales, 'PATCH', `/${id}`, { version: 1, nome: 'Primeira' }));
    expectRefusal(await request(sales, 'PATCH', `/${id}`, { version: 1, nome: 'Segunda' }), 409, 'CONFLITO_VERSAO');
    expect((await open(id))['nome']).toBe('Primeira');
  });

  it('contrato recusado volta a rascunho e pode ser corrigido e reenviado', async () => {
    const { id } = await submit(await create());
    expect((await decide(id, finance, { decisao: 'RECUSAR', motivo: 'Prazo errado' })).statusCode).toBe(200);
    const returned = await open(id);
    expect(returned.status).toBe('RASCUNHO');
    const fixed = await ok(request(sales, 'PATCH', `/${id}`, { version: returned.version, nome: 'Corrigido' }));
    await submit(fixed);
    await approve(id);
    expect((await open(id)).status).toBe('ATIVO');
  });
});

describe('o envio exige o plano de custos', () => {
  it('sem plano, o contrato é recusado e continua em rascunho', async () => {
    const draft = await create();
    expectRefusal(
      await request(sales, 'POST', `/${draft.id}/submeter`, { version: 1 }),
      422,
      'PLANO_CUSTO_AUSENTE',
    );
    expect((await open(draft.id)).status).toBe('RASCUNHO');
  });
});

describe('quem mexeu no contrato não o aprova', () => {
  it('quem alterou o rascunho de outra pessoa é impedido, e um terceiro aprova', async () => {
    const draft = await create();
    const changed = await ok(request(company.admin, 'PATCH', `/${draft.id}`, { version: 1, nome: 'Novo nome' }));
    await submit(changed);
    expect((await decide(draft.id, finance)).statusCode).toBe(200);

    expectRefusal(await decide(draft.id, company.admin), 403, 'AUTOR_NAO_APROVA');
    expect((await open(draft.id)).status).toBe('EM_APROVACAO');

    expect((await decide(draft.id, secondAdmin)).statusCode).toBe(200);
    expect((await open(draft.id)).status).toBe('ATIVO');
  });
});

describe('contrato ativo só muda por aditivo aprovado (R6.3)', () => {
  it('a edição direta é recusada em aprovação e depois de ativo', async () => {
    const sent = await submit(await create());
    const edit = async (): Promise<LightMyRequestResponse> =>
      request(sales, 'PATCH', `/${sent.id}`, { version: (await open(sent.id)).version, valor_total: '1' });
    expectRefusal(await edit(), 409, 'CONTRATO_NAO_EDITAVEL');
    await approve(sent.id);
    expectRefusal(await edit(), 409, 'CONTRATO_NAO_EDITAVEL');
    expect(await open(sent.id)).toMatchObject({ status: 'ATIVO', valor_total: '12000.00' });
  });

  it('o aditivo só vale depois de aprovado, e a versão original continua visível', async () => {
    const contract = await activeContract();
    const original = (await schedules(contract.id))[0];
    const amendment = await ok(
      request(sales, 'POST', `/${contract.id}/aditivos`, amendmentBody(contract.version)),
    );
    expect(await open(contract.id)).toMatchObject({ valor_total: '12000.00', fim_vigencia: '2026-12-31' });

    await approve(amendment.id);
    expect(await open(contract.id)).toMatchObject({ valor_total: '24000.00', fim_vigencia: '2027-06-30' });
    const versions = await schedules(contract.id);
    expect(versions).toHaveLength(2);
    expect(versions[0]).toEqual(original);
    expect(versions[1]).toMatchObject({ versao: 2, status: 'APROVADO', aditivo_id: amendment.id });
    expect(versions[1]?.meses).toHaveLength(18);
  });

  it('o aditivo recusado deixa o contrato como estava', async () => {
    const contract = await activeContract();
    const amendment = await ok(
      request(sales, 'POST', `/${contract.id}/aditivos`, amendmentBody(contract.version)),
    );
    await decide(amendment.id, finance, { decisao: 'RECUSAR', motivo: 'Valor alto' });
    expect(await open(contract.id)).toMatchObject({ status: 'ATIVO', valor_total: '12000.00' });
    const { items } = (await request(sales, 'GET', `/${contract.id}/aditivos`)).json();
    expect(items).toEqual([expect.objectContaining({ id: amendment.id, status: 'RECUSADO' })]);
  });

  it('mudar o passado e abrir dois aditivos juntos são recusados', async () => {
    const { id, version } = await activeContract();
    const past = amendmentBody(version, {
      valor_total: '23400',
      condicoes: [monthly('2026-01', '2026-06', '900'), monthly('2026-07', '2027-06', '1500')],
    });
    expectRefusal(await request(sales, 'POST', `/${id}/aditivos`, past), 422, 'ADITIVO_MUDA_O_PASSADO');
    await ok(request(sales, 'POST', `/${id}/aditivos`, amendmentBody(version)));
    expectRefusal(
      await request(sales, 'POST', `/${id}/aditivos`, amendmentBody(version)),
      409,
      'ADITIVO_PENDENTE',
    );
  });

  it('nem quem administra o banco altera uma versão aprovada', async () => {
    const { id } = await activeContract();
    await expect(
      admin.query('UPDATE cronograma_receita SET valor_total = 1 WHERE contrato_id = $1', [id]),
    ).rejects.toThrow('cronograma aprovado');
    await expect(
      admin.query(
        'DELETE FROM linha_receita WHERE cronograma_id IN (SELECT id FROM cronograma_receita WHERE contrato_id = $1)',
        [id],
      ),
    ).rejects.toThrow('cronograma aprovado');
  });
});

describe('suspender, encerrar e cancelar', () => {
  it('só o Administrador muda o estado, e cada estado permite o que deve', async () => {
    const { id, version } = await activeContract();
    const motivo = 'Pedido do cliente';
    const move = (who: Person, action: string, current: number): Promise<LightMyRequestResponse> =>
      request(who, 'POST', `/${id}/${action}`, { version: current, motivo });

    expect((await move(sales, 'suspender', version)).statusCode).toBe(403);
    expect((await move(company.admin, 'suspender', version)).json().status).toBe('SUSPENSO');
    expectRefusal(await move(company.admin, 'encerrar', version + 1), 409, 'ESTADO_INVALIDO');
    expect((await move(company.admin, 'reativar', version + 1)).json().status).toBe('ATIVO');
    expect((await move(company.admin, 'encerrar', version + 2)).json().status).toBe('ENCERRADO');
  });

  it('cancelar o contrato recusa o aditivo que estava em aprovação', async () => {
    const { id, version } = await activeContract();
    await ok(request(sales, 'POST', `/${id}/aditivos`, amendmentBody(version)));
    await ok(request(company.admin, 'POST', `/${id}/cancelar`, { version, motivo: 'Desistência' }));
    const { items } = (await request(sales, 'GET', `/${id}/aditivos`)).json();
    expect(items[0].status).toBe('RECUSADO');
    expect((await open(id)).status).toBe('CANCELADO');
  });
});

describe('quem alcança cada contrato (R4)', () => {
  it('o gestor vê o próprio contrato, e o gestor de outro contrato recebe 404 (R4.2)', async () => {
    const { id } = await create();
    expect((await request(manager, 'GET', `/${id}`)).statusCode).toBe(200);
    for (const path of [`/${id}`, `/${id}/cronogramas`, `/${id}/aditivos`]) {
      expectRefusal(await request(otherManager, 'GET', path), 404, 'NAO_ENCONTRADO');
    }
    const { items } = (await request(otherManager, 'GET')).json();
    expect(items).toEqual([]);
  });

  it('o gestor não cria aditivo, nem no próprio contrato', async () => {
    const { id, version } = await activeContract();
    expect((await request(manager, 'POST', `/${id}/aditivos`, amendmentBody(version))).statusCode).toBe(403);
  });

  it('quem é de outra empresa recebe 404 ao ler e ao gravar', async () => {
    const { id } = await create();
    const attempts: Array<[Method, string, object?]> = [
      ['GET', `/${id}`],
      ['GET', `/${id}/cronogramas`],
      ['GET', `/${id}/aditivos`],
      ['PATCH', `/${id}`, { version: 1, nome: 'Invasão' }],
      ['POST', `/${id}/submeter`, { version: 1 }],
      ['POST', `/${id}/cancelar`, { version: 1, motivo: 'Invasão' }],
      ['POST', `/${id}/aditivos`, amendmentBody(1)],
    ];
    for (const [method, path, body] of attempts) {
      expectRefusal(await request(other.admin, method, path, body), 404, 'NAO_ENCONTRADO');
    }
    expect(await open(id)).toMatchObject({ version: 1, nome: 'Sustentação fictícia' });
  });
});
