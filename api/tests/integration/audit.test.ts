import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createAuditReader } from '../../src/modules/identity/adapters/outbound/prisma-audit-reader.js';
import { AuditTrail } from '../../src/modules/identity/application/audit-trail.js';
import { createPrismaClient, recordAudit } from '../../src/shared/infrastructure/database.js';
import { Worker, type WorkerOptions } from '../../src/shared/infrastructure/queue.js';
import { ApiClient, type Company } from './api-client.js';

let api: ApiClient;
let admin: pg.Client;
let company: Company;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  company = await api.createCompany();
}, 30_000);

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

const tokenOf = ({ admin: { session } }: Company): string => session.accessToken;

async function chainOf(of: Company) {
  const response = await api.call('GET', '/admin/v1/auditoria/verificar-cadeia', { token: tokenOf(of) });
  expect(response.statusCode).toBe(200);
  return response.json();
}

/** O que só quem administra o banco consegue fazer: desligar o gatilho e mexer nas linhas. */
async function tamper(...updates: Array<[sql: string, values: unknown[]]>): Promise<void> {
  await admin.query('BEGIN');
  try {
    await admin.query('ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_change');
    for (const [sql, values] of updates) await admin.query(sql, values);
    await admin.query('ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_change');
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}

describe('consulta da auditoria (R16.1)', () => {
  it('o auditor vê quem, quando e o que mudou, e outra empresa não vê', async () => {
    const loteId = randomUUID();
    await api.asTenant(company.empresaId, (tx) =>
      recordAudit(
        tx,
        { empresaId: company.empresaId, userId: company.admin.usuarioId },
        {
          action: 'LOTE_APROVADO',
          entity: 'lote_pagamento',
          entityId: loteId,
          before: { status: 'PENDENTE' },
          after: { status: 'APROVADO' },
        },
      ),
    );
    const url = `/admin/v1/auditoria?entidade_id=${loteId}`;
    const auditor = await api.createPerson(company, 'AUDITOR');
    const response = await api.call('GET', url, { token: auditor.session.accessToken });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([
      expect.objectContaining({
        usuario: { id: company.admin.usuarioId, nome: 'Pessoa Fictícia' },
        ocorrido_em: expect.any(String),
        acao: 'LOTE_APROVADO',
        antes: { status: 'PENDENTE' },
        depois: { status: 'APROVADO' },
      }),
    ]);

    const other = await api.createCompany();
    expect((await api.call('GET', url, { token: tokenOf(other) })).json().items).toEqual([]);
  });

  it('as páginas seguem da ação mais nova para a mais antiga, sem repetir', async () => {
    const entidade = `teste_${randomUUID()}`;
    for (const action of ['PRIMEIRA', 'SEGUNDA', 'TERCEIRA']) {
      await api.asTenant(company.empresaId, (tx) =>
        recordAudit(tx, { empresaId: company.empresaId }, { action, entity: entidade }),
      );
    }
    const url = `/admin/v1/auditoria?limit=2&entidade=${entidade}`;
    const actions = (page: { items: Array<{ acao: string }> }) => page.items.map(({ acao }) => acao);
    const first = (await api.call('GET', url, { token: tokenOf(company) })).json();
    expect(actions(first)).toEqual(['TERCEIRA', 'SEGUNDA']);
    const second = await api.call('GET', `${url}&cursor=${first.next_cursor}`, { token: tokenOf(company) });
    expect(actions(second.json())).toEqual(['PRIMEIRA']);
    expect(second.json().next_cursor).toBeNull();
  });
});

describe('verificação da cadeia (R16.3)', () => {
  it('um registro adulterado gera alerta na verificação diária, só na empresa dele', async () => {
    const victim = await api.createCompany();
    expect(await chainOf(victim)).toMatchObject({ integra: true, quebrada_em: null });
    await tamper([`UPDATE audit_log SET action = 'OUTRA' WHERE empresa_id = $1 AND seq = 2`, [victim.empresaId]]);
    expect(await chainOf(victim)).toMatchObject({ integra: false, registros_conferidos: 1, quebrada_em: 2 });

    const alerts: Array<Parameters<WorkerOptions['onError']>[0]> = [];
    const prisma = createPrismaClient(inject('appUrl'), 2);
    const audit = new AuditTrail(createAuditReader(prisma), { publish: () => undefined, warn: async () => undefined });
    const worker = new Worker({
      prisma,
      daily: { verificar: (empresaId) => audit.assertIntact(empresaId) },
      onError: (info) => alerts.push(info),
    });
    await worker.runOnce();
    await prisma.$disconnect();

    const expected = { type: 'verificar', reason: 'AUDITORIA_ADULTERADA' };
    expect(alerts).toContainEqual({ empresaId: victim.empresaId, ...expected });
    expect(alerts).not.toContainEqual({ empresaId: company.empresaId, ...expected });
  });

  it('Administrador e Auditor são avisados por e-mail uma vez por dia, e o Financeiro não', async () => {
    const victim = await api.createCompany();
    const auditor = await api.createPerson(victim, 'AUDITOR');
    const finance = await api.createPerson(victim, 'FINANCEIRO');
    const alertsTo = (email: string) =>
      api.mails.filter(({ to, text }) => to === email && text.includes('registro de auditoria que não confere'));

    expect(await api.checkAudit(victim.empresaId)).toBeNull();
    await tamper([`UPDATE audit_log SET action = 'OUTRA' WHERE empresa_id = $1 AND seq = 2`, [victim.empresaId]]);
    // A segunda vez é a de um Backend que reiniciou no mesmo dia.
    expect(await api.checkAudit(victim.empresaId)).toBe('AUDITORIA_ADULTERADA');
    expect(await api.checkAudit(victim.empresaId)).toBe('AUDITORIA_ADULTERADA');
    await api.runJobs();

    expect(alertsTo(victim.admin.email)).toHaveLength(1);
    expect(alertsTo(auditor.email)).toHaveLength(1);
    expect(alertsTo(finance.email)).toHaveLength(0);
    expect(await api.metrics()).toContain(`supply_auditoria_integra{empresa_id="${victim.empresaId}"} 0`);
  });

  it('uma cadeia refeita difere do hash que as medidas publicaram, mesmo com registros novos depois', async () => {
    const victim = await api.createCompany();
    await api.checkAudit(victim.empresaId);
    const sample = new RegExp(`supply_auditoria_registros{empresa_id="${victim.empresaId}",hash="(\\w+)"} (\\d+)`);
    const [, hash, count] = sample.exec(await api.metrics()) ?? [];
    await api.asTenant(victim.empresaId, (tx) =>
      recordAudit(tx, { empresaId: victim.empresaId }, { action: 'DEPOIS', entity: 'teste' }),
    );
    const upToPublished = async () =>
      (
        await api.call('GET', `/admin/v1/auditoria/verificar-cadeia?ate_registro=${count}`, {
          token: tokenOf(victim),
        })
      ).json();
    expect(await upToPublished()).toMatchObject({ registros_conferidos: Number(count), ultimo_hash: hash });

    const at = 'a.empresa_id = $1 AND a.seq = $2';
    await tamper(
      [`UPDATE audit_log a SET action = 'OUTRA' WHERE ${at}`, [victim.empresaId, count]],
      [`UPDATE audit_log a SET hash = audit_log_hash(a) WHERE ${at}`, [victim.empresaId, count]],
      [
        `UPDATE audit_log a SET prev_hash = p.hash FROM audit_log p
          WHERE a.empresa_id = $1 AND p.empresa_id = $1 AND p.seq = $2 AND a.seq = p.seq + 1`,
        [victim.empresaId, count],
      ],
      [`UPDATE audit_log a SET hash = audit_log_hash(a) WHERE a.empresa_id = $1 AND a.seq > $2`, [victim.empresaId, count]],
    );
    expect(await chainOf(victim)).toMatchObject({ integra: true });
    expect((await upToPublished()).ultimo_hash).not.toBe(hash);
  });

  it('uma cadeia refeita parece íntegra, mas difere do hash guardado antes', async () => {
    const victim = await api.createCompany();
    const published = await chainOf(victim);
    const last = 'a.empresa_id = $1 AND a.seq = (SELECT max(seq) FROM audit_log WHERE empresa_id = $1)';
    await tamper(
      [`UPDATE audit_log a SET action = 'OUTRA' WHERE ${last}`, [victim.empresaId]],
      [`UPDATE audit_log a SET hash = audit_log_hash(a) WHERE ${last}`, [victim.empresaId]],
    );
    const rebuilt = await chainOf(victim);
    expect(rebuilt).toMatchObject({ integra: true, registros_conferidos: published.registros_conferidos });
    expect(rebuilt.ultimo_hash).not.toBe(published.ultimo_hash);
  });
});
