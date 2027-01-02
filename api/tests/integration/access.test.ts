import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { createApp } from '../../src/bootstrap/app.js';
import { composeIdentity } from '../../src/bootstrap/identity.js';
import { composeApprovals } from '../../src/bootstrap/approvals.js';
import { composeBilling } from '../../src/bootstrap/billing.js';
import { composeContracts } from '../../src/bootstrap/contracts.js';
import { composeDocuments } from '../../src/bootstrap/documents.js';
import { composePayments } from '../../src/bootstrap/payables.js';
import { composeRegistries } from '../../src/bootstrap/registries.js';
import { simulatedCnpjLookup } from '../../src/modules/parties/adapters/outbound/cnpj-lookup.js';
import { simulatedPaymentBank } from '../../src/modules/payables/adapters/outbound/payment-bank.js';
import { createPrismaClient } from '../../src/shared/infrastructure/database.js';
import { Metrics } from '../../src/shared/infrastructure/metrics.js';
import { ApiClient, PASSWORD, sessionOf, type Company } from './api-client.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let api: ApiClient;
let admin: pg.Client;
let company: Company;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  company = await api.createCompany();
}, 30_000);

afterEach(() => {
  api.ahead = 0;
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

async function auditActions(usuarioId: string): Promise<string[]> {
  const { rows } = await admin.query('SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY seq', [usuarioId]);
  return rows.map(({ action }) => action);
}

describe('segundo fator (R3.1)', () => {
  it.each(['ADMINISTRADOR', 'FINANCEIRO', 'AUDITOR'] as const)(
    '%s com a senha certa e sem código não recebe sessão',
    async (perfil) => {
      const email = await api.invite(company, perfil);
      await api.accept(await api.inviteFor(email));

      const first = await api.login(email);
      expect(first.json()).toEqual({ status: 'configurar_segundo_fator', token_configuracao: expect.any(String) });
      expect(first.cookies).toEqual([]);

      const { token_configuracao } = first.json();
      const setup = await api.call('POST', '/auth/v1/2fa/setup', { body: { token_configuracao } });
      const confirm = await api.call('POST', '/auth/v1/2fa/confirm', {
        body: { token_configuracao, codigo: api.code(setup.json().segredo) },
      });
      expect(confirm.json().codigos_recuperacao).toHaveLength(10);

      const second = await api.login(email);
      expect(second.statusCode).toBe(401);
      expect(second.json().code).toBe('TOTP_OBRIGATORIO');
      expect(second.cookies).toEqual([]);
    },
  );

  it('o token de configuração não abre o sistema', async () => {
    const email = await api.invite(company, 'FINANCEIRO');
    await api.accept(await api.inviteFor(email));
    const { token_configuracao } = (await api.login(email)).json();
    const response = await api.call('GET', '/auth/v1/me', { token: token_configuracao });
    expect(response.statusCode).toBe(401);
  });

  it('o código entra uma só vez, e o de recuperação também', async () => {
    const email = await api.invite(company, 'FINANCEIRO');
    await api.accept(await api.inviteFor(email));
    const { token_configuracao } = (await api.login(email)).json();
    const setup = await api.call('POST', '/auth/v1/2fa/setup', { body: { token_configuracao } });
    const { segredo } = setup.json();
    const confirm = await api.call('POST', '/auth/v1/2fa/confirm', {
      body: { token_configuracao, codigo: api.code(segredo) },
    });
    const [recovery] = confirm.json().codigos_recuperacao;

    api.ahead = MINUTE;
    const code = api.code(segredo);
    expect((await api.login(email, PASSWORD, code)).statusCode).toBe(200);
    expect((await api.login(email, PASSWORD, code)).statusCode).toBe(401);
    expect((await api.login(email, PASSWORD, recovery)).statusCode).toBe(200);
    expect((await api.login(email, PASSWORD, recovery)).statusCode).toBe(401);
  });

  it('o segredo não fica legível no banco', async () => {
    const { rows } = await admin.query('SELECT totp_segredo FROM usuario WHERE id = $1', [company.admin.usuarioId]);
    expect(rows[0].totp_segredo).not.toContain(company.admin.segredo);
  });
});

describe('bloqueio (R3.2)', () => {
  it('cinco senhas erradas bloqueiam por 15 minutos, mesmo com a senha certa depois', async () => {
    const { email, usuarioId } = await api.createPerson(company, 'COMERCIAL');
    for (let attempt = 0; attempt < 5; attempt += 1) await api.login(email, 'senha errada');
    expect((await api.login(email)).statusCode).toBe(401);
    expect(await auditActions(usuarioId)).toContain('CONTA_BLOQUEADA');

    api.ahead = 14 * MINUTE;
    expect((await api.login(email)).statusCode).toBe(401);
    api.ahead = 16 * MINUTE;
    expect((await api.login(email)).statusCode).toBe(200);
  });

  it('palpites simultâneos também contam', async () => {
    const { email } = await api.createPerson(company, 'COMERCIAL');
    await Promise.all(Array.from({ length: 5 }, () => api.login(email, 'senha errada')));
    expect((await api.login(email)).statusCode).toBe(401);
  });

  it('a resposta é a mesma para senha errada, conta bloqueada e e-mail inexistente', async () => {
    const { email } = await api.createPerson(company, 'COMERCIAL');
    const answer = async (who: string, senha?: string): Promise<unknown> => {
      const response = await api.login(who, senha);
      const { trace_id: _trace, ...body } = response.json();
      return { status: response.statusCode, ...body };
    };
    const wrong = await answer(email, 'senha errada');
    for (let attempt = 0; attempt < 4; attempt += 1) await api.login(email, 'senha errada');
    expect(await answer(email)).toEqual(wrong);
    expect(await answer('ninguem@empresa.test')).toEqual(wrong);
  });
});

describe('convite (R3.3)', () => {
  it('convite usado é recusado, mesmo em dois envios juntos', async () => {
    const invite = await api.inviteFor(await api.invite(company, 'COMERCIAL'));
    const answers = await Promise.all([api.accept(invite), api.accept(invite)]);
    expect(answers.map(({ statusCode }) => statusCode).toSorted()).toEqual([200, 422]);
    expect((await api.accept(invite)).json().code).toBe('CONVITE_EXPIRADO');
  });

  it('convite com mais de 72 horas é recusado', async () => {
    const invite = await api.inviteFor(await api.invite(company, 'COMERCIAL'));
    api.ahead = 72 * HOUR + MINUTE;
    expect((await api.accept(invite)).json().code).toBe('CONVITE_EXPIRADO');
    api.ahead = 71 * HOUR;
    expect((await api.accept(invite)).statusCode).toBe(200);
  });

  it('convite trocado por outro e convite inventado são recusados', async () => {
    const email = await api.invite(company, 'COMERCIAL');
    const first = await api.inviteFor(email);
    const token = company.admin.session.accessToken;
    const { rows } = await admin.query('SELECT id FROM usuario WHERE email = $1', [email]);
    await api.call('POST', `/admin/v1/usuarios/${rows[0].id}/reenviar-convite`, { token });
    expect((await api.accept(first)).json().code).toBe('CONVITE_EXPIRADO');
    expect((await api.accept(`${first.split('.')[0]}.inventado`)).json().code).toBe('CONVITE_EXPIRADO');
    expect((await api.accept(await api.inviteFor(email))).statusCode).toBe(200);
  });
});

describe('sessões', () => {
  it('um token já trocado derruba a sessão inteira e fica na auditoria', async () => {
    const { session, usuarioId } = await api.createPerson(company, 'COMERCIAL');
    const renewed = sessionOf(await api.refresh(session.refreshToken));
    expect((await api.refresh(session.refreshToken)).statusCode).toBe(401);
    expect((await api.refresh(renewed.refreshToken)).statusCode).toBe(401);
    expect((await api.call('GET', '/auth/v1/me', { token: renewed.accessToken })).statusCode).toBe(401);
    expect(await auditActions(usuarioId)).toContain('TOKEN_REUTILIZADO');
  });

  it('renovar não prolonga a sessão além de 12 horas', async () => {
    const { session } = await api.createPerson(company, 'COMERCIAL');
    api.ahead = 11 * HOUR;
    const renewed = sessionOf(await api.refresh(session.refreshToken));
    api.ahead = 12 * HOUR + MINUTE;
    expect((await api.refresh(renewed.refreshToken)).statusCode).toBe(401);
  });

  it('sair encerra a sessão, e outro site não consegue renová-la', async () => {
    const { session } = await api.createPerson(company, 'COMERCIAL');
    const cookie = `__Secure-rt=${session.refreshToken}`;
    const forged = await api.call('POST', '/auth/v1/refresh', { headers: { cookie } });
    expect(forged.statusCode).toBe(403);
    await api.call('POST', '/auth/v1/logout', { headers: { cookie, 'x-csrf': '1' } });
    expect((await api.call('GET', '/auth/v1/me', { token: session.accessToken })).statusCode).toBe(401);
    expect((await api.refresh(session.refreshToken)).statusCode).toBe(401);
  });

  it('bloquear a pessoa ou trocar o perfil dela vale na hora', async () => {
    const token = company.admin.session.accessToken;
    const blocked = await api.createPerson(company, 'COMERCIAL');
    await api.call('POST', `/admin/v1/usuarios/${blocked.usuarioId}/bloquear`, { token });
    const me = await api.call('GET', '/auth/v1/me', { token: blocked.session.accessToken });
    expect(me.statusCode).toBe(401);

    const auditor = await api.createPerson(company, 'AUDITOR');
    const { items } = (await api.call('GET', '/admin/v1/perfis', { token })).json();
    const commercial = items.find((item: { nome: string }) => item.nome === 'Comercial');
    await api.call('PATCH', `/admin/v1/usuarios/${auditor.usuarioId}`, {
      token,
      body: { perfis: [{ perfil_id: commercial.id }] },
    });
    const list = await api.call('GET', '/admin/v1/usuarios', { token: auditor.session.accessToken });
    expect(list.statusCode).toBe(401);
  });
});

describe('isolamento e alcance (R4)', () => {
  it('o administrador da empresa A recebe 404 para a pessoa da empresa B', async () => {
    const other = await api.createCompany();
    const token = company.admin.session.accessToken;
    const url = `/admin/v1/usuarios/${other.admin.usuarioId}`;
    expect((await api.call('GET', url, { token })).statusCode).toBe(404);
    expect((await api.call('GET', `${url}/sessoes`, { token })).statusCode).toBe(404);
    expect((await api.call('POST', `${url}/bloquear`, { token })).statusCode).toBe(404);
    const list = await api.call('GET', '/admin/v1/usuarios?limit=200', { token });
    expect(list.body).not.toContain(other.admin.usuarioId);
  });

  it('o auditor lê as pessoas da empresa e não convida ninguém', async () => {
    const { session } = await api.createPerson(company, 'AUDITOR');
    const token = session.accessToken;
    expect((await api.call('GET', '/admin/v1/usuarios', { token })).statusCode).toBe(200);
    const invite = await api.call('POST', '/admin/v1/usuarios', {
      token,
      body: { nome: 'Alguém', email: 'alguem@empresa.test', perfis: [{ perfil_id: randomUUID() }] },
    });
    expect(invite.statusCode).toBe(403);
  });

  it('ninguém muda o próprio acesso', async () => {
    const { session, usuarioId } = company.admin;
    const response = await api.call('POST', `/admin/v1/usuarios/${usuarioId}/bloquear`, {
      token: session.accessToken,
    });
    expect(response.json().code).toBe('PROPRIO_ACESSO');
  });
});

describe('banco parado (R1.4)', () => {
  it('a entrada responde 503 sem detalhe interno', async () => {
    const prisma = createPrismaClient('postgresql://ninguem@127.0.0.1:1/supply');
    const common = {
      prisma,
      mailer: { send: async () => undefined },
      masterKey: Buffer.alloc(32, 7),
      appUrl: 'https://supply.test',
      metrics: new Metrics(prisma),
    };
    const { jobs: _jobs, ...identity } = composeIdentity(common);
    const registries = composeRegistries({ ...common, ...identity, cnpjLookup: simulatedCnpjLookup });
    const approvals = composeApprovals(common);
    const contracts = composeContracts({ ...common, approvals: approvals.gate });
    const documents = composeDocuments({ ...common, scan: async () => 'LIMPO' });
    const payments = composePayments({
      ...common,
      approvals: approvals.gate,
      payees: registries.payees,
      bank: simulatedPaymentBank,
    });
    const billing = composeBilling({
      ...common,
      approvals: approvals.gate,
      files: documents.services.files,
      hold: payments.hold,
    });
    const app = createApp({
      isReady: async () => false,
      services: {
        ...identity,
        ...registries.services,
        ...approvals.services,
        ...contracts.services,
        ...documents.services,
        ...billing.services,
        ...payments.services,
      },
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/v1/login',
      payload: { email: 'a@empresa.test', senha: PASSWORD },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe('SISTEMA_INDISPONIVEL');
    expect(response.body).not.toContain('127.0.0.1');
    await app.close();
    await prisma.$disconnect();
  });
});
