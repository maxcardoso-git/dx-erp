import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import {
  changeBankDetails,
  PARTNERS_KEY,
  type BankChange,
  type BankDetails,
} from '../../api/partners';
import { showFieldErrors } from '../../shared/serverErrors';
import { Form } from '../../shared/ui/Form';
import { SelectField } from '../../shared/ui/SelectField';
import { TextField } from '../../shared/ui/TextField';
import { BANK_ACCOUNT_TYPES, PIX_KEY_TYPES } from './labels';

interface BankDetailsFormProps {
  id: string;
  details: BankDetails;
  onClose: (changed: boolean) => void;
}

interface BankValues {
  conta: NonNullable<BankDetails['conta']>;
  chave_pix: NonNullable<BankDetails['chave_pix']>;
  codigo: string;
  /** A do momento em que a pessoa abriu o formulário. */
  version: number;
}

const hasAccount = ({ conta }: BankValues): boolean =>
  [conta.banco, conta.agencia, conta.numero].some((text) => text.trim() !== '');

function toBody({ codigo, version, conta, chave_pix }: BankValues, withAccount: boolean): BankChange {
  return {
    version,
    codigo: codigo.trim(),
    conta: withAccount
      ? {
          banco: conta.banco.trim(),
          agencia: conta.agencia.trim(),
          numero: conta.numero.trim(),
          tipo: conta.tipo,
        }
      : null,
    chave_pix: chave_pix.chave.trim()
      ? { tipo: chave_pix.tipo, chave: chave_pix.chave.trim() }
      : null,
  };
}

/** Pede o segundo fator na hora: uma sessão aberta e esquecida não basta para trocar a conta. */
export function BankDetailsForm({ id, details, onClose }: BankDetailsFormProps) {
  const client = useQueryClient();
  const { register, handleSubmit, setError, formState } = useForm<BankValues>({
    mode: 'onTouched',
    defaultValues: {
      conta: details.conta ?? { banco: '', agencia: '', numero: '', tipo: 'CORRENTE' },
      chave_pix: details.chave_pix ?? { tipo: 'CNPJ', chave: '' },
      codigo: '',
      version: details.version,
    },
  });
  const { errors } = formState;
  const save = useMutation({
    mutationFn: (values: BankValues) => changeBankDetails(id, toBody(values, hasAccount(values))),
    onSuccess: () => onClose(true),
    onError: (error) => showFieldErrors(error, setError),
    onSettled: () => client.invalidateQueries({ queryKey: PARTNERS_KEY }),
  });

  /** A conta pode ficar toda em branco se houver chave PIX, mas não pela metade. */
  const ofAccount = (message: string) => ({
    validate: (text: string, values: BankValues) =>
      text.trim() !== '' || (!hasAccount(values) && values.chave_pix.chave.trim() !== '') || message,
  });

  return (
    <Form
      title="Alterar dados bancários"
      onSubmit={handleSubmit((values) => save.mutate(values))}
      onCancel={() => onClose(false)}
      error={save.error}
      busy={save.isPending}
      submitLabel="Salvar dados bancários"
    >
      <p>Informe a conta, a chave PIX ou as duas. O titular tem de ser o CNPJ do cadastro.</p>
      <TextField
        label="Banco"
        help="Código com três números, como 001"
        inputMode="numeric"
        error={errors.conta?.banco?.message}
        {...register('conta.banco', ofAccount('Digite o banco, ou só a chave PIX'))}
      />
      <TextField
        label="Agência"
        error={errors.conta?.agencia?.message}
        {...register('conta.agencia', ofAccount('Digite a agência'))}
      />
      <TextField
        label="Conta"
        help="Com o dígito"
        error={errors.conta?.numero?.message}
        {...register('conta.numero', ofAccount('Digite a conta'))}
      />
      <SelectField label="Tipo de conta" options={BANK_ACCOUNT_TYPES} {...register('conta.tipo')} />
      <SelectField
        label="Tipo da chave PIX"
        options={PIX_KEY_TYPES}
        {...register('chave_pix.tipo')}
      />
      <TextField
        label="Chave PIX"
        help="Telefone começa com +55 e o DDD"
        error={errors.chave_pix?.chave?.message}
        {...register('chave_pix.chave')}
      />
      <TextField
        label="Código"
        help="Os 6 números do aplicativo autenticador"
        autoComplete="one-time-code"
        error={errors.codigo?.message}
        {...register('codigo', { required: 'Digite o código' })}
      />
    </Form>
  );
}
