import { vi } from 'vitest';

type Answer = Response | ((signal: AbortSignal) => Promise<Response>);

export interface Call {
  route: string;
  headers: Headers;
  body: unknown;
}

export const problem = (status: number, code: string, title: string): Response =>
  Response.json({ status, code, title }, { status });

export const noSession = (): Response =>
  problem(401, 'SESSAO_INVALIDA', 'Sua sessão terminou. Entre de novo');

/** Resposta que abre a sessão, com um acesso inventado pelo teste. */
export const opened = (acesso: string, extra: object = {}): Response =>
  Response.json({ access_token: acesso, expira_em: '2026-01-01T12:00:00Z', ...extra });

export const me = (): Response =>
  Response.json({
    usuario: {
      nome: 'Pessoa Fictícia',
      email: 'pessoa@empresa.test',
      perfis: [{ nome: 'Comercial' }],
    },
    empresa: { razao_social: 'Empresa Fictícia' },
    permissoes: [],
  });

/** Responde a cada rota na ordem dada. Chamada sem resposta prevista falha como rede caída. */
export function stubApi(answers: Record<string, Answer[]>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (request: Request, { signal }: { signal: AbortSignal }) => {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    const text = await request.text();
    calls.push({ route, headers: request.headers, body: text && JSON.parse(text) });
    const answer = answers[route]?.shift();
    if (!answer) throw new TypeError(`Failed to fetch ${route}`);
    return typeof answer === 'function' ? answer(signal) : answer;
  });
  return calls;
}
