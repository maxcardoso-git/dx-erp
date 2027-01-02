import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import { SelectField } from '../../shared/ui/SelectField';
import { TextField } from '../../shared/ui/TextField';
import { PAYMENT_METHODS, TAX_REGIMES } from './labels';
import type { PartnerValues } from './partnerForm';

interface PartnerFieldsProps {
  register: UseFormRegister<PartnerValues>;
  errors: FieldErrors<PartnerValues>;
  /** O que o papel do cadastro exige (04 dominio, seção 2.1). */
  isCustomer: boolean;
  isContractor: boolean;
}

/** Campos comuns ao cadastro e à alteração de um parceiro. */
export function PartnerFields({ register, errors, isCustomer, isContractor }: PartnerFieldsProps) {
  const forCustomer = (message: string) => isCustomer && message;
  return (
    <>
      <TextField
        label="Razão social"
        error={errors.razao_social?.message}
        {...register('razao_social', {
          required: 'Digite a razão social',
          maxLength: { value: 200, message: 'Digite até 200 caracteres' },
        })}
      />
      <TextField
        label="Nome fantasia (opcional)"
        error={errors.nome_fantasia?.message}
        {...register('nome_fantasia')}
      />
      <TextField
        label="Inscrição municipal (opcional)"
        error={errors.inscricao_municipal?.message}
        {...register('inscricao_municipal')}
      />
      <SelectField
        label={isContractor ? 'Regime tributário' : 'Regime tributário (opcional)'}
        placeholder="Escolha"
        options={TAX_REGIMES}
        error={errors.regime_tributario?.message}
        {...register('regime_tributario', {
          required: isContractor && 'Escolha o regime tributário',
        })}
      />
      <TextField
        label={isCustomer ? 'E-mail de cobrança' : 'E-mail de cobrança (opcional)'}
        type="email"
        error={errors.email_cobranca?.message}
        {...register('email_cobranca', { required: forCustomer('Digite o e-mail de cobrança') })}
      />
      <TextField
        label={isCustomer ? 'Prazo de pagamento' : 'Prazo de pagamento (opcional)'}
        help="Em dias, de 0 a 365"
        inputMode="numeric"
        error={errors.condicao_pgto_dias?.message}
        {...register('condicao_pgto_dias', {
          required: forCustomer('Digite o prazo em dias'),
          validate: (text) =>
            !text || (/^\d{1,3}$/.test(text) && Number(text) <= 365) || 'Digite de 0 a 365 dias',
        })}
      />
      <SelectField
        label={isCustomer ? 'Forma de pagamento' : 'Forma de pagamento (opcional)'}
        placeholder="Escolha"
        options={PAYMENT_METHODS}
        error={errors.forma_pagamento?.message}
        {...register('forma_pagamento', { required: forCustomer('Escolha a forma de pagamento') })}
      />
    </>
  );
}
