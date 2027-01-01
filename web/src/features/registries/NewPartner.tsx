import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useForm, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import {
  createCustomer,
  createSupplier,
  lookupCnpj,
  PARTNERS_KEY,
  type NewSupplier,
  type PartnerGroup,
} from '../../api/partners';
import { showFieldErrors } from '../../shared/serverErrors';
import { Button } from '../../shared/ui/Button';
import { Form } from '../../shared/ui/Form';
import { PageTitle } from '../../shared/ui/PageTitle';
import { SelectField } from '../../shared/ui/SelectField';
import { TextField } from '../../shared/ui/TextField';
import { PARTNER_ROLES } from './labels';
import { PartnerFields } from './PartnerFields';
import { toBody, toValues, type PartnerValues } from './partnerForm';
import { PARTNER_GROUPS } from './partnerGroups';

interface NewPartnerValues extends PartnerValues {
  cnpj: string;
  papel: NewSupplier['papel'];
}

const SUPPLIER_ROLES = { FORNECEDOR: PARTNER_ROLES.FORNECEDOR, PJ: PARTNER_ROLES.PJ };

export function NewPartner({ group }: { group: PartnerGroup }) {
  const { create, paths } = PARTNER_GROUPS[group];
  const client = useQueryClient();
  const navigate = useNavigate();
  const { register, handleSubmit, setError, setValue, trigger, getValues, watch, formState } =
    useForm<NewPartnerValues>({
      mode: 'onTouched',
      defaultValues: { ...toValues(), cnpj: '', papel: 'FORNECEDOR' },
    });
  const { errors } = formState;

  const save = useMutation({
    mutationFn: ({ cnpj, papel, ...values }: NewPartnerValues) => {
      const body = { cnpj: cnpj.trim(), ...toBody(values) };
      return group === 'clientes' ? createCustomer(body) : createSupplier({ ...body, papel });
    },
    onSuccess: async ({ id }) => {
      await client.invalidateQueries({ queryKey: PARTNERS_KEY });
      await navigate({ to: paths.one, params: { id } });
    },
    onError: (error) => showFieldErrors(error, setError),
  });
  const lookup = useMutation({
    mutationFn: lookupCnpj,
    onSuccess: ({ razao_social }) =>
      setValue('razao_social', razao_social, { shouldValidate: true }),
  });

  const search = async () => {
    save.reset();
    if (await trigger('cnpj', { shouldFocus: true })) lookup.mutate(getValues('cnpj').trim());
  };

  return (
    <>
      <PageTitle>{create}</PageTitle>
      <Form
        onSubmit={handleSubmit((values) => {
          lookup.reset();
          save.mutate(values);
        })}
        onCancel={() => void navigate({ to: paths.list })}
        error={save.error ?? lookup.error}
        busy={save.isPending}
        submitLabel={create}
      >
        {group === 'fornecedores' && (
          <SelectField label="Tipo" options={SUPPLIER_ROLES} {...register('papel')} />
        )}
        <TextField
          label="CNPJ"
          help="Com ou sem pontuação, como 11.222.333/0001-81"
          error={errors.cnpj?.message}
          {...register('cnpj', { required: 'Digite o CNPJ' })}
        />
        <div>
          <Button
            variant="secondary"
            busy={lookup.isPending}
            busyLabel="Buscando…"
            onClick={() => void search()}
          >
            Buscar razão social
          </Button>
          <p role="status" className="text-help">
            {lookup.data && `Situação do CNPJ: ${lookup.data.situacao}`}
          </p>
        </div>
        <PartnerFields
          // O formulário tem todos os campos comuns, e mais o CNPJ e o tipo.
          register={register as unknown as UseFormRegister<PartnerValues>}
          errors={errors as FieldErrors<PartnerValues>}
          isCustomer={group === 'clientes'}
          isContractor={group === 'fornecedores' && watch('papel') === 'PJ'}
        />
      </Form>
    </>
  );
}
