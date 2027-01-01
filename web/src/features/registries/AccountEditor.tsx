import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { accountsQuery, changeAccount, createAccount, type Account } from '../../api/catalog';
import { orNull } from '../../shared/format';
import { CheckboxField } from '../../shared/ui/CheckboxField';
import { Form } from '../../shared/ui/Form';
import { SelectField } from '../../shared/ui/SelectField';
import { TextField } from '../../shared/ui/TextField';
import { useSave } from '../../shared/useSave';
import type { EditorProps } from './CatalogPage';
import { ACCOUNT_TYPES, RESULT_LINES } from './labels';

export function AccountEditor({ item, onClose }: EditorProps<Account>) {
  return item ? <ChangeAccount item={item} onClose={onClose} /> : <NewAccount onClose={onClose} />;
}

function NewAccount({ onClose }: EditorProps<Account>) {
  const { data: accounts = [] } = useQuery(accountsQuery);
  const parents = accounts.filter(({ tipo, ativa }) => tipo === 'SINTETICA' && ativa);
  const { register, handleSubmit, setError, formState } = useForm({
    mode: 'onTouched',
    defaultValues: {
      codigo: '',
      nome: '',
      pai_id: '',
      tipo: 'ANALITICA' as Account['tipo'],
      linha_dre: '' as Account['linha_dre'],
      exige_contrato: false,
    },
  });
  const { errors } = formState;
  const save = useSave({
    save: ({ pai_id, ...values }) => createAccount({ ...values, pai_id: orNull(pai_id) }),
    reload: accountsQuery.queryKey,
    setError,
    onSaved: () => onClose(true),
  });
  return (
    <Form
      title="Criar conta"
      onSubmit={handleSubmit((values) => save.mutate(values))}
      onCancel={() => onClose(false)}
      error={save.error}
      busy={save.isPending}
      submitLabel="Criar conta"
    >
      <TextField
        label="Código"
        help="Letras e números separados por ponto ou traço, como 3.1.02"
        error={errors.codigo?.message}
        {...register('codigo', { required: 'Digite o código' })}
      />
      <TextField
        label="Nome"
        error={errors.nome?.message}
        {...register('nome', { required: 'Digite o nome' })}
      />
      <SelectField label="Tipo" options={ACCOUNT_TYPES} {...register('tipo')} />
      <SelectField
        label="Conta acima (opcional)"
        placeholder="Nenhuma"
        options={Object.fromEntries(
          parents.map(({ id, codigo, nome }) => [id, `${codigo} · ${nome}`]),
        )}
        error={errors.pai_id?.message}
        {...register('pai_id')}
      />
      <SelectField
        label="Linha do resultado"
        placeholder="Escolha"
        options={RESULT_LINES}
        error={errors.linha_dre?.message}
        {...register('linha_dre', { required: 'Escolha a linha do resultado' })}
      />
      <CheckboxField
        label="Todo lançamento precisa de um contrato"
        {...register('exige_contrato')}
      />
    </Form>
  );
}

function ChangeAccount({ item, onClose }: EditorProps<Account> & { item: Account }) {
  const { register, handleSubmit, setError, formState } = useForm({
    mode: 'onTouched',
    defaultValues: { nome: item.nome, exige_contrato: item.exige_contrato, ativa: item.ativa },
  });
  const save = useSave({
    save: (values) => changeAccount(item.id, values),
    reload: accountsQuery.queryKey,
    setError,
    onSaved: () => onClose(true),
  });
  return (
    <Form
      title={`Alterar a conta ${item.codigo}`}
      onSubmit={handleSubmit((values) => save.mutate(values))}
      onCancel={() => onClose(false)}
      error={save.error}
      busy={save.isPending}
      submitLabel="Salvar alterações"
    >
      <TextField
        label="Nome"
        error={formState.errors.nome?.message}
        {...register('nome', { required: 'Digite o nome' })}
      />
      <CheckboxField
        label="Todo lançamento precisa de um contrato"
        {...register('exige_contrato')}
      />
      <CheckboxField label="Conta ativa" {...register('ativa')} />
    </Form>
  );
}
