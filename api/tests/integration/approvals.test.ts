import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Submission } from '../../src/modules/approvals/application/ports/approvals.js';
import { DOCUMENT_TYPES } from '../../src/modules/approvals/domain/approval.js';
import { ApiClient, type Company, type Person } from './api-client.js';

const HOUR_MS = 60 * 60 * 1000;
const HASH = 'a'.repeat(64);
const OTHER_HASH = 'b'.repeat(64);

let api: ApiClient;
let admin: pg.Client;
let company: Company;
let other: Company;
let creator: Person;
let finance: Person;
let manager: Person;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  company = await api.createCompany();
  other = await api.createCompany();
  creator = await api.createPerson(company, 'FINANCEIRO');
  finance = await api.createPerson(company, 'FINANCEIRO');
  manager = await api.createPerson(company, 'GESTOR_CONTRATO');
  // Até R$ 5.000, um nível. Acima, o Administrador também decide.
  for (const tipo_documento of ['LOTE_PAGAMENTO', 'TITULO', 'CONTRATO']) {
    await createRule({ tipo_documento, faixa_min: '0', faixa_max: '5000', niveis: [FINANCE_LEVEL] });
    await createRule({ tipo_documento, faixa_min: '5000.01', niveis: [FINANCE_LEVEL, ADMIN_LEVEL] });
  }
}, 60_000);

