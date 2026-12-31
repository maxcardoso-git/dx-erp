import { z } from 'zod';
import { onlyDefined, pageOf } from '../../../../shared/infrastructure/http-schemas.js';
import type { NewPartner, PartnerChange } from '../../application/partner-registry.js';
import {
  PARTNER_STATUSES,
  PAYMENT_METHODS,
  TAX_REGIMES,
  type Partner,
  type PartnerData,
} from '../../domain/partner.js';

const texto = z.string().trim().min(1).max(200);
const cnpj = z.string().min(14).max(20).describe('Só com números ou com letras. A pontuação é opcional');
const papelFornecedor = z.enum(['FORNECEDOR', 'PJ']);

const optionalFields = {
  nome_fantasia: texto.nullable().optional(),
  inscricao_municipal: z.string().trim().min(1).max(30).nullable().optional(),
  regime_tributario: z.enum(TAX_REGIMES).nullable().optional(),
  email_cobranca: z.email().max(254).nullable().optional(),
  condicao_pgto_dias: z.number().int().min(0).max(365).nullable().optional(),
  forma_pagamento: z.enum(PAYMENT_METHODS).nullable().optional(),
};

export const customerBody = z.strictObject({ cnpj, razao_social: texto, ...optionalFields });
export const supplierBody = z.strictObject({ ...customerBody.shape, papel: papelFornecedor });

export const changeBody = z.strictObject({
  version: z.number().int().min(1).describe('A versão que a pessoa estava vendo'),
  razao_social: texto.optional(),
  ...optionalFields,
  status: z.enum(PARTNER_STATUSES).optional(),
});

export function toNewPartner(
  body: z.infer<typeof customerBody>,
  papel: NewPartner['papel'],
): NewPartner {
  return {
    cnpj: body.cnpj,
    papel,
    razaoSocial: body.razao_social,
    nomeFantasia: body.nome_fantasia ?? null,
    inscricaoMunicipal: body.inscricao_municipal ?? null,
    regimeTributario: body.regime_tributario ?? null,
    emailCobranca: body.email_cobranca ?? null,
    condicaoPgtoDias: body.condicao_pgto_dias ?? null,
    formaPagamento: body.forma_pagamento ?? null,
  };
}

export function toPartnerChange(body: z.infer<typeof changeBody>): PartnerChange {
  return {
    version: body.version,
    data: onlyDefined({
      razaoSocial: body.razao_social,
      nomeFantasia: body.nome_fantasia,
      inscricaoMunicipal: body.inscricao_municipal,
      regimeTributario: body.regime_tributario,
      emailCobranca: body.email_cobranca,
      condicaoPgtoDias: body.condicao_pgto_dias,
      formaPagamento: body.forma_pagamento,
      status: body.status,
    } satisfies { [K in keyof PartnerData | 'status']: unknown }),
  };
}

export const partnerResponse = z.object({
  id: z.uuid(),
  papeis: z.array(z.enum(['CLIENTE', 'FORNECEDOR', 'PJ'])),
  cnpj: z.string(),
  razao_social: z.string(),
  nome_fantasia: z.string().nullable(),
  inscricao_municipal: z.string().nullable(),
  regime_tributario: z.enum(TAX_REGIMES).nullable(),
  email_cobranca: z.string().nullable(),
  condicao_pgto_dias: z.number().int().nullable(),
  forma_pagamento: z.enum(PAYMENT_METHODS).nullable(),
  status: z.enum(PARTNER_STATUSES),
  version: z.number().int(),
});

export const partnerPage = pageOf(partnerResponse);

export function toPartnerResponse(partner: Partner): z.infer<typeof partnerResponse> {
  return {
    id: partner.id,
    papeis: partner.papeis,
    cnpj: partner.documento,
    razao_social: partner.razaoSocial,
    nome_fantasia: partner.nomeFantasia,
    inscricao_municipal: partner.inscricaoMunicipal,
    regime_tributario: partner.regimeTributario,
    email_cobranca: partner.emailCobranca,
    condicao_pgto_dias: partner.condicaoPgtoDias,
    forma_pagamento: partner.formaPagamento,
    status: partner.status,
    version: partner.version,
  };
}

export const cnpjParams = z.object({ cnpj });

export const cnpjResponse = z.object({
  cnpj: z.string(),
  razao_social: z.string(),
  situacao: z.string().describe('Diferente de ATIVA pede atenção de quem cadastra'),
});
