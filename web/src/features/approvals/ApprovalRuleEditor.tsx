import { useFieldArray, useForm } from 'react-hook-form';
import { changeRule, createRule, rulesQuery, type ApprovalRule } from '../../api/approvals';
import { moneyToInput, parseMoney } from '../../shared/format';
import { Button } from '../../shared/ui/Button';
import { CheckboxField } from '../../shared/ui/CheckboxField';
import { Form } from '../../shared/ui/Form';
import { SelectField } from '../../shared/ui/SelectField';
import { TextField } from '../../shared/ui/TextField';
import { useSave } from '../../shared/useSave';
import type { EditorProps } from '../registries/CatalogPage';
import { DOCUMENT_TYPES, PROFILES } from './labels';

/** Os perfis que o Backend aceita como aprovadores. */
const APPROVERS = ['FINANCEIRO', 'ADMINISTRADOR', 'GESTOR_CONTRATO'] as const;
const MAX_LEVELS = 5;

const isMoney = (text: string): boolean => parseMoney(text) !== null;

const toValues = (rule?: ApprovalRule) => ({
  tipo_documento: rule?.tipo_documento ?? 'CONTRATO',
  faixa_min: moneyToInput(rule?.faixa_min ?? '0.00'),
  faixa_max: moneyToInput(rule?.faixa_max ?? ''),
  prazo_horas: String(rule?.prazo_horas ?? 48),
  niveis: rule?.niveis ?? [{ aprovadores: [] }],
});

const toBody = ({ faixa_min, faixa_max, prazo_horas, ...rest }: ReturnType<typeof toValues>) => ({
  ...rest,
  // Os campos só passam com valores que se convertem.
  faixa_min: parseMoney(faixa_min) ?? '',
  faixa_max: parseMoney(faixa_max),
  prazo_horas: Number(prazo_horas),
});

export function ApprovalRuleEditor({ item, onClose }: EditorProps<ApprovalRule>) {
  const { register, handleSubmit, setError, control, formState } = useForm({
    mode: 'onTouched',
    defaultValues: toValues(item),
  });
  const levels = useFieldArray({ control, name: 'niveis' });
  const { errors } = formState;
  const save = useSave({
    save: (values) => (item ? changeRule(item.id, toBody(values)) : createRule(toBody(values))),
    reload: rulesQuery.queryKey,
    setError,
    onSaved: () => onClose(true),
  });

  return (
    <Form
      title={item ? 'Alterar regra' : 'Criar regra'}
      onSubmit={handleSubmit((values) => save.mutate(values))}
      onCancel={() => onClose(false)}
      error={save.error}
      busy={save.isPending}
      submitLabel={item ? 'Salvar alterações' : 'Criar regra'}
    >
      <SelectField
        label="Documento"
        help="Na previsão do contrato, a faixa é em pontos de margem, e não em reais"
        options={DOCUMENT_TYPES}
        {...register('tipo_documento')}
      />
      <TextField
        label="Valor mínimo"
        help="Em reais, como 5.000,01"
        inputMode="decimal"
        error={errors.faixa_min?.message}
        {...register('faixa_min', {
          validate: (text) => isMoney(text) || 'Digite um valor, como 5.000,01',
        })}
      />
      <TextField
        label="Valor máximo (opcional)"
        help="Em branco, não há limite"
        inputMode="decimal"
        error={errors.faixa_max?.message}
        {...register('faixa_max', {
          validate: (text) => !text || isMoney(text) || 'Digite um valor, como 5.000,00',
        })}
      />
      <TextField
        label="Prazo de cada nível"
        help="Em horas, de 1 a 720. Depois dele, o pedido sobe de nível ou os aprovadores são avisados"
        inputMode="numeric"
        error={errors.prazo_horas?.message}
        {...register('prazo_horas', {
          validate: (text) =>
            (/^\d{1,3}$/.test(text) && Number(text) >= 1 && Number(text) <= 720) ||
            'Digite de 1 a 720 horas',
        })}
      />
      {levels.fields.map((field, index) => (
        <fieldset key={field.id} aria-describedby={`erro-${field.id}`}>
          <legend className="text-control font-semibold">
            Nível {index + 1}: quem pode aprovar
          </legend>
          {APPROVERS.map((profile) => (
            <CheckboxField
              key={profile}
              label={PROFILES[profile]}
              value={profile}
              {...register(`niveis.${index}.aprovadores`, {
                validate: (chosen) => chosen.length > 0 || 'Escolha ao menos um perfil',
              })}
            />
          ))}
          <p id={`erro-${field.id}`} className="text-help text-danger">
            {errors.niveis?.[index]?.aprovadores?.message}
          </p>
          {levels.fields.length > 1 && (
            <Button
              variant="secondary"
              label={`Remover nível ${index + 1}`}
              onClick={() => levels.remove(index)}
            >
              Remover nível
            </Button>
          )}
        </fieldset>
      ))}
      {levels.fields.length < MAX_LEVELS && (
        <div>
          <Button variant="secondary" onClick={() => levels.append({ aprovadores: [] })}>
            Acrescentar nível
          </Button>
        </div>
      )}
    </Form>
  );
}
