import type { ReactNode } from 'react';

export interface Column<T> {
  header: string;
  cell: (item: T) => ReactNode;
  /** Número: alinhado à direita, com algarismos da mesma largura. */
  numeric?: boolean;
  /** Some em tela estreita. Só para o que também aparece ao abrir o item. */
  secondary?: boolean;
}

interface DataTableProps<T> {
  /** O que a tabela lista, para quem usa leitor de tela. */
  caption: string;
  columns: Column<T>[];
  items: T[];
  /** O que aparecerá aqui, quando não há itens. */
  empty: string;
}

const classOf = ({ numeric, secondary }: { numeric?: boolean; secondary?: boolean }): string =>
  [
    'px-3 py-2',
    numeric ? 'text-right tabular-nums' : 'text-left',
    secondary && 'hidden sm:table-cell',
  ]
    .filter(Boolean)
    .join(' ');

/** Tabela que rola sozinha quando não cabe, sem empurrar a página. */
export function DataTable<T extends { id: string }>({
  caption,
  columns,
  items,
  empty,
}: DataTableProps<T>) {
  if (items.length === 0) return <p className="mt-6">{empty}</p>;
  return (
    <div
      role="region"
      aria-label={caption}
      // Com foco, a tabela larga também rola pelo teclado.
      tabIndex={0}
      className="mt-6 overflow-x-auto rounded-panel border border-divider bg-surface"
    >
      <table className="w-full">
        <thead className="border-b border-divider text-control">
          <tr>
            {columns.map((column) => (
              <th key={column.header} scope="col" className={`${classOf(column)} font-semibold`}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-divider">
          {items.map((item) => (
            <tr key={item.id}>
              {columns.map((column) => (
                <td key={column.header} className={classOf(column)}>
                  {column.cell(item)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
