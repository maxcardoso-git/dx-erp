import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { ApiClient, newCnpj, type Company, type Person } from './api-client.js';

interface Revision {
  id: string;
  status: string;
  variacao_pontos: string;
  margem_anterior: string;
  margem_nova: string;
}
interface Overview {
  version: number;
  meses: Array<{ competencia: string; fechado: boolean; valores: { receita_bruta: string; custos: string } }>;
  revisoes: Revision[];
}

let api: ApiClient;
let admin: pg.Client;
let company: Company;
let other: Company;
let sales: Person;
let finance: Person;
let auditor: Person;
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
  auditor = await api.createPerson(company, 'AUDITOR');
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
}, 60_000);

// O mês fechado vale para a empresa toda: sem isto, um teste mudaria o outro.
afterEach(async () => {
  await admin.query('DELETE FROM periodo_contabil WHERE empresa_id = $1', [company.empresaId]);
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

async function ok<T = { id: string; version: number; status: string }>(
  pending: Promise<LightMyRequestResponse>,
): Promise<T> {
  const response = await pending;
  if (response.statusCode >= 300) throw new Error(response.body);
  return response.json();
}

const register = async (path: string, body: object): Promise<string> =>
  (await ok(api.call('POST', `/admin/v1${path}`, { token: company.admin.session.accessToken, body }))).id;

function request(who: Person, method: 'GET' | 'POST' | 'PUT', path: string, body?: object) {
  return api.call(method, `/app/v1/contratos${path}`, { token: who.session.accessToken, ...(body && { body }) });
}

function expectRefusal(response: LightMyRequestResponse, status: number, code: string): void {
  expect({ status: response.statusCode, code: response.json().code }).toEqual({ status, code });
}

async function decide(documentoId: string, who: Person, decisao = 'APROVAR'): Promise<LightMyRequestResponse> {
  const { rows } = await admin.query(
    "SELECT id, version FROM solicitacao_aprovacao WHERE documento_id = $1 AND status = 'PENDENTE'",
    [documentoId],
  );
  const response = await api.call('POST', `/app/v1/aprovacoes/${rows[0].id}/decidir`, {
    token: who.session.accessToken,
    body: { decisao, version: rows[0].version, ...(decisao !== 'APROVAR' && { motivo: 'Rever' }) },
  });
  await api.runJobs();
  return response;
}

/** Contrato ativo de três meses de R$ 10.000,00, com custo de R$ 6.000,00 em cada um: margem de 40%. */
async function activeContract() {
  const { id } = await ok(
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
      condicoes: [{ tipo: 'MENSALIDADE', valor: '10000', competencia_inicio: '2026-01', competencia_fim: '2026-03' }],
    }),
  );
  const meses = ['2026-01', '2026-02', '2026-03'].map((competencia) => ({ competencia, valor: '6000' }));
  const plan = await ok<{ version: number; items: Array<{ itens: Array<{ id: string }> }> }>(
    request(sales, 'PUT', `/${id}/custos`, {
      version: 1,
      itens: [{ tipo: 'MAO_DE_OBRA', descricao: 'Equipe', meses }],
    }),
  );
  await ok(request(sales, 'POST', `/${id}/submeter`, { version: plan.version }));
  await ok(decide(id, finance));
  await ok(decide(id, company.admin));
  const { version } = await overview(id);
  return { id, version, itemId: plan.items[0]?.itens[0]?.id ?? '' };
}

const overview = (id: string, who = manager): Promise<Overview> => ok(request(who, 'GET', `/${id}/previsoes`));
const revise = (id: string, version: number, ajustes: object[], who = manager) =>
  request(who, 'POST', `/${id}/previsoes`, { version, ajustes });
