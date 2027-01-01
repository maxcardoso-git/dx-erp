import { useForm } from 'react-hook-form';
import {
  changeCostCenter,
  costCentersQuery,
  createCostCenter,
  type CostCenter,
} from '../../api/catalog';
import { CheckboxField } from '../../shared/ui/CheckboxField';
import { Form } from '../../shared/ui/Form';
import { TextField } from '../../shared/ui/TextField';
import { useSave } from '../../shared/useSave';
import { CatalogPage, type EditorProps } from './CatalogPage';

export function CostCentersPage() {
  return (
    <CatalogPage
      title="Centros de custo"
      createLabel="Criar centro de custo"
      empty="Os centros de custo criados aparecem aqui, na ordem do código."
      query={costCentersQuery}
      permission="catalog:taxonomia:admin"
      columns={[
        { header: 'Código', cell: ({ codigo }) => codigo },
        { header: 'Nome', cell: ({ nome }) => nome },
        { header: 'Situação', cell: ({ ativo }) => (ativo ? 'Ativo' : 'Inativo') },
      ]}
      nameOf={({ nome }) => nome}
      Editor={CostCenterEditor}
    />
  );
}

function CostCenterEditor({ item, onClose }: EditorProps<CostCenter>) {
  const { register, handleSubmit, setError, formState } = useForm({
    mode: 'onTouched',
    defaultValues: {
      codigo: item?.codigo ?? '',
      nome: item?.nome ?? '',
      ativo: item?.ativo ?? true,
    },
  });
  const { errors } = formState;
  const save = useSave({
    save: ({ codigo, nome, ativo }): Promise<unknown> =>
      item ? changeCostCenter(item.id, { nome, ativo }) : createCostCenter({ codigo, nome }),
    reload: costCentersQuery.queryKey,
    setError,
    onSaved: () => onClose(true),
  });
  return (
    <Form
      title={item ? `Alterar o centro de custo ${item.codigo}` : 'Criar centro de custo'}
      onSubmit={handleSubmit((values) => save.mutate(values))}
      onCancel={() => onClose(false)}
      error={save.error}
      busy={save.isPending}
      submitLabel={item ? 'Salvar alterações' : 'Criar centro de custo'}
    >
      {!item && (
        <TextField
          label="Código"
          help="Letras e números separados por ponto ou traço, como TI-01"
          error={errors.codigo?.message}
          {...register('codigo', { required: 'Digite o código' })}
        />
      )}
      <TextField
        label="Nome"
        error={errors.nome?.message}
        {...register('nome', { required: 'Digite o nome' })}
      />
      {item && <CheckboxField label="Centro de custo ativo" {...register('ativo')} />}
    </Form>
  );
}
