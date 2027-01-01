import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useForm, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import {
  changePartner,
  partnerQuery,
  PARTNERS_KEY,
  type Partner,
  type PartnerGroup,
} from '../../api/partners';
import { formatCnpj } from '../../shared/format';
import { showFieldErrors } from '../../shared/serverErrors';
import { Button } from '../../shared/ui/Button';
import { Details } from '../../shared/ui/Details';
import { Form } from '../../shared/ui/Form';
import { LoadState } from '../../shared/ui/LoadState';
import { PageTitle } from '../../shared/ui/PageTitle';
import { SelectField } from '../../shared/ui/SelectField';
import { SuccessNotice } from '../../shared/ui/SuccessNotice';
import { usePermissions } from '../access/permissions';
import { PARTNER_ROLES, PARTNER_STATUS, PAYMENT_METHODS, TAX_REGIMES } from './labels';
import { PartnerFields } from './PartnerFields';
import { toBody, toValues, type PartnerValues } from './partnerForm';
import { PARTNER_GROUPS } from './partnerGroups';

export function PartnerPage({ group, id }: { group: PartnerGroup; id: string }) {
  const { can } = usePermissions();
  const query = useQuery(partnerQuery(group, id));
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const { title, edit, paths, permissions } = PARTNER_GROUPS[group];

  return (
    <>
      <p className="mb-4">
        <Link to={paths.list} className="text-link underline">
          Voltar para {title}
        </Link>
      </p>
      <PageTitle>{query.data?.razao_social ?? title}</PageTitle>
      <SuccessNotice message={saved ? 'Alterações salvas' : null} />
      <LoadState query={query}>
        {(partner) =>
          editing ? (
            <PartnerEditor
              group={group}
              partner={partner}
              onClose={(changed) => {
                setEditing(false);
                setSaved(changed);
              }}
            />
          ) : (
            <section
              aria-label="Dados do cadastro"
              className="mt-6 max-w-160 rounded-panel border border-divider bg-surface p-4 sm:p-6"
            >
              <PartnerDetails partner={partner} />
              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
                {can(permissions.update) && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSaved(false);
                      setEditing(true);
                    }}
                  >
                    {edit}
                  </Button>
                )}
                {group === 'fornecedores' && can('parties:banco:read') && (
                  <Link
                    to="/cadastros/fornecedores/$id/conta"
                    params={{ id }}
                    className="inline-flex min-h-11 items-center text-link underline"
                  >
                    Ver dados bancários
                  </Link>
                )}
              </div>
            </section>
          )
        }
      </LoadState>
    </>
  );
}

function PartnerDetails({ partner }: { partner: Partner }) {
  const { regime_tributario, condicao_pgto_dias, forma_pagamento } = partner;
  return (
    <Details
      items={{
        CNPJ: formatCnpj(partner.cnpj),
        Tipo: partner.papeis.map((papel) => PARTNER_ROLES[papel]).join(', '),
        Situação: PARTNER_STATUS[partner.status],
        'Nome fantasia': partner.nome_fantasia,
        'Inscrição municipal': partner.inscricao_municipal,
        'Regime tributário': regime_tributario && TAX_REGIMES[regime_tributario],
        'E-mail de cobrança': partner.email_cobranca,
        'Prazo de pagamento': condicao_pgto_dias === null ? null : `${condicao_pgto_dias} dias`,
        'Forma de pagamento': forma_pagamento && PAYMENT_METHODS[forma_pagamento],
      }}
    />
  );
}

interface EditorValues extends PartnerValues {
  status: Partner['status'];
  version: number;
}

interface PartnerEditorProps {
  group: PartnerGroup;
  partner: Partner;
  onClose: (changed: boolean) => void;
}

function PartnerEditor({ group, partner, onClose }: PartnerEditorProps) {
  const client = useQueryClient();
  const { register, handleSubmit, setError, formState } = useForm<EditorValues>({
    mode: 'onTouched',
    // A versão fica a do momento em que a pessoa abriu: a mudança de outra não é desfeita sem aviso.
    defaultValues: { ...toValues(partner), status: partner.status, version: partner.version },
  });
  const save = useMutation({
    mutationFn: ({ status, version, ...values }: EditorValues) =>
      changePartner(group, partner.id, { version, status, ...toBody(values) }),
    onSuccess: () => onClose(true),
    onError: (error) => showFieldErrors(error, setError),
    onSettled: () => client.invalidateQueries({ queryKey: PARTNERS_KEY }),
  });

  return (
    <Form
      title={PARTNER_GROUPS[group].edit}
      onSubmit={handleSubmit((values) => save.mutate(values))}
      onCancel={() => onClose(false)}
      error={save.error}
      busy={save.isPending}
      submitLabel="Salvar alterações"
    >
      <PartnerFields
        // O formulário tem todos os campos comuns, e mais a situação e a versão.
        register={register as unknown as UseFormRegister<PartnerValues>}
        errors={formState.errors as FieldErrors<PartnerValues>}
        isCustomer={partner.papeis.includes('CLIENTE')}
        isContractor={partner.papeis.includes('PJ')}
      />
      <SelectField
        label="Situação"
        help="Bloqueado não recebe pagamentos"
        options={PARTNER_STATUS}
        {...register('status')}
      />
    </Form>
  );
}
