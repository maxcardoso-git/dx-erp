import { createCatalogStore } from '../modules/catalog/adapters/outbound/prisma-catalog-store.js';
import { FinancialCatalog } from '../modules/catalog/application/financial-catalog.js';
import { createPartnerStore } from '../modules/parties/adapters/outbound/prisma-partner-store.js';
import { PartnerRegistry } from '../modules/parties/application/partner-registry.js';
import type { CnpjLookup } from '../modules/parties/application/ports/parties.js';
import type { createPrismaClient } from '../shared/infrastructure/database.js';
import type { RegistryServices } from './app.js';

export interface RegistryOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  cnpjLookup: CnpjLookup;
}

/** Cadastros: clientes, fornecedores, plano de contas, centros de custo e alíquotas. */
export function composeRegistries({ prisma, cnpjLookup }: RegistryOptions): RegistryServices {
  return {
    partners: new PartnerRegistry(createPartnerStore(prisma), cnpjLookup),
    catalog: new FinancialCatalog(createCatalogStore(prisma)),
  };
}
