import type { ApprovalGate } from '../modules/approvals/application/ports/approvals.js';
import { payableTitles } from '../modules/billing/adapters/outbound/payable-titles.js';
import type { TitleHold } from '../modules/billing/application/ports/billing.js';
import type { PayeeGuard } from '../modules/parties/application/ports/bank.js';
import { createBatchDecisionConsumer } from '../modules/payables/adapters/outbound/batch-decision-consumer.js';
import {
  createBatchStore,
  createTitleHold,
  SEND_REMITTANCE_JOB,
} from '../modules/payables/adapters/outbound/prisma-batch-store.js';
import { PaymentBatches } from '../modules/payables/application/payment-batches.js';
import type { PaymentBank } from '../modules/payables/application/ports/payables.js';
import {
  createAccountStore,
  createCompanyAccounts,
} from '../modules/treasury/adapters/outbound/prisma-account-store.js';
import { AccountRegistry } from '../modules/treasury/application/account-registry.js';
import type { createPrismaClient, Transaction } from '../shared/infrastructure/database.js';
import type { EventConsumer, JobHandler } from '../shared/infrastructure/queue.js';
import { createSecrets } from '../shared/infrastructure/secrets.js';
import type { PaymentServices } from './app.js';

export interface PaymentOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  approvals: ApprovalGate<Transaction>;
  payees: PayeeGuard<Transaction>;
  bank: PaymentBank;
  masterKey: Buffer;
  now?: () => Date;
}

/** Contas da empresa e lotes de pagamento. `hold` é para o módulo de títulos avisar antes de mudar um. */
export function composePayments({
  prisma,
  approvals,
  payees,
  bank,
  masterKey,
  now = () => new Date(),
}: PaymentOptions): {
  services: PaymentServices;
  hold: TitleHold<Transaction>;
  jobs: Record<string, JobHandler>;
  consumers: Record<string, Record<string, EventConsumer>>;
} {
  const secrets = createSecrets(masterKey);
  const options = { approvals, payees, titles: payableTitles, accounts: createCompanyAccounts(secrets), secrets };
  const batches = new PaymentBatches(createBatchStore(prisma, options), bank, now);
  return {
    services: { accounts: new AccountRegistry(createAccountStore(prisma, secrets)), batches },
    hold: createTitleHold(options),
    jobs: {
      [SEND_REMITTANCE_JOB]: ({ empresaId, payload }) =>
        batches.deliver(empresaId, (payload as { loteId: string }).loteId),
    },
    consumers: {
      DocumentoAprovado: { payables: createBatchDecisionConsumer(options, true) },
      DocumentoRecusado: { payables: createBatchDecisionConsumer(options, false) },
    },
  };
}
