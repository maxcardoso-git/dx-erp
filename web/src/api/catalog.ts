import { queryOptions } from '@tanstack/react-query';
import { api, unwrap } from './client';
import { loadAll } from './paging';
import type { paths } from './schema';

type Accounts = paths['/api/admin/v1/plano-contas'];
type CostCenters = paths['/api/admin/v1/centros-custo'];
type TaxRates = paths['/api/admin/v1/parametros-fiscais'];

export type Account =
  Accounts['get']['responses'][200]['content']['application/json']['items'][number];
export type NewAccount = Accounts['post']['requestBody']['content']['application/json'];
export type AccountChange =
  paths['/api/admin/v1/plano-contas/{id}']['patch']['requestBody']['content']['application/json'];
export type CostCenter =
  CostCenters['get']['responses'][200]['content']['application/json']['items'][number];
export type NewCostCenter = CostCenters['post']['requestBody']['content']['application/json'];
export type CostCenterChange =
  paths['/api/admin/v1/centros-custo/{id}']['patch']['requestBody']['content']['application/json'];
export type TaxRate =
  TaxRates['get']['responses'][200]['content']['application/json']['items'][number];
export type TaxRateInput = TaxRates['post']['requestBody']['content']['application/json'];

const limit = 200;

export const accountsQuery = queryOptions({
  queryKey: ['contas'],
  queryFn: () =>
    loadAll<Account>((cursor) =>
      unwrap(api.GET('/api/admin/v1/plano-contas', { params: { query: { limit, cursor } } })),
    ),
});

export const createAccount = (body: NewAccount) =>
  unwrap(api.POST('/api/admin/v1/plano-contas', { body }));

export const changeAccount = (id: string, body: AccountChange) =>
  unwrap(api.PATCH('/api/admin/v1/plano-contas/{id}', { params: { path: { id } }, body }));

export const deleteAccount = (id: string) =>
  unwrap(api.DELETE('/api/admin/v1/plano-contas/{id}', { params: { path: { id } } }));

export const costCentersQuery = queryOptions({
  queryKey: ['centros-custo'],
  queryFn: () =>
    loadAll<CostCenter>((cursor) =>
      unwrap(api.GET('/api/admin/v1/centros-custo', { params: { query: { limit, cursor } } })),
    ),
});

export const createCostCenter = (body: NewCostCenter) =>
  unwrap(api.POST('/api/admin/v1/centros-custo', { body }));

export const changeCostCenter = (id: string, body: CostCenterChange) =>
  unwrap(api.PATCH('/api/admin/v1/centros-custo/{id}', { params: { path: { id } }, body }));

export const taxRatesQuery = queryOptions({
  queryKey: ['aliquotas'],
  queryFn: () =>
    loadAll<TaxRate>((cursor) =>
      unwrap(api.GET('/api/admin/v1/parametros-fiscais', { params: { query: { limit, cursor } } })),
    ),
});

export const createTaxRate = (body: TaxRateInput) =>
  unwrap(api.POST('/api/admin/v1/parametros-fiscais', { body }));

export const changeTaxRate = (id: string, body: TaxRateInput) =>
  unwrap(api.PUT('/api/admin/v1/parametros-fiscais/{id}', { params: { path: { id } }, body }));
