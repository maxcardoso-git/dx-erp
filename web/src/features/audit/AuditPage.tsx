import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { auditQuery, verifyAudit, type AuditFilters } from '../../api/audit';
import { Button } from '../../shared/ui/Button';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { LoadState } from '../../shared/ui/LoadState';
import { MoreButton } from '../../shared/ui/MoreButton';
import { PageTitle } from '../../shared/ui/PageTitle';
import { SelectField } from '../../shared/ui/SelectField';
import { TextField } from '../../shared/ui/TextField';
import { AuditEntry } from './AuditEntry';
import { ENTITIES } from './labels';

interface AuditPageProps {
  /** Ficam no endereço da tela: voltar e recarregar mantêm a consulta. */
  filters: AuditFilters;
  onFilter: (filters: AuditFilters) => void;
}

export function AuditPage({ filters, onFilter }: AuditPageProps) {
  const records = useInfiniteQuery(auditQuery(filters));
  const filtered = Object.values(filters).some(Boolean);
  return (
    <div className="max-w-200">
      <PageTitle>Auditoria</PageTitle>
      <p className="mt-4">
        Toda ação sensível fica registrada, da mais nova para a mais antiga. Ninguém altera nem
        apaga um registro.
      </p>
      <ChainCheck />
      {/* A chave refaz os campos quando o endereço muda, como ao voltar. */}
      <Filters key={JSON.stringify(filters)} filters={filters} onFilter={onFilter} />
      <LoadState query={records}>
        {(items) =>
          items.length === 0 ? (
            <div className="mt-6">
              <p className="mb-4">
                {filtered
                  ? 'Nenhum resultado para estes filtros'
                  : 'As ações registradas aparecem aqui.'}
              </p>
              {filtered && (
                <Button variant="secondary" onClick={() => onFilter({})}>
                  Limpar filtros
                </Button>
              )}
            </div>
          ) : (
            <ul aria-label="Registros" className="mt-6 grid gap-4">
              {items.map((record) => (
                <li key={record.id}>
                  <AuditEntry record={record} />
                </li>
              ))}
            </ul>
          )
        }
      </LoadState>
      <MoreButton query={records} />
    </div>
  );
}

function Filters({ filters, onFilter }: AuditPageProps) {
  const { register, handleSubmit, getValues, formState } = useForm({
    defaultValues: {
      entidade: filters.entidade ?? '',
      de: filters.de ?? '',
      ate: filters.ate ?? '',
    },
  });
  return (
    <form
      noValidate
      aria-label="Filtros"
      onSubmit={(event) =>
        void handleSubmit(({ entidade, de, ate }) =>
          onFilter({
            entidade: entidade || undefined,
            de: de || undefined,
            ate: ate || undefined,
          }),
        )(event)
      }
      className="mt-6 grid gap-4 sm:grid-cols-3"
    >
      <SelectField
        label="Tipo de registro"
        placeholder="Todos"
        options={ENTITIES}
        {...register('entidade')}
      />
      <TextField label="De" type="date" {...register('de')} />
      <TextField
        label="Até"
        type="date"
        error={formState.errors.ate?.message}
        {...register('ate', {
          validate: (ate) =>
            !ate || ate >= getValues('de') || 'O fim não pode ser antes do início',
        })}
      />
      <div className="sm:col-span-3">
        <Button>Filtrar registros</Button>
      </div>
    </form>
  );
}

/** Confere na hora se alguém mexeu na sequência. A conferência diária continua no Backend. */
function ChainCheck() {
  const check = useMutation({ mutationFn: verifyAudit });
  return (
    <section
      aria-label="Conferência da auditoria"
      className="mt-6 rounded-panel border border-divider bg-surface p-4"
    >
      <ErrorNotice error={check.error} />
      <div role="status">
        {check.data && (
          <p className={`mb-4 font-semibold ${check.data.integra ? 'text-success' : 'text-danger'}`}>
            {check.data.integra
              ? `Nenhum registro foi alterado. Registros conferidos: ${check.data.registros_conferidos}.`
              : `Atenção: a sequência foi alterada a partir do registro ${check.data.quebrada_em}. Avise o responsável pela segurança.`}
          </p>
        )}
      </div>
      <Button
        variant="secondary"
        busy={check.isPending}
        busyLabel="Conferindo…"
        onClick={() => check.mutate()}
      >
        Conferir se algum registro foi alterado
      </Button>
    </section>
  );
}
