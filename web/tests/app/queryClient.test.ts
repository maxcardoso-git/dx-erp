import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionQuery } from '../../src/api/access';
import { ApiError, api, renewSession, setAccessToken, unwrap } from '../../src/api/client';
import { createQueryClient } from '../../src/app/queryClient';
import { me, noSession, opened, stubApi } from '../api';

const REFRESH = 'POST /api/auth/v1/refresh';
const ME = 'GET /api/auth/v1/me';

const unavailable = () => new ApiError('SISTEMA_INDISPONIVEL', 'O sistema não está pronto');

beforeEach(() => setAccessToken(null));

describe('repetição automática', () => {
  it.each([
    ['indisponível', unavailable(), 3],
    ['recusa', new ApiError('NAO_ENCONTRADO', 'Não encontrado'), 1],
  ])('consulta com %s: %o tenta %i vez(es)', async (_name, error, times) => {
    const queryFn = vi.fn().mockRejectedValue(error);
    const client = createQueryClient();
    await expect(client.fetchQuery({ queryKey: ['x'], queryFn, retryDelay: 0 })).rejects.toBe(error);
    expect(queryFn).toHaveBeenCalledTimes(times);
  });

  it('gravação nunca se repete sozinha', async () => {
    const mutationFn = vi.fn().mockRejectedValue(unavailable());
    const client = createQueryClient();
    const mutation = client.getMutationCache().build(client, { mutationFn, retryDelay: 0 });
    await expect(mutation.execute(undefined)).rejects.toThrow('não está pronto');
    expect(mutationFn).toHaveBeenCalledTimes(1);
  });
});

describe('acesso vencido', () => {
  it('renova uma só vez para dois pedidos juntos e repete os dois', async () => {
    setAccessToken('vencido');
    const calls = stubApi({
      [ME]: [noSession(), noSession(), me(), me()],
      [REFRESH]: [opened('novo')],
    });
    await Promise.all([unwrap(api.GET('/api/auth/v1/me')), unwrap(api.GET('/api/auth/v1/me'))]);
    expect(calls.filter((call) => call.route === REFRESH)).toHaveLength(1);
    expect(calls.at(-1)?.headers.get('authorization')).toBe('Bearer novo');
  });

  it('se a sessão terminou, esquece a pessoa e o que ela carregou', async () => {
    setAccessToken('vencido');
    stubApi({ [ME]: [noSession()], [REFRESH]: [noSession()] });
    const client = createQueryClient();
    client.setQueryData(['clientes'], ['dado da pessoa anterior']);
    await expect(unwrap(api.GET('/api/auth/v1/me'))).rejects.toThrow('Sua sessão terminou');
    expect(client.getQueryData(sessionQuery.queryKey)).toBeNull();
    expect(client.getQueryData(['clientes'])).toBeUndefined();
  });

  it('banco parado ao renovar não vale como sessão encerrada', async () => {
    stubApi({ [REFRESH]: [new Response('', { status: 504 })] });
    await expect(renewSession()).rejects.toMatchObject({ code: 'SISTEMA_INDISPONIVEL' });
  });

  it('duas abas renovam uma de cada vez', async () => {
    const request = vi.fn((_name: string, work: () => Promise<boolean>) => work());
    vi.stubGlobal('navigator', { locks: { request } });
    stubApi({ [REFRESH]: [opened('novo')] });
    await expect(renewSession()).resolves.toBe(true);
    expect(request).toHaveBeenCalledWith('supply:sessao', expect.any(Function));
  });
});