const costIn = (itemId: string, valor: string, changes: object = {}) => ({
  item_id: itemId,
  competencia: '2026-03',
  valor,
  motivo: 'Equipe maior',
  ...changes,
});
const marginOf = async (id: string): Promise<{ original: string; atual: string }> => {
  const { original, atual } = await ok<Record<'original' | 'atual', { total: { margem: string } }>>(
    request(manager, 'GET', `/${id}/margem`),
  );
  return { original: original.total.margem, atual: atual.total.margem };
};
const levelsOf = async (documentoId: string): Promise<number> => {
  const { rows } = await admin.query('SELECT niveis FROM solicitacao_aprovacao WHERE documento_id = $1', [
    documentoId,
  ]);
  return rows[0].niveis.length;
};
const closeMonth = (competencia: string) =>
  admin.query(
    `INSERT INTO periodo_contabil (empresa_id, competencia, status) VALUES ($1, $2, 'FECHADO')
     ON CONFLICT (empresa_id, competencia) DO UPDATE SET status = 'FECHADO'`,
    [company.empresaId, competencia],
  );

describe('revisão mensal da previsão (R14)', () => {
  it('mês fechado mostra o realizado e recusa ajuste (R14.1)', async () => {
    const { id, version, itemId } = await activeContract();
    await closeMonth('2026-01');
    await admin.query(
      `INSERT INTO margem_contrato (empresa_id, contrato_id, cenario, competencia, receita_bruta, impostos, custos)
       VALUES ($1, $2, 'REALIZADO', '2026-01', 9000, 0, 7000)`,
      [company.empresaId, id],
    );
    const { meses } = await overview(id);
    expect(meses.map(({ competencia, fechado, valores }) => [competencia, fechado, valores.custos])).toEqual([
      ['2026-01', true, '7000.00'],
      ['2026-02', false, '6000.00'],
      ['2026-03', false, '6000.00'],
    ]);
    const closed = costIn(itemId, '1', { competencia: '2026-01' });
    expectRefusal(await revise(id, version, [closed]), 422, 'PERIODO_FECHADO');

    // Sem ajustes, a revisão aprovada passa a valer com o realizado do mês que fechou.
    const revision = await ok<Revision>(revise(id, version, []));
    await ok(decide(revision.id, finance));
    await ok(decide(revision.id, company.admin));
    expect(await marginOf(id)).toEqual({ original: '12000.00', atual: '10000.00' });
    expect(await api.checkMargins(company.empresaId)).toBeNull();
  });

  it('ajuste sem motivo é recusado, e nada fica gravado (R14.2)', async () => {
    const { id, version, itemId } = await activeContract();
    for (const motivo of [undefined, null, '   ']) {
      expectRefusal(await revise(id, version, [costIn(itemId, '1', { motivo })]), 422, 'MOTIVO_OBRIGATORIO');
    }
    expect(await overview(id)).toMatchObject({ version, revisoes: [] });
  });

  it('só a previsão aprovada passa a valer na margem do contrato (R14.3)', async () => {
    const { id, version, itemId } = await activeContract();
    const revenue = { competencia: '2026-02', valor: '12000', motivo: 'Escopo extra' };
    const revision = await ok<Revision>(revise(id, version, [revenue, costIn(itemId, '6500.50')]));
    expect(revision).toMatchObject({ status: 'EM_APROVACAO', margem_anterior: '0.4000', margem_nova: '0.4219' });
    expect(await marginOf(id)).toEqual({ original: '12000.00', atual: '12000.00' });

    await ok(decide(revision.id, finance));
    expect((await marginOf(id)).atual).toBe('12000.00');
    await ok(decide(revision.id, company.admin));
    expect(await marginOf(id)).toEqual({ original: '12000.00', atual: '13499.50' });
    expect((await overview(id)).revisoes).toMatchObject([{ id: revision.id, status: 'APROVADO' }]);
    expect(await api.checkMargins(company.empresaId)).toBeNull();
  });

  it('variação de 2 pontos pede um nível, e acima disso, dois (R14.4)', async () => {
    // 2 pontos de R$ 30.000,00 são R$ 600,00.
    for (const [valor, points, levels] of [
      ['6600', '2.00', 1],
      ['6600.01', '2.01', 2],
      ['5400', '2.00', 1],
    ] as const) {
      const { id, version, itemId } = await activeContract();
      const revision = await ok<Revision>(revise(id, version, [costIn(itemId, valor)]));
      expect(revision.variacao_pontos).toBe(points);
      expect(await levelsOf(revision.id)).toBe(levels);
    }
  }, 60_000);

  it('recusada, a previsão anterior segue valendo e o contrato aceita outra', async () => {
    const { id, version, itemId } = await activeContract();
    const refused = await ok<Revision>(revise(id, version, [costIn(itemId, '6100')]));
    await ok(decide(refused.id, finance, 'RECUSAR'));
    expect((await marginOf(id)).atual).toBe('12000.00');
    const next = await overview(id);
    expect(next.revisoes).toMatchObject([{ status: 'RECUSADO' }]);
    await ok(revise(id, next.version, [costIn(itemId, '6200')]));
  });

  it('mês que fecha durante a aprovação derruba a revisão que o ajustava', async () => {
    const { id, version, itemId } = await activeContract();
    const revision = await ok<Revision>(revise(id, version, [costIn(itemId, '6100')]));
    await closeMonth('2026-03');
    await ok(decide(revision.id, finance));
    expect((await overview(id)).revisoes).toMatchObject([{ status: 'RECUSADO' }]);
    expect((await marginOf(id)).atual).toBe('12000.00');
  });
});

