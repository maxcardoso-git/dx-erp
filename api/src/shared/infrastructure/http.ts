import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestOrigin } from '../application/request-context.js';
import { authorize, type Permission, type Principal } from '../domain/access.js';
import { AppError } from '../domain/errors.js';
import { InvalidInput } from './problem-details.js';

z.config(z.locales.pt());

/** Quem pode chamar a rota: qualquer um, qualquer pessoa com sessão ou quem tem a permissão. */
export type RouteAccess = 'public' | 'authenticated' | Permission;

export type Authenticate = (accessToken: string, origin: RequestOrigin) => Promise<Principal>;

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: RouteAccess;
  }
  interface FastifyRequest {
    principal: Principal | null;
  }
}

/** Resumo em português e respostas de cada rota, no formato do OpenAPI. */
export interface RouteSchema {
  summary: string;
  tags: string[];
  body?: z.ZodType;
  /** O nome do campo com o arquivo, em rota que recebe multipart no lugar de JSON. */
  upload?: string;
  params?: z.ZodType;
  querystring?: z.ZodType;
  response: Record<number, z.ZodType>;
}

export function registerZod(app: FastifyInstance): void {
  app.setValidatorCompiler<z.ZodType>(({ schema }) => (data) => {
    const result = schema.safeParse(data);
    if (result.success) return { value: result.data };
    const fields = result.error.issues.map((issue) => ({
      field: issue.path.join('.'),
      code: issue.code.toUpperCase(),
      message: issue.message,
    }));
    return { error: new InvalidInput(fields) };
  });
  // Passar pelo esquema na saída impede que um campo não declarado vaze.
  app.setSerializerCompiler<z.ZodType>(
    ({ schema }) =>
      (data) =>
        JSON.stringify(schema.parse(data)),
  );
}

export function bearerToken(request: FastifyRequest): string | null {
  return /^Bearer ([\w.-]+)$/.exec(request.headers.authorization ?? '')?.[1] ?? null;
}

/** Toda gravação que cria ou move dinheiro traz a chave (07 api v1). */
export function idempotencyKey(request: FastifyRequest): string {
  const key = z.uuid().safeParse(request.headers['idempotency-key']);
  if (!key.success) {
    throw new AppError('invalid', 'IDEMPOTENCY_KEY_OBRIGATORIA', 'Envie o cabeçalho Idempotency-Key com um UUID');
  }
  return key.data;
}

export function originOf(request: FastifyRequest): RequestOrigin {
  return {
    ip: request.ip,
    userAgent: request.headers['user-agent']?.slice(0, 300),
    requestId: request.id,
  };
}

/** Nega por padrão: rota que não diz quem pode chamá-la impede o início do Backend. */
export function registerAccessControl(app: FastifyInstance, authenticate: Authenticate): void {
  app.decorateRequest('principal', null);

  app.addHook('onRoute', (route) => {
    if (!route.config?.access) {
      throw new Error(`A rota ${String(route.method)} ${route.url} não declara "access"`);
    }
  });

  // Antes de ler o corpo e do limite de acessos, que conta por pessoa.
  app.addHook('preParsing', async (request) => {
    // Sem configuração só resta o endereço inexistente, que responde 404.
    const access = request.routeOptions.config.access;
    if (request.is404 || access === 'public') return;
    const token = bearerToken(request);
    if (!token || !access) throw unauthenticated();
    request.principal = await authenticate(token, originOf(request));
    if (access !== 'authenticated') authorize(request.principal, access);
  });
}

export function unauthenticated(): AppError {
  return new AppError('unauthenticated', 'NAO_AUTENTICADO', 'Entre com a sua conta para continuar');
}

export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw unauthenticated();
  return request.principal;
}
