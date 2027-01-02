import { vi } from 'vitest';
import type { FieldError } from '../src/api/client';
import type { Permission } from '../src/features/access/permissions';

type Answer = Response | ((signal: AbortSignal) => Promise<Response>);

export interface Call {
  route: string;
  query: Record<string, string>;
  headers: Headers;
  body: unknown;
}

export const problem = (
  status: number,
  code: string,
  title: string,
  errors?: FieldError[],
): Response => Response.json({ status, code, title, errors }, { status });

export const noSession = (): Response =>
  problem(401, 'SESSAO_INVALIDA', 'Sua sessão terminou. Entre de novo');

/** Resposta que abre a sessão, com um acesso inventado pelo teste. */
export const opened = (acesso: string, extra: object = {}): Response =>
  Response.json({ access_token: acesso, expira_em: '2026-01-01T12:00:00Z', ...extra });

export const USER_ID = '00000000-0000-7000-8000-000000000001';

export const me = (permissions: Permission[] = [], escopo_tipo = 'EMPRESA'): Response =>
  Response.json({
    usuario: {
      id: USER_ID,
      nome: 'Pessoa Fictícia',
      email: 'pessoa@empresa.test',
      perfis: [{ nome: 'Comercial' }],
    },
    empresa: { razao_social: 'Empresa Fictícia' },
    permissoes: permissions.map((permissao) => ({ permissao, escopo_tipo, escopo_ids: [] })),
  });

/** Respostas de quem já entrou, com as permissões dadas. */
export const sessionOf = (...permissions: Permission[]) => ({
  'POST /api/auth/v1/refresh': [opened('abc')],
  'GET /api/auth/v1/me': [me(permissions)],
});

/** A mesma resposta a cada vez que a tela consulta de novo. */
export const always = (body: unknown): Answer[] =>
  Array.from({ length: 5 }, () => Response.json(body));

/** Responde a cada rota na ordem dada. Chamada sem resposta prevista falha como rede caída. */
export function stubApi(answers: Record<string, Answer[]>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (request: Request, { signal }: { signal: AbortSignal }) => {
    const { pathname, searchParams } = new URL(request.url);
    const route = `${request.method} ${pathname}`;
    const text = await request.text();
    calls.push({
      route,
      query: Object.fromEntries(searchParams),
      headers: request.headers,
      body: text && JSON.parse(text),
    });
    const answer = answers[route]?.shift();
    if (!answer) throw new TypeError(`Failed to fetch ${route}`);
    return typeof answer === 'function' ? answer(signal) : answer;
  });
  return calls;
}