describe('quem revisa, e quando', () => {
  it('só o gestor do contrato e o Administrador revisam, e ninguém aprova a própria revisão', async () => {
    const { id, version, itemId } = await activeContract();
    const change = [costIn(itemId, '9000')];
    expectRefusal(await revise(id, version, change, otherManager), 404, 'NAO_ENCONTRADO');
    expectRefusal(await revise(id, version, change, other.admin), 404, 'NAO_ENCONTRADO');
    expectRefusal(await request(other.admin, 'GET', `/${id}/previsoes`), 404, 'NAO_ENCONTRADO');
    for (const who of [sales, finance, auditor]) {
      expect((await revise(id, version, change, who)).statusCode).toBe(403);
    }
    expect((await overview(id, auditor)).revisoes).toEqual([]);

    const revision = await ok<Revision>(revise(id, version, change, company.admin));
    await ok(decide(revision.id, finance));
    expectRefusal(await decide(revision.id, company.admin), 403, 'AUTOR_NAO_APROVA');
  });

  it('uma mudança por vez: a segunda revisão, o aditivo e a versão antiga recebem 409', async () => {
    const { id, version, itemId } = await activeContract();
    const revision = await ok<Revision>(revise(id, version, [costIn(itemId, '6100')]));
    expectRefusal(await revise(id, version, []), 409, 'PREVISAO_PENDENTE');
    const amendment = {
      version,
      descricao: 'Mais um mês',
      vigente_desde: '2026-03-01',
      valor_total: '30000',
      fim_vigencia: '2026-03-31',
      condicoes: [{ tipo: 'MENSALIDADE', valor: '10000', competencia_inicio: '2026-01', competencia_fim: '2026-03' }],
    };
    expectRefusal(await request(sales, 'POST', `/${id}/aditivos`, amendment), 409, 'PREVISAO_PENDENTE');

    await ok(decide(revision.id, finance));
    expectRefusal(await revise(id, version, []), 409, 'CONFLITO_VERSAO');

    // O contrário também: com um aditivo em aprovação, a previsão espera.
    const current = (await overview(id)).version;
    await ok(request(sales, 'POST', `/${id}/aditivos`, { ...amendment, version: current }));
    expectRefusal(await revise(id, (await overview(id)).version, []), 409, 'ADITIVO_PENDENTE');
  });

  it('a revisão aprovada não muda nem por quem administra o banco', async () => {
    const { id, version } = await activeContract();
    const revision = await ok<Revision>(revise(id, version, []));
    await ok(decide(revision.id, finance));
    await expect(
      admin.query("UPDATE previsao SET margem_nova = 1 WHERE id = $1", [revision.id]),
    ).rejects.toThrow('previsão aprovada');
  });
});
