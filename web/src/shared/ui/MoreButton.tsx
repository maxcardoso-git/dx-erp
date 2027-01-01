import { Button } from './Button';

interface MoreButtonProps {
  query: {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => Promise<unknown>;
  };
}

/** Continuação de uma lista em páginas. */
export function MoreButton({ query }: MoreButtonProps) {
  if (!query.hasNextPage) return null;
  return (
    <div className="mt-4">
      <Button
        variant="secondary"
        busy={query.isFetchingNextPage}
        busyLabel="Carregando…"
        onClick={() => void query.fetchNextPage()}
      >
        Mostrar mais
      </Button>
    </div>
  );
}
