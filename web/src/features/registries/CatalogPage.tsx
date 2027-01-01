import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { useState, type ComponentType, type ReactNode } from 'react';
import { Button } from '../../shared/ui/Button';
import { DataTable, type Column } from '../../shared/ui/DataTable';
import { LoadState } from '../../shared/ui/LoadState';
import { PageTitle } from '../../shared/ui/PageTitle';
import { SuccessNotice } from '../../shared/ui/SuccessNotice';
import { usePermissions, type Permission } from '../access/permissions';

export interface EditorProps<T> {
  /** Sem ele, o formulário cria um item. */
  item?: T;
  onClose: (saved: boolean) => void;
}

interface CatalogPageProps<T> {
  title: string;
  intro?: string;
  createLabel: string;
  empty: string;
  query: UseQueryOptions<T[], Error, T[], string[]>;
  /** Quem pode criar e alterar. Os outros só consultam. */
  permission: Permission;
  columns: Column<T>[];
  /** Como chamar o item nos botões dele. */
  nameOf: (item: T) => string;
  Editor: ComponentType<EditorProps<T>>;
  /** Outra ação do item, ao lado de "Alterar". */
  extraAction?: (item: T) => ReactNode;
}

/** Lista curta com o formulário de criar e alterar na mesma tela. */
export function CatalogPage<T extends { id: string }>({
  title,
  intro,
  createLabel,
  empty,
  query,
  permission,
  columns,
  nameOf,
  Editor,
  extraAction,
}: CatalogPageProps<T>) {
  const canChange = usePermissions().can(permission);
  const items = useQuery(query);
  const [editing, setEditing] = useState<{ item?: T } | null>(null);
  const [saved, setSaved] = useState(false);

  const open = (item?: T) => {
    setSaved(false);
    setEditing(item ? { item } : {});
  };
  const actions: Column<T> = {
    header: 'Ações',
    cell: (item) => (
      <div className="flex gap-2">
        <Button variant="secondary" label={`Alterar ${nameOf(item)}`} onClick={() => open(item)}>
          Alterar
        </Button>
        {extraAction?.(item)}
      </div>
    ),
  };

  return (
    <>
      <PageTitle>{title}</PageTitle>
      {intro && <p className="mt-4 max-w-160">{intro}</p>}
      <SuccessNotice message={saved ? 'Alterações salvas' : null} />
      {canChange && !editing && (
        <div className="mt-6">
          <Button onClick={() => open()}>{createLabel}</Button>
        </div>
      )}
      {editing && (
        <Editor
          key={editing.item?.id ?? 'novo'}
          {...editing}
          onClose={(changed) => {
            setEditing(null);
            setSaved(changed);
          }}
        />
      )}
      <LoadState query={items}>
        {(list) => (
          <DataTable
            caption={title}
            columns={canChange ? [...columns, actions] : columns}
            items={list}
            empty={empty}
          />
        )}
      </LoadState>
    </>
  );
}
