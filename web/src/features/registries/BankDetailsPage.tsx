import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  bankDetailsQuery,
  confirmBankDetails,
  partnerQuery,
  PARTNERS_KEY,
  type BankDetails,
} from '../../api/partners';
import { formatCnpj, formatDateTime } from '../../shared/format';
import { Button } from '../../shared/ui/Button';
import { Details } from '../../shared/ui/Details';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { LoadState } from '../../shared/ui/LoadState';
import { PageTitle } from '../../shared/ui/PageTitle';
import { SuccessNotice } from '../../shared/ui/SuccessNotice';
import { usePermissions } from '../access/permissions';
import { BankDetailsForm } from './BankDetailsForm';
import { BANK_ACCOUNT_TYPES, PIX_KEY_TYPES } from './labels';

const SITUATIONS: Record<BankDetails['situacao'], string> = {
  SEM_DADOS: 'Sem dados bancários. Este favorecido ainda não pode receber.',
  AGUARDANDO_CONFIRMACAO:
    'Aguardando confirmação. Os pagamentos ficam bloqueados até outra pessoa confirmar.',
  CONFIRMADO: 'Dados confirmados. Este favorecido pode receber.',
};

/** Conta e chave PIX de um fornecedor ou PJ, com a confirmação por outra pessoa (R12). */
export function BankDetailsPage({ id }: { id: string }) {
  const { can } = usePermissions();
  const partner = useQuery(partnerQuery('fornecedores', id));
  const bank = useQuery(bankDetailsQuery(id));
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <>
      <p className="mb-4">
        <Link to="/cadastros/fornecedores/$id" params={{ id }} className="text-link underline">
          Voltar para o cadastro
        </Link>
      </p>
      <PageTitle>Dados bancários</PageTitle>
      {partner.data && (
        <p className="mt-2">
          {partner.data.razao_social} · {formatCnpj(partner.data.cnpj)}
        </p>
      )}
      <SuccessNotice message={message} />
      <LoadState query={bank}>
        {(details) =>
          editing ? (
            <BankDetailsForm
              id={id}
              details={details}
              onClose={(changed) => {
                setEditing(false);
                setMessage(
                  changed ? 'Dados bancários salvos. Agora outra pessoa precisa confirmá-los.' : null,
                );
              }}
            />
          ) : (
            <section
              aria-label="Conta e chave PIX"
              className="mt-6 max-w-160 rounded-panel border border-divider bg-surface p-4 sm:p-6"
            >
              <p className="mb-4 font-semibold">{SITUATIONS[details.situacao]}</p>
              {details.situacao !== 'SEM_DADOS' && <CurrentDetails details={details} />}
              <Confirmation
                id={id}
                details={details}
                onDone={() => setMessage('Dados bancários confirmados.')}
              />
              {can('parties:banco:update') && (
                <div className="mt-6">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setMessage(null);
                      setEditing(true);
                    }}
                  >
                    {details.situacao === 'SEM_DADOS'
                      ? 'Informar dados bancários'
                      : 'Alterar dados bancários'}
                  </Button>
                </div>
              )}
            </section>
          )
        }
      </LoadState>
    </>
  );
}

function CurrentDetails({ details }: { details: BankDetails }) {
  const { conta, chave_pix, alterado_em, confirmado_em } = details;
  return (
    <Details
      items={{
        ...(conta && {
          Banco: conta.banco,
          Agência: conta.agencia,
          Conta: conta.numero,
          'Tipo de conta': BANK_ACCOUNT_TYPES[conta.tipo],
        }),
        ...(chave_pix && {
          'Tipo da chave PIX': PIX_KEY_TYPES[chave_pix.tipo],
          'Chave PIX': chave_pix.tipo === 'CNPJ' ? formatCnpj(chave_pix.chave) : chave_pix.chave,
        }),
        'Alterados em': alterado_em && formatDateTime(alterado_em),
        ...(confirmado_em && { 'Confirmados em': formatDateTime(confirmado_em) }),
      }}
    />
  );
}

interface ConfirmationProps {
  id: string;
  details: BankDetails;
  onDone: () => void;
}

function Confirmation({ id, details, onDone }: ConfirmationProps) {
  const { can, userId } = usePermissions();
  const client = useQueryClient();
  const confirm = useMutation({
    mutationFn: () => confirmBankDetails(id, details.version),
    onSuccess: onDone,
    onSettled: () => client.invalidateQueries({ queryKey: PARTNERS_KEY }),
  });

  if (details.situacao !== 'AGUARDANDO_CONFIRMACAO' || !can('parties:banco:approve')) return null;
  if (details.alterado_por === userId) {
    return (
      <p className="mt-6">Você alterou estes dados. Peça a outra pessoa para confirmá-los.</p>
    );
  }
  return (
    <div className="mt-6">
      <ErrorNotice error={confirm.error} />
      <p className="mb-4">
        Confira os dados com o favorecido, por um contato que você já conhecia, antes de confirmar.
      </p>
      <Button busy={confirm.isPending} busyLabel="Confirmando…" onClick={() => confirm.mutate()}>
        Confirmar dados bancários
      </Button>
    </div>
  );
}
