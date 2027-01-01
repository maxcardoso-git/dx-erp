import { api, unwrap } from './client';
import { pagedQuery } from './paging';
import type { paths } from './schema';

type Audit = paths['/api/admin/v1/auditoria']['get'];

export type AuditRecord = Audit['responses'][200]['content']['application/json']['items'][number];

export interface AuditFilters {
  entidade?: string | undefined;
  /** Primeiro dia, como 2026-01-31. */
  de?: string | undefined;
  /** Último dia, incluído na consulta. */
  ate?: string | undefined;
}

/** Meia-noite do dia, no horário de Brasília. */
const startOf = (day: string, daysLater = 0): string => {
  const date = new Date(`${day}T00:00:00-03:00`);
  date.setUTCDate(date.getUTCDate() + daysLater);
  return date.toISOString();
};

export const auditQuery = ({ entidade, de, ate }: AuditFilters) =>
  pagedQuery<AuditRecord>(['auditoria', { entidade, de, ate }], (cursor) =>
    unwrap(
      api.GET('/api/admin/v1/auditoria', {
        params: {
          query: {
            cursor,
            entidade,
            de: de && startOf(de),
            // A API não inclui o instante final.
            ate: ate && startOf(ate, 1),
          },
        },
      }),
    ),
  );

export const verifyAudit = () => unwrap(api.GET('/api/admin/v1/auditoria/verificar-cadeia'));
