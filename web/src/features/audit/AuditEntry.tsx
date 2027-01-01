import type { AuditRecord } from '../../api/audit';
import { formatDateTime } from '../../shared/format';
import { DataTable } from '../../shared/ui/DataTable';
import { actionLabel, ENTITIES, fieldLabel } from './labels';

const show = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return 'Vazio';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
};

const Value = ({ children }: { children: string }) => (
  <span className="whitespace-pre-wrap">{children}</span>
);

/** Só os campos que a ação mudou. */
function changesOf({ antes, depois }: AuditRecord) {
  const fields = new Set([...Object.keys(antes ?? {}), ...Object.keys(depois ?? {})]);
  return [...fields]
    .map((id) => ({ id, before: show(antes?.[id]), after: show(depois?.[id]) }))
    .filter(({ before, after }) => before !== after);
}

/** Quem fez, quando, e o que mudou (R16). */
export function AuditEntry({ record }: { record: AuditRecord }) {
  const { acao, entidade, entidade_id, usuario, ocorrido_em, ip } = record;
  const changes = changesOf(record);
  const author = usuario ? (usuario.nome ?? 'Usuário sem nome') : 'Sistema';
  return (
    <article className="rounded-panel border border-divider bg-surface p-4">
      <h2 className="font-semibold text-title">{actionLabel(acao)}</h2>
      <p>
        {author} · <time dateTime={ocorrido_em}>{formatDateTime(ocorrido_em)}</time>
      </p>
      <p className="break-words text-help text-muted">
        {ENTITIES[entidade] ?? entidade}
        {entidade_id && ` · ${entidade_id}`}
        {ip && ` · endereço ${ip}`}
      </p>
      {changes.length > 0 && (
        <details className="mt-2">
          <summary className="min-h-11 cursor-pointer py-2 text-link underline">
            Ver o que mudou
          </summary>
          <DataTable
            caption={`O que mudou: ${actionLabel(acao)}`}
            columns={[
              { header: 'Campo', cell: ({ id }) => fieldLabel(id) },
              { header: 'Antes', cell: ({ before }) => <Value>{before}</Value> },
              { header: 'Depois', cell: ({ after }) => <Value>{after}</Value> },
            ]}
            items={changes}
            empty=""
          />
        </details>
      )}
    </article>
  );
}
