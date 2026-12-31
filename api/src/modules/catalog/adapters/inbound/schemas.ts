import { z } from 'zod';
import { onlyDefined, pageOf } from '../../../../shared/infrastructure/http-schemas.js';
import type {
  AccountChange,
  CostCenterChange,
  NewAccount,
  TaxRateInput,
} from '../../application/financial-catalog.js';
import {
  ACCOUNT_TYPES,
  RESULT_LINES,
  TAXES,
  type Account,
  type TaxRate,
} from '../../domain/catalog.js';

const nome = z.string().trim().min(2).max(120);
const codigo = z
  .string()
  .regex(/^[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*$/, 'Use letras e números, separados por ponto ou traço')
  .max(30);

export const accountBody = z.strictObject({
  codigo,
  nome,
  pai_id: z.uuid().nullable().optional().describe('Conta sintética que fica acima desta'),
  tipo: z.enum(ACCOUNT_TYPES),
  linha_dre: z.enum(RESULT_LINES),
  exige_contrato: z.boolean().optional(),
});

export const accountChangeBody = z.strictObject({
  nome: nome.optional(),
  exige_contrato: z.boolean().optional(),
  ativa: z.boolean().optional(),
});

export function toNewAccount(body: z.infer<typeof accountBody>): NewAccount {
  return {
    codigo: body.codigo,
    nome: body.nome,
    paiId: body.pai_id ?? null,
    tipo: body.tipo,
    linhaDre: body.linha_dre,
    exigeContrato: body.exige_contrato ?? false,
  };
}

export const toAccountChange = (body: z.infer<typeof accountChangeBody>): AccountChange =>
  onlyDefined({ nome: body.nome, exigeContrato: body.exige_contrato, ativa: body.ativa });

export const accountResponse = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  pai_id: z.uuid().nullable(),
  tipo: z.enum(ACCOUNT_TYPES),
  linha_dre: z.enum(RESULT_LINES),
  exige_contrato: z.boolean(),
  ativa: z.boolean(),
});

export const accountPage = pageOf(accountResponse);

export function toAccountResponse(account: Account): z.infer<typeof accountResponse> {
  return {
    id: account.id,
    codigo: account.codigo,
    nome: account.nome,
    pai_id: account.paiId,
    tipo: account.tipo,
    linha_dre: account.linhaDre,
    exige_contrato: account.exigeContrato,
    ativa: account.ativa,
  };
}

export const costCenterBody = z.strictObject({ codigo, nome });

export const costCenterChangeBody = z.strictObject({
  nome: nome.optional(),
  ativo: z.boolean().optional(),
});

export const toCostCenterChange = (body: z.infer<typeof costCenterChangeBody>): CostCenterChange =>
  onlyDefined({ nome: body.nome, ativo: body.ativo });

export const costCenterResponse = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  ativo: z.boolean(),
});

export const costCenterPage = pageOf(costCenterResponse);

const dia = z.iso.date().refine((day) => day >= '1900-01-01', 'Data anterior a 1900');

export const taxRateBody = z.strictObject({
  tributo: z.enum(TAXES),
  aliquota: z
    .string()
    .regex(/^(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/, 'Informe uma fração de 0 a 1, com até 6 casas')
    .describe('Fração em texto: 5% é 0.05'),
  vigencia_inicio: dia,
  vigencia_fim: dia.nullable().optional().describe('Último dia em que vale. Sem ele, não tem fim'),
  municipio_ibge: z
    .string()
    .regex(/^\d{7}$/, 'O código do município tem 7 algarismos')
    .nullable()
    .optional(),
  servico_codigo: z.string().trim().min(1).max(20).nullable().optional(),
});

export function toTaxRateInput(body: z.infer<typeof taxRateBody>): TaxRateInput {
  return {
    tributo: body.tributo,
    aliquota: body.aliquota,
    vigenciaInicio: body.vigencia_inicio,
    vigenciaFim: body.vigencia_fim ?? null,
    municipioIbge: body.municipio_ibge ?? null,
    servicoCodigo: body.servico_codigo ?? null,
  };
}

export const taxRateResponse = z.object({
  id: z.uuid(),
  tributo: z.enum(TAXES),
  aliquota: z.string(),
  vigencia_inicio: z.iso.date(),
  vigencia_fim: z.iso.date().nullable(),
  municipio_ibge: z.string().nullable(),
  servico_codigo: z.string().nullable(),
});

export const taxRatePage = pageOf(taxRateResponse);

export function toTaxRateResponse(rate: TaxRate): z.infer<typeof taxRateResponse> {
  return {
    id: rate.id,
    tributo: rate.tributo,
    aliquota: rate.aliquota,
    vigencia_inicio: rate.vigenciaInicio,
    vigencia_fim: rate.vigenciaFim,
    municipio_ibge: rate.municipioIbge,
    servico_codigo: rate.servicoCodigo,
  };
}
