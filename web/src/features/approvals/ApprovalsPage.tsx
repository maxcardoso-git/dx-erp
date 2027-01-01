import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { decide, pendingQuery, type ApprovalRequest, type Decision } from '../../api/approvals';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { LoadState } from '../../shared/ui/LoadState';
import { MoreButton } from '../../shared/ui/MoreButton';
import { PageTitle } from '../../shared/ui/PageTitle';
import { SuccessNotice } from '../../shared/ui/SuccessNotice';
import { DOCUMENT_TYPES } from './labels';
import { PendingRequest } from './PendingRequest';

const RESULTS: Record<ApprovalRequest['status'], string> = {
  PENDENTE: 'aprovado neste nível. Falta a aprovação do próximo',
  APROVADA: 'aprovado',
  RECUSADA: 'recusado',
  DEVOLVIDA: 'devolvido para correção',
  ANULADA: 'anulado',
};

/** Todas as pendências da pessoa, de qualquer documento, em um só lugar (R8). */
export function ApprovalsPage() {
  const client = useQueryClient();
  const pending = useInfiniteQuery(pendingQuery);
  const [message, setMessage] = useState<string | null>(null);
  const decision = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Decision }) => decide(id, body),
    onMutate: () => setMessage(null),
    onSuccess: ({ tipo_documento, status }) =>
      setMessage(`${DOCUMENT_TYPES[tipo_documento]}: pedido ${RESULTS[status]}.`),
    // Na falha também: outra pessoa pode ter decidido, ou o documento mudou.
    onSettled: () => client.invalidateQueries({ queryKey: pendingQuery.queryKey }),
  });

  return (
    <div className="max-w-160">
      <PageTitle>Aprovações</PageTitle>
      <p className="my-4">Os pedidos que esperam a sua decisão, de todos os documentos.</p>
      <SuccessNotice message={message} />
      <ErrorNotice error={decision.error} />
      <LoadState query={pending}>
        {(requests) =>
          requests.length === 0 ? (
            <p className="mt-6">Nenhum pedido espera a sua decisão.</p>
          ) : (
            <ul className="mt-6 grid gap-4">
              {requests.map((request) => (
                <li key={request.id}>
                  <PendingRequest
                    request={request}
                    busy={decision.isPending}
                    onDecide={(body) => decision.mutate({ id: request.id, body })}
                  />
                </li>
              ))}
            </ul>
          )
        }
      </LoadState>
      <MoreButton query={pending} />
    </div>
  );
}
