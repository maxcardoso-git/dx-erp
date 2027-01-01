/** Pares de nome e valor de um registro. Valor vazio aparece como "Não informado". */
export function Details({ items }: { items: Record<string, string | null> }) {
  return (
    <dl className="grid gap-4 sm:grid-cols-2">
      {Object.entries(items).map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt className="text-help text-muted">{name}</dt>
          <dd className="break-words">{value ?? 'Não informado'}</dd>
        </div>
      ))}
    </dl>
  );
}
