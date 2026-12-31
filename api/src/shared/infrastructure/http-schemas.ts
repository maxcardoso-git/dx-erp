import { z } from 'zod';

// Peças de entrada e saída comuns às rotas de todos os módulos.

export const idParams = z.object({ id: z.uuid() });
export const empty = z.null().describe('Sem conteúdo');

export const pageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.uuid().optional(),
});

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), next_cursor: z.uuid().nullable() });

/** Página cheia pode ter continuação, a partir do último item. */
export function nextCursor(found: Array<{ id: string }>, limit: number): string | null {
  return found.length === limit ? (found.at(-1)?.id ?? null) : null;
}

/** Só os campos enviados: o que não veio não apaga o que já estava gravado. */
export function onlyDefined<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}
