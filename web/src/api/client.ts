import createClient from 'openapi-fetch';
import type { paths } from './schema';

const TIMEOUT_MS = 15_000;

export interface FieldError {
  field: string;
  message: string;
}

/** Falha de um pedido, com texto pronto para a pessoa. */
export class ApiError extends Error {
  readonly code: string;
  readonly fields: FieldError[];

  constructor(code: string, message: string, fields: FieldError[] = []) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.fields = fields;
  }

  /** O sistema não respondeu ou não está pronto: tentar de novo pode resolver. */
  get isUnavailable(): boolean {
    return this.code === 'SISTEMA_INDISPONIVEL' || this.code === 'SEM_RESPOSTA';
  }
}

function toApiError(status: number, body: unknown): ApiError {
  // 502 e 504 vêm do nginx, quando o Backend está parado ou demora.
  if (status >= 502 && status <= 504) {
    return new ApiError(
      'SISTEMA_INDISPONIVEL',
      'O sistema não está pronto. Aguarde alguns instantes e tente novamente.',
    );
  }
  const problem = (typeof body === 'object' && body !== null ? body : {}) as {
    code?: string;
    title?: string;
    errors?: FieldError[];
  };
  if (status >= 500 || !problem.code || !problem.title) {
    return new ApiError('ERRO_INTERNO', 'Não foi possível concluir. Tente novamente.');
  }
  return new ApiError(problem.code, problem.title, problem.errors);
}

function toConnectionError(cause: unknown): ApiError {
  if (cause instanceof ApiError) return cause;
  const late = (cause as { name?: string } | null)?.name === 'TimeoutError';
  return new ApiError(
    'SEM_RESPOSTA',
    late
      ? 'O sistema não respondeu em 15 segundos. Tente novamente.'
      : 'Não foi possível falar com o sistema. Verifique a conexão e tente novamente.',
  );
}

/** Devolve o conteúdo da resposta. Toda falha, inclusive de rede, vira `ApiError`. */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call.catch((cause: unknown) => {
    throw toConnectionError(cause);
  });
  if (!response.ok) throw toApiError(response.status, error);
  return data as T;
}

/** Fica só na memória: não pode ser lido do armazenamento do navegador. */
let accessToken: string | null = null;
let onSessionEnd: () => void = () => {};

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function hasAccessToken(): boolean {
  return accessToken !== null;
}

export function whenSessionEnds(handler: () => void): void {
  onSessionEnd = handler;
}

function send(request: Request): Promise<Response> {
  if (accessToken) request.headers.set('authorization', `Bearer ${accessToken}`);
  return fetch(request, { signal: AbortSignal.timeout(TIMEOUT_MS) });
}

async function sendRenewing(request: Request): Promise<Response> {
  const again = request.clone();
  const response = await send(request);
  if (response.status !== 401) return response;
  // Vale também para gravação: com 401 o Backend não executou nada.
  if (await renewSession()) return send(again);
  onSessionEnd();
  return response;
}

const baseUrl = window.location.origin;

/** Para entrar, sair e renovar: aqui um 401 é a resposta, e não uma sessão vencida. */
export const accessApi = createClient<paths>({ baseUrl, fetch: send });

export const api = createClient<paths>({ baseUrl, fetch: sendRenewing });

/** Duas abas trocando o mesmo token pareceriam um roubo, e o Backend encerraria a sessão. */
function oneTabAtATime<T>(work: () => Promise<T>): Promise<T> {
  return 'locks' in navigator ? navigator.locks.request('supply:sessao', work) : work();
}

let renewing: Promise<boolean> | null = null;

/** Troca o cookie da sessão por um novo acesso. Devolve `false` se não há sessão. */
export function renewSession(): Promise<boolean> {
  renewing ??= oneTabAtATime(async () => {
    try {
      const session = await unwrap(
        accessApi.POST('/api/auth/v1/refresh', { headers: { 'x-csrf': '1' } }),
      );
      setAccessToken(session.access_token);
      return true;
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'SESSAO_INVALIDA') throw error;
      setAccessToken(null);
      return false;
    }
  }).finally(() => {
    renewing = null;
  });
  return renewing;
}
