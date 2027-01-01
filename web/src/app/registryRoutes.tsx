import { createRoute, type AnyRoute } from '@tanstack/react-router';
import { ApprovalRulesPage } from '../features/approvals/ApprovalRulesPage';
import { AccountsPage } from '../features/registries/AccountsPage';
import { BankDetailsPage } from '../features/registries/BankDetailsPage';
import { CostCentersPage } from '../features/registries/CostCentersPage';
import { NewPartner } from '../features/registries/NewPartner';
import { PartnerList } from '../features/registries/PartnerList';
import { PartnerPage } from '../features/registries/PartnerPage';
import { RegistriesHome, RegistriesLayout } from '../features/registries/RegistriesLayout';
import { TaxRatesPage } from '../features/registries/TaxRatesPage';

/** Telas de cadastro, com o menu delas. */
export function createRegistryRoutes<TParent extends AnyRoute>(parent: TParent) {
  const layout = createRoute({
    getParentRoute: () => parent,
    path: '/cadastros',
    component: RegistriesLayout,
  });
  const getParentRoute = () => layout;

  const home = createRoute({ getParentRoute, path: '/', component: RegistriesHome });
  const customers = createRoute({
    getParentRoute,
    path: '/clientes',
    component: () => <PartnerList group="clientes" />,
  });
  const newCustomer = createRoute({
    getParentRoute,
    path: '/clientes/novo',
    component: () => <NewPartner group="clientes" />,
  });
  const customer = createRoute({
    getParentRoute,
    path: '/clientes/$id',
    component: function Customer() {
      const { id } = customer.useParams();
      return <PartnerPage key={id} group="clientes" id={id} />;
    },
  });
  const suppliers = createRoute({
    getParentRoute,
    path: '/fornecedores',
    component: () => <PartnerList group="fornecedores" />,
  });
  const newSupplier = createRoute({
    getParentRoute,
    path: '/fornecedores/novo',
    component: () => <NewPartner group="fornecedores" />,
  });
  const supplier = createRoute({
    getParentRoute,
    path: '/fornecedores/$id',
    component: function Supplier() {
      const { id } = supplier.useParams();
      return <PartnerPage key={id} group="fornecedores" id={id} />;
    },
  });
  const bankDetails = createRoute({
    getParentRoute,
    path: '/fornecedores/$id/conta',
    component: function Bank() {
      const { id } = bankDetails.useParams();
      return <BankDetailsPage key={id} id={id} />;
    },
  });
  const accounts = createRoute({ getParentRoute, path: '/contas', component: AccountsPage });
  const costCenters = createRoute({
    getParentRoute,
    path: '/centros-custo',
    component: CostCentersPage,
  });
  const taxRates = createRoute({ getParentRoute, path: '/aliquotas', component: TaxRatesPage });
  const rules = createRoute({
    getParentRoute,
    path: '/regras-aprovacao',
    component: ApprovalRulesPage,
  });

  return layout.addChildren([
    home,
    customers,
    newCustomer,
    customer,
    suppliers,
    newSupplier,
    supplier,
    bankDetails,
    accounts,
    costCenters,
    taxRates,
    rules,
  ]);
}
