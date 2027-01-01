import { infiniteQueryOptions } from '@tanstack/react-query';

interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

type Load<T> = (cursor?: string) => Promise<Page<T>>;

/** Lista longa, que a pessoa continua com "Mostrar mais". */
export const pagedQuery = <T>(queryKey: unknown[], load: Load<T>) =>
  infiniteQueryOptions({
    queryKey,
    queryFn: ({ pageParam }) => load(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });

/** Lista curta, que a tela mostra inteira. */
export async function loadAll<T>(load: Load<T>): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await load(cursor);
    items.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return items;
}
