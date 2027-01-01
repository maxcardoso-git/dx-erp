import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { idParams } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import { InvalidInput } from '../../../../shared/infrastructure/problem-details.js';
import type { FileStorage } from '../../application/file-storage.js';
import { FILE_TYPES, MAX_FILE_BYTES, mimeOf, SCAN_STATUSES, tooLarge, type StoredFile } from '../../domain/file.js';

type IdParams = z.infer<typeof idParams>;

const UPLOAD_LIMIT = { max: 30, timeWindow: '1 minute' };

const fileResponse = z.object({
  id: z.uuid(),
  nome: z.string(),
  tipo: z.enum(FILE_TYPES),
  tamanho: z.number().int().describe('Em bytes'),
  sha256: z.string(),
  antivirus: z
    .enum(SCAN_STATUSES)
    .describe('PENDENTE: ainda não pode ser lido nem baixado. INFECTADO: o conteúdo foi descartado'),
  enviado_por: z.uuid(),
  enviado_em: z.iso.datetime(),
});

const linkResponse = z.object({
  url: z.string().describe('Vale por 5 minutos, sem precisar da sessão'),
  expira_em: z.iso.datetime(),
});

const downloadQuery = z.strictObject({ link: z.string().max(300) });

function toResponse({ enviadoPor, enviadoEm, ...file }: StoredFile): z.infer<typeof fileResponse> {
  return { ...file, enviado_por: enviadoPor, enviado_em: enviadoEm.toISOString() };
}

async function receiveFile(request: FastifyRequest): Promise<{ nome: string; conteudo: Uint8Array }> {
  const part = request.isMultipart() ? await request.file() : undefined;
  if (!part) {
    throw new InvalidInput([{ field: 'arquivo', code: 'REQUIRED', message: 'Envie um arquivo' }]);
  }
  try {
    return { nome: part.filename, conteudo: await part.toBuffer() };
  } catch (error) {
    throw part.file.truncated ? tooLarge() : error;
  }
}

/** Envio e download de arquivos, em um escopo só delas: o leitor de multipart não vale nas outras rotas. */
export async function registerFileRoutes(app: FastifyInstance, files: FileStorage): Promise<void> {
  const tags = ['Arquivos'];
  await app.register(multipart, {
    limits: { files: 1, fields: 0, parts: 1, fileSize: MAX_FILE_BYTES, headerPairs: 20 },
  });

  app.post('/arquivos', {
    config: { access: 'documents:arquivo:create', rateLimit: UPLOAD_LIMIT },
    schema: {
      summary: 'Enviar um arquivo, que fica bloqueado até o antivírus liberar',
      tags,
      upload: 'arquivo',
      response: { 202: fileResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const file = await files.upload(principalOf(request), () => receiveFile(request), originOf(request));
      return reply.code(202).send(toResponse(file));
    },
  });

  app.get<{ Params: IdParams }>('/arquivos/:id', {
    config: { access: 'documents:arquivo:read' },
    schema: {
      summary: 'Ver a situação de um arquivo',
      tags,
      params: idParams,
      response: { 200: fileResponse },
    } satisfies RouteSchema,
    handler: async (request) => toResponse(await files.get(principalOf(request), request.params.id)),
  });

  app.post<{ Params: IdParams }>('/arquivos/:id/verificar', {
    config: { access: 'documents:arquivo:create' },
    schema: {
      summary: 'Pedir nova verificação, quando o antivírus não respondeu',
      tags,
      params: idParams,
      response: { 202: fileResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const file = await files.scanAgain(principalOf(request), request.params.id, originOf(request));
      return reply.code(202).send(toResponse(file));
    },
  });

  app.get<{ Params: IdParams }>('/arquivos/:id/link', {
    config: { access: 'documents:arquivo:read' },
    schema: {
      summary: 'Criar o link para baixar',
      tags,
      params: idParams,
      response: { 200: linkResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const { link, expiraEm } = await files.createLink(principalOf(request), request.params.id);
      return { url: `/api/app/v1/arquivos/baixar?link=${link}`, expira_em: expiraEm.toISOString() };
    },
  });

  // Pública porque o navegador abre o link sem a sessão: a assinatura faz o papel dela.
  app.get<{ Querystring: z.infer<typeof downloadQuery> }>('/arquivos/baixar', {
    config: { access: 'public' },
    // O endereço abre o arquivo: não pode ficar no registro de pedidos.
    logLevel: 'warn',
    schema: {
      summary: 'Baixar pelo link',
      tags,
      querystring: downloadQuery,
      response: { 200: z.any().describe('O arquivo') },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const { file, content } = await files.open(request.query.link);
      return reply
        .type(mimeOf(file.tipo))
        .header('content-disposition', `attachment; filename*=UTF-8''${encodeRfc5987(file.nome)}`)
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'private, no-store')
        .send(Buffer.from(content));
    },
  });
}

function encodeRfc5987(name: string): string {
  return encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
}
