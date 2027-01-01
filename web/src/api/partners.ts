import { queryOptions } from '@tanstack/react-query';
import { api, unwrap } from './client';
import { pagedQuery } from './paging';
import type { paths } from './schema';

type Customers = paths['/api/admin/v1/clientes'];
type Suppliers = paths['/api/admin/v1/fornecedores'];
type BankPath = paths['/api/admin/v1/fornecedores/{id}/dados-bancarios'];

export type PartnerGroup = 'clientes' | 'fornecedores';
export type Partner =
  Customers['get']['responses'][200]['content']['application/json']['items'][number];
export type NewCustomer = Customers['post']['requestBody']['content']['application/json'];
export type NewSupplier = Suppliers['post']['requestBody']['content']['application/json'];
export type PartnerChange =
  paths['/api/admin/v1/clientes/{id}']['patch']['requestBody']['content']['application/json'];
export type BankDetails = BankPath['get']['responses'][200]['content']['application/json'];
export type BankChange = BankPath['put']['requestBody']['content']['application/json'];

const LIST = {
  clientes: '/api/admin/v1/clientes',
  fornecedores: '/api/admin/v1/fornecedores',
} as const;
const ONE = {
  clientes: '/api/admin/v1/clientes/{id}',
  fornecedores: '/api/admin/v1/fornecedores/{id}',
} as const;

/** Início da chave de toda consulta de parceiro: a mudança de um afeta a lista, a ficha e a conta. */
export const PARTNERS_KEY = ['parceiros'];

export const partnersQuery = (group: PartnerGroup) =>
  pagedQuery<Partner>([...PARTNERS_KEY, group], (cursor) =>
    unwrap(api.GET(LIST[group], { params: { query: { cursor } } })),
  );

export const partnerQuery = (group: PartnerGroup, id: string) =>
  queryOptions({
    queryKey: [...PARTNERS_KEY, group, id],
    queryFn: (): Promise<Partner> => unwrap(api.GET(ONE[group], { params: { path: { id } } })),
  });

export const createCustomer = (body: NewCustomer): Promise<Partner> =>
  unwrap(api.POST('/api/admin/v1/clientes', { body }));

export const createSupplier = (body: NewSupplier): Promise<Partner> =>
  unwrap(api.POST('/api/admin/v1/fornecedores', { body }));

export const changePartner = (
  group: PartnerGroup,
  id: string,
  body: PartnerChange,
): Promise<Partner> => unwrap(api.PATCH(ONE[group], { params: { path: { id } }, body }));

export const lookupCnpj = (cnpj: string) =>
  unwrap(api.GET('/api/admin/v1/cnpj/{cnpj}', { params: { path: { cnpj } } }));

export const bankDetailsQuery = (id: string) =>
  queryOptions({
    queryKey: [...PARTNERS_KEY, 'fornecedores', id, 'conta'],
    queryFn: () =>
      unwrap(
        api.GET('/api/admin/v1/fornecedores/{id}/dados-bancarios', { params: { path: { id } } }),
      ),
  });

export const changeBankDetails = (id: string, body: BankChange) =>
  unwrap(
    api.PUT('/api/admin/v1/fornecedores/{id}/dados-bancarios', { params: { path: { id } }, body }),
  );

export const confirmBankDetails = (id: string, version: number) =>
  unwrap(
    api.POST('/api/admin/v1/fornecedores/{id}/dados-bancarios/confirmar', {
      params: { path: { id } },
      body: { version },
    }),
  );
