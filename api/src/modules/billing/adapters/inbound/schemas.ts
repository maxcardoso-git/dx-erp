import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { pageOf, pageQuery } from '../../../../shared/infrastructure/http-schemas.js';
import type { Confirmation } from '../../application/invoice-desk.js';
import type { Invoice, Title } from '../../application/ports/billing.js';
import { DIVERGENCE_REASONS } from '../../domain/invoice.js';

const DIRECTIONS = ['EMITIDA', 'RECEBIDA'] as const;
const INVOICE_STATUSES = ['CONFERIDA', 'DIVERGENTE', 'SEM_PREVISTO', 'CONFIRMADA'] as const;
const KINDS = ['RECEBER', 'PAGAR'] as const;
const TITLE_STATUSES = ['EM_APROVACAO', 'RECUSADO', 'ABERTO', 'PARCIAL', 'PAGO'] as const;

const fracao = z
  .string()
  .regex(/^(?=.*[1-9])(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/, 'Informe uma fração de 0 a 1, como 0.25 para 25%');

export const invoiceQuery = z.strictObject({
  ...pageQuery.shape,
  direcao: z.enum(DIRECTIONS).optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
  contrato_id: z.uuid().optional(),
});

export const titleQuery = z.strictObject({
  ...pageQuery.shape,
  natureza: z.enum(KINDS).optional(),
  status: z.enum(TITLE_STATUSES).optional(),
  contrato_id: z.uuid().optional(),
});

export const dueDatesBody = z.strictObject({
  version: z.number().int().min(1).describe('A versão que a pessoa estava vendo'),
  parcelas: z
    .array(z.strictObject({ numero: z.number().int().min(1), vencimento: z.iso.date() }))
    .min(1)
    .max(120)
    .refine((parts) => new Set(parts.map(({ numero }) => numero)).size === parts.length, 'Parcela repetida'),
});

export const invoiceBody = z.strictObject({
  arquivo_id: z.uuid().describe('O XML já enviado e liberado pelo antivírus'),
  direcao: z.enum(DIRECTIONS),
  contrato_id: z.uuid().nullable().optional().describe('Obrigatório na nota emitida'),
});

export const confirmBody = z.strictObject({
  version: z.number().int().min(1).describe('A versão que a pessoa estava vendo'),
  plano_conta_id: z.uuid(),
  motivo: z.enum(DIVERGENCE_REASONS).nullable().optional().describe('Obrigatório na nota divergente'),
  vencimento: z.iso
    .date()
    .nullable()
    .optional()
    .describe('Obrigatório na nota recebida. Na emitida, sem ele, vale o prazo do contrato'),
  contrato_id: z.uuid().nullable().optional().describe('Só na nota recebida, junto com o item de custo'),
  item_custo_id: z.uuid().nullable().optional(),
  rateios: z
    .array(z.strictObject({ centro_custo_id: z.uuid(), percentual: fracao }))
    .min(1)
    .max(100)
    .nullable()
    .optional()
    .describe('Precisa somar 1. Obrigatório na despesa geral'),
});

export const discardQuery = z.strictObject({ version: z.coerce.number().int().min(1) });

export const toConfirmation = (body: z.infer<typeof confirmBody>): Confirmation => ({
  version: body.version,
  planoContaId: body.plano_conta_id,
  motivo: body.motivo ?? null,
  vencimento: body.vencimento ?? null,
  contratoId: body.contrato_id ?? null,
  itemCustoId: body.item_custo_id ?? null,
  rateios:
    body.rateios?.map((part) => ({
      centroCustoId: part.centro_custo_id,
      percentual: new Decimal(part.percentual).toString(),
    })) ?? null,
});

export const invoiceResponse = z.object({
  id: z.uuid(),
  direcao: z.enum(DIRECTIONS),
  arquivo_id: z.uuid(),
  parceiro_id: z.uuid(),
  contrato_id: z.uuid().nullable(),
  numero: z.string(),
  emitente: z.string(),
  emissao: z.string(),
  competencia: z.string(),
  valor_bruto: z.string(),
  iss: z.string(),
  retencoes: z.string(),
  valor_liquido: z.string(),
  esperado: z.string().nullable().describe('O que faltava faturar no mês quando a nota chegou'),
  diferenca: z.string().nullable().describe('Nota menos o esperado'),
  motivo: z.enum(DIVERGENCE_REASONS).nullable(),
  status: z.enum(INVOICE_STATUSES),
  version: z.number().int(),
});
export const invoicePage = pageOf(invoiceResponse);

export const titleResponse = z.object({
  id: z.uuid(),
  natureza: z.enum(KINDS),
  nota_id: z.uuid(),
  parceiro_id: z.uuid(),
  contrato_id: z.uuid().nullable(),
  item_custo_id: z.uuid().nullable(),
  plano_conta_id: z.uuid(),
  competencia: z.string(),
  valor_bruto: z.string(),
  retencoes: z.string(),
  valor_liquido: z.string(),
  status: z.enum(TITLE_STATUSES),
  version: z.number().int(),
  parcelas: z.array(z.object({ numero: z.number().int(), vencimento: z.string(), valor: z.string() })),
  rateios: z.array(z.object({ centro_custo_id: z.uuid(), percentual: z.string() })),
});
export const titlePage = pageOf(titleResponse);

export const toInvoiceResponse = (invoice: Invoice): z.infer<typeof invoiceResponse> => ({
  id: invoice.id,
  direcao: invoice.direcao,
  arquivo_id: invoice.arquivoId,
  parceiro_id: invoice.parceiroId,
  contrato_id: invoice.contratoId,
  numero: invoice.numero,
  emitente: invoice.emitente,
  emissao: invoice.emissao,
  competencia: invoice.competencia,
  valor_bruto: invoice.valorBruto,
  iss: invoice.iss,
  retencoes: invoice.retencoes,
  valor_liquido: invoice.valorLiquido,
  esperado: invoice.esperado,
  diferenca: invoice.diferenca,
  motivo: invoice.motivo,
  status: invoice.status,
  version: invoice.version,
});

export const toTitleResponse = (title: Title): z.infer<typeof titleResponse> => ({
  id: title.id,
  natureza: title.natureza,
  nota_id: title.notaId,
  parceiro_id: title.parceiroId,
  contrato_id: title.contratoId,
  item_custo_id: title.itemCustoId,
  plano_conta_id: title.planoContaId,
  competencia: title.competencia,
  valor_bruto: title.valorBruto,
  retencoes: title.retencoes,
  valor_liquido: title.valorLiquido,
  status: title.status,
  version: title.version,
  parcelas: title.parcelas,
  rateios: title.rateios.map(({ centroCustoId, percentual }) => ({ centro_custo_id: centroCustoId, percentual })),
});
