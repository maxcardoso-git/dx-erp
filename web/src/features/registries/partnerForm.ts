import type { Partner, PartnerChange } from '../../api/partners';
import { orNull } from '../../shared/format';

/** Os campos como a pessoa os digita. Os nomes são os da API, para o motivo cair no campo certo. */
export interface PartnerValues {
  razao_social: string;
  nome_fantasia: string;
  inscricao_municipal: string;
  regime_tributario: string;
  email_cobranca: string;
  condicao_pgto_dias: string;
  forma_pagamento: string;
}

export const toValues = (partner?: Partner): PartnerValues => ({
  razao_social: partner?.razao_social ?? '',
  nome_fantasia: partner?.nome_fantasia ?? '',
  inscricao_municipal: partner?.inscricao_municipal ?? '',
  regime_tributario: partner?.regime_tributario ?? '',
  email_cobranca: partner?.email_cobranca ?? '',
  condicao_pgto_dias: partner?.condicao_pgto_dias?.toString() ?? '',
  forma_pagamento: partner?.forma_pagamento ?? '',
});

/** As listas só oferecem valores que a API conhece. */
export const toBody = (values: PartnerValues) => ({
  razao_social: values.razao_social.trim(),
  nome_fantasia: orNull(values.nome_fantasia),
  inscricao_municipal: orNull(values.inscricao_municipal),
  regime_tributario: orNull(values.regime_tributario) as Partner['regime_tributario'],
  email_cobranca: orNull(values.email_cobranca),
  condicao_pgto_dias: values.condicao_pgto_dias ? Number(values.condicao_pgto_dias) : null,
  forma_pagamento: orNull(values.forma_pagamento) as Partner['forma_pagamento'],
}) satisfies Omit<PartnerChange, 'version'>;