afterEach(() => {
  api.ahead = 0;
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

const FINANCE_LEVEL = { aprovadores: ['FINANCEIRO'] };
const ADMIN_LEVEL = { aprovadores: ['ADMINISTRADOR'] };

function rules(method: 'POST' | 'PUT', path: string, body: object, who = company): Promise<LightMyRequestResponse> {
  return api.call(method, `/admin/v1/alcadas${path}`, { token: who.admin.session.accessToken, body });
}

async function createRule(body: object): Promise<{ id: string }> {
  const response = await rules('POST', '', body);
  if (response.statusCode !== 201) throw new Error(response.body);
  return response.json();
}

function expectRefusal(response: LightMyRequestResponse, status: number, code: string): void {
  expect({ status: response.statusCode, code: response.json().code }).toEqual({ status, code });
  expect(response.json().title).toEqual(expect.any(String));
}

/** Os documentos ainda não existem: o teste envia como o módulo dono deles vai enviar. */
async function submit(changes: Partial<Submission> = {}): Promise<Submission & { id: string }> {
  const submission: Submission = {
    tipoDocumento: 'LOTE_PAGAMENTO',
    documentoId: randomUUID(),
    valor: '1200.00',
    conteudoHash: HASH,
    contratoId: null,
    autorId: creator.usuarioId,
    ...changes,
  };
  const { empresaId } = company;
  await api.asTenant(empresaId, (tx) =>
    api.approvals.submit(tx, { empresaId, userId: creator.usuarioId }, submission),
  );
  const { rows } = await admin.query(
    "SELECT id FROM solicitacao_aprovacao WHERE documento_id = $1 AND status = 'PENDENTE'",
    [submission.documentoId],
  );
  return { ...submission, id: rows[0].id };
}

function isApproved(document: Submission, conteudoHash = HASH): Promise<boolean> {
  const { empresaId } = company;
  return api.asTenant(empresaId, (tx) => api.approvals.isApproved(tx, { empresaId }, document, conteudoHash));
}

function decide(id: string, who: Person, body: object = {}): Promise<LightMyRequestResponse> {
  return api.call('POST', `/app/v1/aprovacoes/${id}/decidir`, {
    token: who.session.accessToken,
    body: { decisao: 'APROVAR', version: 1, ...body },
  });
}

async function pendingOf(who: Person): Promise<string[]> {
  const response = await api.call('GET', '/app/v1/aprovacoes/pendentes?limit=200', {
    token: who.session.accessToken,
  });
  return response.json().items.map((item: { id: string }) => item.id);
}

describe('quem criou não aprova (R8.1)', () => {
  it('o criador que chama a API direto é impedido com o motivo, e outra pessoa aprova', async () => {
    const batch = await submit();
    const refused = await decide(batch.id, creator);
    expectRefusal(refused, 403, 'AUTOR_NAO_APROVA');
    expect(refused.body).toContain('Quem criou, alterou ou enviou');
    expect(await isApproved(batch)).toBe(false);

    const approved = await decide(batch.id, finance);
    expect(approved.json()).toMatchObject({ status: 'APROVADA', version: 2 });
    expect(await isApproved(batch)).toBe(true);
  });

  it('quem criou é impedido mesmo quando outra pessoa envia', async () => {
    const batch = await submit({ autorId: finance.usuarioId });
    expectRefusal(await decide(batch.id, finance), 403, 'AUTOR_NAO_APROVA');
  });

  it('quem não consta no nível e quem é de outra empresa recebem 404', async () => {
    const { id } = await submit();
    expectRefusal(await decide(id, manager), 404, 'NAO_ENCONTRADO');
    expectRefusal(await decide(id, other.admin), 404, 'NAO_ENCONTRADO');
  });

  it('duas decisões juntas valem uma só', async () => {
    const { id } = await submit();
    const third = await api.createPerson(company, 'FINANCEIRO');
    const answers = await Promise.all([decide(id, finance), decide(id, third)]);
    expect(answers.map(({ statusCode }) => statusCode).toSorted()).toEqual([200, 409]);
  });
});

describe('pendências (R8.2)', () => {
  it('contrato, título e lote aparecem em uma só lista, só para quem pode decidir', async () => {
    const sent: string[] = [];
    for (const tipoDocumento of ['CONTRATO', 'TITULO', 'LOTE_PAGAMENTO'] as const) {
      sent.push((await submit({ tipoDocumento })).id);
    }
    expect(await pendingOf(finance)).toEqual(expect.arrayContaining(sent));
    for (const person of [creator, manager, other.admin]) {
      const ids = await pendingOf(person);
      expect(ids.filter((id) => sent.includes(id))).toEqual([]);
    }
    await decide(sent[0] ?? '', finance);
    expect(await pendingOf(finance)).not.toContain(sent[0]);
  });
});

describe('valor e níveis', () => {
  it('acima da faixa, falta a decisão do Administrador', async () => {
    const batch = await submit({ valor: '5000.01' });
    expect((await decide(batch.id, finance)).json()).toMatchObject({ status: 'PENDENTE', nivel_atual: 2 });
    expect(await isApproved(batch)).toBe(false);
    expect((await decide(batch.id, company.admin, { version: 2 })).json().status).toBe('APROVADA');
    expect(await isApproved(batch)).toBe(true);
  });

  it('mudar a alçada não muda um pedido já aberto', async () => {
    const level = { tipo_documento: 'COMPRA', faixa_min: '0' };
    const { id } = await createRule({ ...level, niveis: [FINANCE_LEVEL, ADMIN_LEVEL] });
    const purchase = await submit({ tipoDocumento: 'COMPRA' });
    expect((await rules('PUT', `/${id}`, { ...level, niveis: [FINANCE_LEVEL] })).statusCode).toBe(200);
    expect((await decide(purchase.id, finance)).json()).toMatchObject({ status: 'PENDENTE', total_niveis: 2 });
  });

  it('sem alçada para o documento, o envio é recusado', async () => {
    await expect(submit({ tipoDocumento: 'PREVISAO' })).rejects.toMatchObject({ code: 'ALCADA_NAO_CONFIGURADA' });
  });

  it('faixa sobreposta e alçada de outra empresa são recusadas', async () => {
    const body = { tipo_documento: 'ADITIVO', faixa_min: '0', faixa_max: '100', niveis: [FINANCE_LEVEL] };
    const { id } = await createRule(body);
    expectRefusal(await rules('POST', '', { ...body, faixa_min: '100' }), 409, 'FAIXA_SOBREPOSTA');
    expectRefusal(await rules('PUT', `/${id}`, body, other), 404, 'NAO_ENCONTRADO');
  });
});

it('a alçada provisória cobre todo documento: até R$ 5.000,00 e acima, com 48 horas', async () => {
  const created = await api.createCompany({ alcadaProvisoria: true });
  const response = await api.call('GET', '/admin/v1/alcadas', { token: created.admin.session.accessToken });
  const items: Array<{ tipo_documento: string }> = response.json().items;
  const rulesOf = (type: string) => items.filter((item) => item.tipo_documento === type);
  // Na previsão a faixa é em pontos de margem, e não em reais (R14).
  expect(rulesOf('PREVISAO')).toMatchObject([
    { faixa_min: '0.00', faixa_max: '2.00', niveis: [FINANCE_LEVEL], prazo_horas: 48 },
    { faixa_min: '2.01', faixa_max: null, niveis: [FINANCE_LEVEL, ADMIN_LEVEL], prazo_horas: 48 },
  ]);
  for (const type of DOCUMENT_TYPES.filter((document) => document !== 'PREVISAO')) {
    expect(rulesOf(type), type).toMatchObject([
      { faixa_min: '0.00', faixa_max: '5000.00', niveis: [FINANCE_LEVEL], prazo_horas: 48 },
      { faixa_min: '5000.01', faixa_max: null, niveis: [FINANCE_LEVEL, ADMIN_LEVEL], prazo_horas: 48 },
    ]);
  }
});

describe('mudança do conteúdo', () => {
  it('anula a aprovação dada e o pedido ainda pendente', async () => {
    const { empresaId } = company;
    for (const approve of [true, false]) {
      const batch = await submit();
      if (approve) await decide(batch.id, finance);
      await api.asTenant(empresaId, (tx) => api.approvals.annul(tx, { empresaId }, batch));
      expect(await isApproved(batch)).toBe(false);
      expectRefusal(await decide(batch.id, finance, { version: approve ? 3 : 2 }), 409, 'APROVACAO_ENCERRADA');
    }
  });

  it('a aprovação não vale para um conteúdo diferente do aprovado', async () => {
    const batch = await submit();
    await decide(batch.id, finance);
    expect(await isApproved(batch, OTHER_HASH)).toBe(false);
  });

  it('enviar de novo substitui o pedido anterior', async () => {
    const first = await submit();
    const second = await submit({ documentoId: first.documentoId, conteudoHash: OTHER_HASH });
    expectRefusal(await decide(first.id, finance, { version: 2 }), 409, 'APROVACAO_ENCERRADA');
    await decide(second.id, finance);
    expect(await isApproved(second, OTHER_HASH)).toBe(true);
  });

  it('decidir sobre uma versão antiga é recusado', async () => {
    const { id } = await submit();
    expectRefusal(await decide(id, finance, { version: 9 }), 409, 'CONFLITO_VERSAO');
  });
});

describe('prazo vencido (R8.3)', () => {
  /** Enviado há 49 horas: o prazo de 48 horas já passou. */
  async function submitLate(changes: Partial<Submission> = {}): Promise<Submission & { id: string }> {
    api.ahead = -49 * HOUR_MS;
    const sent = await submit(changes);
    api.ahead = 0;
    api.mails.length = 0;
    return sent;
  }

  const noticesTo = ({ email }: Person): number =>
    api.mails.filter(({ to, text }) => to === email && text.includes('prazo')).length;

  it('o pedido sobe de nível, e quem decide agora é avisado uma vez', async () => {
    const { id } = await submitLate({ valor: '9000.00' });
    await api.runJobs();
    await api.runJobs();
    expect(await pendingOf(finance)).not.toContain(id);
    expect(await pendingOf(company.admin)).toContain(id);
    expect(noticesTo(company.admin)).toBe(1);
    expect(noticesTo(finance)).toBe(0);
  });

  it('no último nível, o pedido continua nele e o aprovador é avisado, menos quem criou', async () => {
    const { id } = await submitLate();
    await api.runJobs();
    expect(await pendingOf(finance)).toContain(id);
    expect(noticesTo(finance)).toBe(1);
    expect(noticesTo(creator)).toBe(0);
  });

  it('pedido decidido antes da conferência não muda nem avisa', async () => {
    const batch = await submitLate();
    await decide(batch.id, finance);
    await api.runJobs();
    expect(await isApproved(batch)).toBe(true);
    expect(noticesTo(finance)).toBe(0);
  });
});

it('a auditoria guarda quem decidiu e o que mudou', async () => {
  const { id } = await submit();
  await decide(id, finance);
  const { rows } = await admin.query(
    `SELECT action, user_id, before->>'status' AS antes, after->>'status' AS depois
       FROM audit_log WHERE entity_id = $1 ORDER BY seq`,
    [id],
  );
  expect(rows).toEqual([
    { action: 'APROVACAO_SOLICITADA', user_id: creator.usuarioId, antes: null, depois: 'PENDENTE' },
    { action: 'APROVACAO_DECIDIDA', user_id: finance.usuarioId, antes: 'PENDENTE', depois: 'APROVADA' },
  ]);
});
