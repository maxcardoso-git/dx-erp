import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { accountsQuery, deleteAccount, type Account } from '../../api/catalog';
import { Button } from '../../shared/ui/Button';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { AccountEditor } from './AccountEditor';
import { CatalogPage } from './CatalogPage';
import { RESULT_LINES } from './labels';

export function AccountsPage() {
  const [removing, setRemoving] = useState<Account | null>(null);
  return (
    <>
      <CatalogPage
        title="Plano de contas"
        createLabel="Criar conta"
        empty="As contas criadas aparecem aqui, na ordem do código."
        query={accountsQuery}
        permission="catalog:plano:admin"
        columns={[
          { header: 'Código', cell: ({ codigo }) => codigo },
          { header: 'Nome', cell: ({ nome }) => nome },
          {
            header: 'Tipo',
            cell: ({ tipo }) => (tipo === 'SINTETICA' ? 'Sintética' : 'Analítica'),
          },
          { header: 'Linha do resultado', cell: ({ linha_dre }) => RESULT_LINES[linha_dre] },
          { header: 'Situação', cell: ({ ativa }) => (ativa ? 'Ativa' : 'Inativa') },
        ]}
        nameOf={({ nome }) => nome}
        Editor={AccountEditor}
        extraAction={(account) => (
          <Button
            variant="secondary"
            label={`Excluir ${account.nome}`}
            onClick={() => setRemoving(account)}
          >
            Excluir
          </Button>
        )}
      />
      {removing && <RemoveAccount account={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

function RemoveAccount({ account, onClose }: { account: Account; onClose: () => void }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => deleteAccount(account.id),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: accountsQuery.queryKey });
      onClose();
    },
  });
  return (
    <ConfirmDialog
      title={`Excluir a conta ${account.codigo} · ${account.nome}?`}
      consequence="A exclusão não pode ser desfeita. Conta que já foi usada não é excluída: inative-a em Alterar."
      confirmLabel="Excluir conta"
      busyLabel="Excluindo…"
      busy={remove.isPending}
      error={remove.error}
      onConfirm={() => remove.mutate()}
      onClose={onClose}
    />
  );
}
