import { rulesQuery, type ApprovalRule } from '../../api/approvals';
import { CatalogPage } from '../registries/CatalogPage';
import { ApprovalRuleEditor } from './ApprovalRuleEditor';
import { DOCUMENT_TYPES, formatAmount, PROFILES } from './labels';

const rangeOf = ({ tipo_documento, faixa_min, faixa_max }: ApprovalRule): string =>
  faixa_max
    ? `${formatAmount(tipo_documento, faixa_min)} a ${formatAmount(tipo_documento, faixa_max)}`
    : `A partir de ${formatAmount(tipo_documento, faixa_min)}`;

const levelsOf = ({ niveis }: ApprovalRule): string =>
  niveis
    .map(({ aprovadores }) => aprovadores.map((profile) => PROFILES[profile]).join(' ou '))
    .join(', depois ');

export function ApprovalRulesPage() {
  return (
    <CatalogPage
      title="Regras de aprovação"
      intro="Cada regra diz quem aprova um documento conforme o valor. Ninguém aprova o que criou, alterou ou enviou."
      createLabel="Criar regra"
      empty="As regras criadas aparecem aqui. Sem regra para o valor, o documento não pode ser enviado."
      query={rulesQuery}
      permission="approvals:alcada:admin"
      columns={[
        { header: 'Documento', cell: ({ tipo_documento }) => DOCUMENT_TYPES[tipo_documento] },
        { header: 'Valor', cell: rangeOf },
        { header: 'Quem aprova', cell: levelsOf },
        {
          header: 'Prazo por nível',
          cell: ({ prazo_horas }) => `${prazo_horas} horas`,
          numeric: true,
        },
      ]}
      nameOf={(rule) => `${DOCUMENT_TYPES[rule.tipo_documento]}, ${rangeOf(rule)}`}
      Editor={ApprovalRuleEditor}
    />
  );
}
