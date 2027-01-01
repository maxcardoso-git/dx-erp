import { queryOptions } from '@tanstack/react-query';
import { api, unwrap } from './client';
import { pagedQuery } from './paging';
import type { paths } from './schema';

type Pending = paths['/api/app/v1/aprovacoes/pendentes'];
type Rules = paths['/api/admin/v1/alcadas'];

export type ApprovalRequest =
  Pending['get']['responses'][200]['content']['application/json']['items'][number];
export type Decision =
  paths['/api/app/v1/aprovacoes/{id}/decidir']['post']['requestBody']['content']['application/json'];
export type ApprovalRule =
  Rules['get']['responses'][200]['content']['application/json']['items'][number];
export type ApprovalRuleInput = Rules['post']['requestBody']['content']['application/json'];

export const pendingQuery = pagedQuery<ApprovalRequest>(['aprovacoes'], (cursor) =>
  unwrap(api.GET('/api/app/v1/aprovacoes/pendentes', { params: { query: { cursor } } })),
);

export const decide = (id: string, body: Decision): Promise<ApprovalRequest> =>
  unwrap(api.POST('/api/app/v1/aprovacoes/{id}/decidir', { params: { path: { id } }, body }));

export const contractQuery = (id: string) =>
  queryOptions({
    queryKey: ['contratos', id],
    queryFn: () => unwrap(api.GET('/api/app/v1/contratos/{id}', { params: { path: { id } } })),
  });

export const rulesQuery = queryOptions({
  queryKey: ['alcadas'],
  queryFn: async (): Promise<ApprovalRule[]> =>
    (await unwrap(api.GET('/api/admin/v1/alcadas'))).items,
});

export const createRule = (body: ApprovalRuleInput) =>
  unwrap(api.POST('/api/admin/v1/alcadas', { body }));

export const changeRule = (id: string, body: ApprovalRuleInput) =>
  unwrap(api.PUT('/api/admin/v1/alcadas/{id}', { params: { path: { id } }, body }));
