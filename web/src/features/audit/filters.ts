import type { AuditFilters } from '../../api/audit';
import { ENTITIES } from './labels';

const isDay = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value));

const isEntity = (value: unknown): value is string =>
  typeof value === 'string' && Object.hasOwn(ENTITIES, value);

/** Lê os filtros do endereço. O que não serve de filtro é ignorado, e a tela abre. */
export const toAuditFilters = ({ entidade, de, ate }: Record<string, unknown>): AuditFilters => ({
  entidade: isEntity(entidade) ? entidade : undefined,
  de: isDay(de) ? de : undefined,
  ate: isDay(ate) ? ate : undefined,
});
