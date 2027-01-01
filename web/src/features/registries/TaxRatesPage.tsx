import { useForm } from 'react-hook-form';
import { changeTaxRate, createTaxRate, taxRatesQuery, type TaxRate } from '../../api/catalog';
import { formatDate, fractionToPercent, orNull, percentToFraction } from '../../shared/format';
import { Form } from '../../shared/ui/Form';
import { SelectField } from '../../shared/ui/SelectField';
import { TextField } from '../../shared/ui/TextField';
import { useSave } from '../../shared/useSave';
import { CatalogPage, type EditorProps } from './CatalogPage';
import { TAXES } from './labels';

export function TaxRatesPage() {
  return (
    <CatalogPage
      title="Alíquotas"
      intro="A margem dos contratos usa só as alíquotas sem município nem serviço. Ao mudar uma, a margem é refeita."
      createLabel="Criar alíquota"
      empty="As alíquotas criadas aparecem aqui, por imposto."
      query={taxRatesQuery}
      permission="catalog:fiscal:admin"
      columns={[
        { header: 'Imposto', cell: ({ tributo }) => TAXES[tributo] },
        {
          header: 'Alíquota',
          cell: ({ aliquota }) => `${fractionToPercent(aliquota)}%`,
          numeric: true,
        },
        { header: 'Vale desde', cell: ({ vigencia_inicio }) => formatDate(vigencia_inicio) },
        {
          header: 'Vale até',
          cell: ({ vigencia_fim }) => (vigencia_fim ? formatDate(vigencia_fim) : 'Sem fim'),
        },
        { header: 'Município', cell: ({ municipio_ibge }) => municipio_ibge ?? 'Todos' },
        { header: 'Serviço', cell: ({ servico_codigo }) => servico_codigo ?? 'Todos' },
      ]}
      nameOf={({ tributo, vigencia_inicio }) =>
        `${TAXES[tributo]} desde ${formatDate(vigencia_inicio)}`
      }
      Editor={TaxRateEditor}
    />
  );
}

function TaxRateEditor({ item, onClose }: EditorProps<TaxRate>) {
  const { register, handleSubmit, setError, formState } = useForm({
    mode: 'onTouched',
    defaultValues: {
      tributo: item?.tributo ?? 'ISS',
      aliquota: item ? fractionToPercent(item.aliquota) : '',
      vigencia_inicio: item?.vigencia_inicio ?? '',
      vigencia_fim: item?.vigencia_fim ?? '',
      municipio_ibge: item?.municipio_ibge ?? '',
      servico_codigo: item?.servico_codigo ?? '',
    },
  });
  const { errors } = formState;
  const save = useSave({
    save: (values) => {
      const body = {
        tributo: values.tributo,
        // O campo só passa com um percentual que se converte.
        aliquota: percentToFraction(values.aliquota) ?? '',
        vigencia_inicio: values.vigencia_inicio,
        vigencia_fim: orNull(values.vigencia_fim),
        municipio_ibge: orNull(values.municipio_ibge),
        servico_codigo: orNull(values.servico_codigo),
      };
      return item ? changeTaxRate(item.id, body) : createTaxRate(body);
    },
    reload: taxRatesQuery.queryKey,
    setError,
    onSaved: () => onClose(true),
  });
  return (
    <Form
      title={item ? 'Alterar alíquota' : 'Criar alíquota'}
      onSubmit={handleSubmit((values) => save.mutate(values))}
      onCancel={() => onClose(false)}
      error={save.error}
      busy={save.isPending}
      submitLabel={item ? 'Salvar alterações' : 'Criar alíquota'}
    >
      <SelectField label="Imposto" options={TAXES} {...register('tributo')} />
      <TextField
        label="Alíquota"
        help="Em %, com até 4 casas, como 0,65"
        inputMode="decimal"
        error={errors.aliquota?.message}
        {...register('aliquota', {
          validate: (text) =>
            percentToFraction(text) !== null || 'Digite de 0 a 100, com vírgula, como 0,65',
        })}
      />
      <TextField
        label="Vale desde"
        type="date"
        error={errors.vigencia_inicio?.message}
        {...register('vigencia_inicio', { required: 'Escolha o primeiro dia' })}
      />
      <TextField
        label="Vale até (opcional)"
        help="Último dia em que vale. Em branco, não tem fim"
        type="date"
        error={errors.vigencia_fim?.message}
        {...register('vigencia_fim')}
      />
      <TextField
        label="Município (opcional)"
        help="Código do IBGE, com 7 números"
        inputMode="numeric"
        error={errors.municipio_ibge?.message}
        {...register('municipio_ibge')}
      />
      <TextField
        label="Código do serviço (opcional)"
        error={errors.servico_codigo?.message}
        {...register('servico_codigo')}
      />
    </Form>
  );
}
