import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { partnersQuery, type Partner, type PartnerGroup } from '../../api/partners';
import { formatCnpj } from '../../shared/format';
import { buttonLink } from '../../shared/ui/Button';
import { DataTable, type Column } from '../../shared/ui/DataTable';
import { LoadState } from '../../shared/ui/LoadState';
import { MoreButton } from '../../shared/ui/MoreButton';
import { PageTitle } from '../../shared/ui/PageTitle';
import { usePermissions } from '../access/permissions';
import { PARTNER_ROLES, PARTNER_STATUS } from './labels';
import { PARTNER_GROUPS } from './partnerGroups';

export function PartnerList({ group }: { group: PartnerGroup }) {
  const { can } = usePermissions();
  const partners = useInfiniteQuery(partnersQuery(group));
  const { title, create, empty, paths, permissions } = PARTNER_GROUPS[group];

  const columns: Column<Partner>[] = [
    {
      header: 'Razão social',
      cell: ({ id, razao_social }) => (
        <Link
          to={paths.one}
          params={{ id }}
          className="inline-flex min-h-11 items-center text-link underline"
        >
          {razao_social}
        </Link>
      ),
    },
    {
      header: 'CNPJ',
      cell: ({ cnpj }) => <span className="whitespace-nowrap">{formatCnpj(cnpj)}</span>,
    },
    {
      header: 'Tipo',
      cell: ({ papeis }) => papeis.map((papel) => PARTNER_ROLES[papel]).join(', '),
      secondary: true,
    },
    { header: 'Situação', cell: ({ status }) => PARTNER_STATUS[status], secondary: true },
  ];

  return (
    <>
      <PageTitle>{title}</PageTitle>
      {can(permissions.create) && (
        <p className="mt-6">
          <Link to={paths.create} className={buttonLink}>
            {create}
          </Link>
        </p>
      )}
      <LoadState query={partners}>
        {(items) => <DataTable caption={title} columns={columns} items={items} empty={empty} />}
      </LoadState>
      <MoreButton query={partners} />
    </>
  );
}
