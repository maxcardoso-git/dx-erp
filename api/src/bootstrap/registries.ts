import { createCatalogStore } from '../modules/catalog/adapters/outbound/prisma-catalog-store.js';
import { FinancialCatalog } from '../modules/catalog/application/financial-catalog.js';
import { approverDirectory } from '../modules/identity/adapters/outbound/approver-directory.js';
import type { Authentication } from '../modules/identity/application/authentication.js';
import {
  BANK_NOTICE_JOB,
  createBankNoticeJob,
  createBankStore,
  createPayeeGuard,
} from '../modules/parties/adapters/outbound/prisma-bank-store.js';
import { createPartnerStore } from '../modules/parties/adapters/outbound/prisma-partner-store.js';
import { BankRegistry } from '../modules/parties/application/bank-registry.js';
import { PartnerRegistry } from '../modules/parties/application/partner-registry.js';
import type { AdministratorDirectory, PayeeGuard, SecondFactor } from '../modules/parties/application/ports/bank.js';
import type { CnpjLookup } from '../modules/parties/application/ports/parties.js';
import type { createPrismaClient, Transaction } from '../shared/infrastructure/database.js';
import type { Mailer } from '../shared/infrastructure/mailer.js';
import type { JobHandler } from '../shared/infrastructure/queue.js';
import { createSecrets } from '../shared/infrastructure/secrets.js';
import type { RegistryServices } from './app.js';

export interface RegistryOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  cnpjLookup: CnpjLookup;
  mailer: Mailer;
  masterKey: Buffer;
  appUrl: string;
  authentication: Authentication;
  now?: () => Date;
}

const administrators: AdministratorDirectory<Transaction> = {
  administrators: (tx) => approverDirectory.membersOf(tx, ['ADMINISTRADOR'], null),
  emailOf: approverDirectory.emailOf,
};

/**
 * Cadastros: clientes, fornecedores, plano de contas, centros de custo e alíquotas.
 * `payees` é para o módulo de pagamentos conferir o favorecido.
 */
export function composeRegistries({
  prisma,
  cnpjLookup,
  mailer,
  masterKey,
  appUrl,
  authentication,
  now = () => new Date(),
}: RegistryOptions): {
  services: RegistryServices;
  payees: PayeeGuard<Transaction>;
  jobs: Record<string, JobHandler>;
} {
  const secrets = createSecrets(masterKey);
  const secondFactor: SecondFactor = {
    confirm: (principal, code, origin) => authentication.confirmSecondFactor(principal, code, origin),
  };
  return {
    services: {
      partners: new PartnerRegistry(createPartnerStore(prisma), cnpjLookup),
      bank: new BankRegistry(createBankStore(prisma, secrets, administrators), secondFactor, now),
      catalog: new FinancialCatalog(createCatalogStore(prisma)),
    },
    payees: createPayeeGuard(secrets),
    jobs: {
      [BANK_NOTICE_JOB]: createBankNoticeJob({ prisma, mailer, directory: administrators, appUrl }),
    },
  };
}
