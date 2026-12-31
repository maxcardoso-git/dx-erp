import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createApp } from '../../src/bootstrap/app.js';
import { createPrismaClient } from '../../src/shared/infrastructure/database.js';
import { Metrics } from '../../src/shared/infrastructure/metrics.js';
import { enqueue } from '../../src/shared/infrastructure/queue.js';
import { ApiClient, type Company } from './api-client.js';

let api: ApiClient;
let company: Company;

beforeAll(async () => {
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  company = await api.createCompany();
}, 30_000);

afterAll(async () => {
  await api?.close();
});

describe('/metrics', () => {
  it('traz tempos por rota, erros e a fila, sem dado pessoal', async () => {
    const { usuarioId, email, session } = company.admin;
    await api.call('GET', `/admin/v1/usuarios/${usuarioId}`, { token: session.accessToken });
    await api.call('GET', `/nada/${email}`);
    await api.asTenant(company.empresaId, (tx) =>
      enqueue(tx, {
        empresaId: company.empresaId,
        type: 'teste',
        payload: { email },
        runAt: new Date(Date.now() - 600_000),
      }),
    );
    const text = await api.metrics();
    expect(text).toMatch(
      /supply_http_duracao_segundos_count{metodo="GET",rota="\/api\/admin\/v1\/usuarios\/:id",status="200"} \d+/,
    );
    expect(text).toMatch(/supply_http_duracao_segundos_count{metodo="GET",rota="inexistente",status="404"} \d+/);
    expect(text).toContain('supply_banco_disponivel 1');
    expect(text).toContain('nodejs_eventloop_lag_seconds');
    const late = /supply_fila_atraso_segundos{tipo="tarefa"} (\d+)/.exec(text)?.[1];
    expect(Number(late)).toBeGreaterThanOrEqual(600);
    expect(text).not.toContain('@empresa.test');
    expect(text).not.toContain(usuarioId);
  });

  it('não abre pela Web, que sempre escreve de onde veio o pedido', async () => {
    const response = await api.app.inject({ url: '/metrics', headers: { 'x-forwarded-for': '10.0.0.1' } });
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('supply_');
  });

  it('com o banco parado, continua respondendo e diz que ele parou', async () => {
    const prisma = createPrismaClient('postgresql://ninguem@127.0.0.1:1/nada', 1);
    const app = createApp({ isReady: async () => false, metrics: new Metrics(prisma) });
    const response = await app.inject('/metrics');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('supply_banco_disponivel 0');
    expect(response.body).not.toContain('127.0.0.1');
    await prisma.$disconnect();
  });
});
