import { describe, expect, it } from 'vitest';
import { breakingChanges } from '../../../scripts/check-openapi.js';
import { createApp, type IdentityServices } from '../../../src/bootstrap/app.js';

const string = { type: 'string' };

function api(parts: { body?: object; response?: object; parameters?: object[] }): object {
  return {
    paths: {
      '/x': {
        post: {
          parameters: parts.parameters ?? [],
          ...(parts.body && {
            requestBody: { required: true, content: { 'application/json': { schema: parts.body } } },
          }),
          responses: { 200: { content: { 'application/json': { schema: parts.response ?? {} } } } },
        },
      },
    },
  };
}

const object = (properties: object, required: string[] = []): object => ({ type: 'object', properties, required });

describe('OpenAPI', () => {
  it('o documento das rotas atuais é compatível com ele mesmo, e sem uma rota é barrado', async () => {
    const app = createApp({ isReady: async () => true, identity: {} as IdentityServices });
    await app.ready();
    const current = JSON.parse(JSON.stringify(app.swagger()));
    await app.close();
    expect(breakingChanges(current, current)).toEqual([]);
    const { '/api/auth/v1/me': _removed, ...paths } = current.paths;
    expect(breakingChanges(current, { paths })).toEqual(['GET /api/auth/v1/me: a rota saiu']);
  });

  it('aceita rota, campo e valor novos', () => {
    const before = api({ body: object({ a: string }, ['a']), response: object({ b: string }, ['b']) });
    const after = api({
      body: object({ a: string, novo: string }, ['a']),
      response: object({ b: string, novo: string }, ['b', 'novo']),
    }) as { paths: Record<string, unknown> };
    after.paths['/nova'] = { get: {} };
    expect(breakingChanges(before, after)).toEqual([]);
  });

  it.each([
    ['rota que saiu', api({}), { paths: {} }],
    ['campo que saiu da resposta', api({ response: object({ b: string }) }), api({ response: object({}) })],
    [
      'tipo trocado na resposta',
      api({ response: object({ b: string }) }),
      api({ response: object({ b: { type: 'number' } }) }),
    ],
    [
      'resposta que passa a poder ser nula',
      api({ response: object({ b: { anyOf: [string, { type: 'null' }] } }) }),
      api({ response: object({ b: { type: 'null' } }) }),
    ],
    [
      'campo que virou obrigatório no envio',
      api({ body: object({ a: string }) }),
      api({ body: object({ a: string }, ['a']) }),
    ],
    [
      'valor que deixou de ser aceito',
      api({ body: object({ a: { type: 'string', enum: ['X', 'Y'] } }) }),
      api({ body: object({ a: { type: 'string', enum: ['X'] } }) }),
    ],
    [
      'parâmetro que virou obrigatório',
      api({}),
      api({ parameters: [{ in: 'query', name: 'q', required: true, schema: string }] }),
    ],
  ])('barra %s', (_name, before, after) => {
    expect(breakingChanges(before, after)).toHaveLength(1);
  });
});
