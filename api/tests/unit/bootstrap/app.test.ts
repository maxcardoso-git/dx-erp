import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/bootstrap/app.js';
import { createReadinessCheck } from '../../../src/shared/infrastructure/readiness.js';

const INTERNAL = 'connect ECONNREFUSED db.interno:5432';

describe('sinais de vida e de pronto', () => {
  it('/healthz responde mesmo com o banco parado', async () => {
    const app = createApp({ isReady: async () => false });
    const response = await app.inject('/healthz');
    expect(response.statusCode).toBe(200);
  });

  it('/readyz responde 200 quando o banco responde', async () => {
    const app = createApp({ isReady: createReadinessCheck(async () => 1) });
    const response = await app.inject('/readyz');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ready' });
  });

  it('/readyz responde 503 sem detalhe interno quando o banco falha', async () => {
    const app = createApp({
      isReady: createReadinessCheck(() => Promise.reject(new Error(INTERNAL))),
    });
    const response = await app.inject('/readyz');
    expect(response.statusCode).toBe(503);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({ status: 503, code: 'SISTEMA_INDISPONIVEL' });
    expect(response.body).not.toContain('db.interno');
  });

  it('considera não pronto o banco que não responde no prazo', async () => {
    const isReady = createReadinessCheck(() => new Promise(() => {}), 10);
    await expect(isReady()).resolves.toBe(false);
  });
});

describe('erros', () => {
  it('rota inexistente devolve 404 em Problem Details, sem os parâmetros', async () => {
    const response = await createApp({ isReady: async () => true }).inject('/api/nada?token=abc');
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'NAO_ENCONTRADO', instance: '/api/nada' });
  });

  it('erro inesperado devolve 500 sem a mensagem original', async () => {
    const app = createApp({ isReady: async () => true });
    app.get('/falha', async () => {
      throw new Error(INTERNAL);
    });
    const response = await app.inject('/falha');
    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ code: 'ERRO_INTERNO' });
    expect(response.body).not.toContain('db.interno');
  });
});
