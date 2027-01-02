import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { contractQuery, type ApprovalRequest, type Decision } from '../../api/approvals';
import { formatDate, formatDateTime } from '../../shared/format';
import { Button } from '../../shared/ui/Button';
import { Details } from '../../shared/ui/Details';
import { DecisionForm, DECISIONS } from './DecisionForm';
import { DOCUMENT_TYPES, formatAmount } from './labels';

interface PendingRequestProps {
  request: ApprovalRequest;
  busy: boolean;
  onDecide: (decision: Decision) => void;
}

export function PendingRequest({ request, busy, onDecide }: PendingRequestProps) {
  // Guarda a versão que a pessoa conferiu: se o pedido mudar depois, o Backend recusa a decisão.
  const [choice, setChoice] = useState<Pick<Decision, 'decisao' | 'version'> | null>(null);
  const { tipo_documento, contrato_id, valor, nivel_atual, total_niveis, expira_em } = request;
  const contract = useQuery({ ...contractQuery(contrato_id ?? ''), enabled: contrato_id !== null });
  const type = DOCUMENT_TYPES[tipo_documento];
  const name = contract.data ? `${type} · ${contract.data.nome}` : type;
  const late = new Date(expira_em) < new Date();

  return (
    <article
      aria-label={name}
      className="rounded-panel border border-divider bg-surface p-4 sm:p-6"
    >
      <h2 className="mb-4 font-heading text-section font-semibold text-title">{name}</h2>
      {contract.error && (
        <p className="mb-4 text-warning">Não foi possível carregar os dados do contrato.</p>
      )}
      <Details
        items={{
          [tipo_documento === 'PREVISAO' ? 'Mudança na margem' : 'Valor']: formatAmount(
            tipo_documento,
            valor,
          ),
          Nível: `${nivel_atual} de ${total_niveis}`,
          [late ? 'Prazo vencido em' : 'Decidir até']: formatDateTime(expira_em),
          ...(contract.data && {
            'Número do contrato': contract.data.numero,
            Vigência: `${formatDate(contract.data.inicio_vigencia)} a ${formatDate(contract.data.fim_vigencia)}`,
          }),
        }}
      />
      {choice ? (
        <DecisionForm
          decisao={choice.decisao}
          busy={busy}
          onCancel={() => setChoice(null)}
          onSubmit={(motivo) => onDecide({ ...choice, motivo })}
        />
      ) : (
        <div className="mt-6 flex flex-wrap gap-3">
          {(['APROVAR', 'DEVOLVER', 'RECUSAR'] as const).map((decisao) => (
            <Button
              key={decisao}
              variant="secondary"
              label={`${DECISIONS[decisao].label}: ${name}`}
              onClick={() => setChoice({ decisao, version: request.version })}
            >
              {DECISIONS[decisao].label}
            </Button>
          ))}
        </div>
      )}
    </article>
  );
}
