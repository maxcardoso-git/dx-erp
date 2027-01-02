import { createClamAvScanner } from '../modules/documents/adapters/outbound/clamav.js';
import {
  simulatedCnpjLookup,
  unavailableCnpjLookup,
} from '../modules/parties/adapters/outbound/cnpj-lookup.js';
import { createPrismaClient } from '../shared/infrastructure/database.js';
import { createSmtpMailer } from '../shared/infrastructure/mailer.js';
import { Metrics } from '../shared/infrastructure/metrics.js';
import { Worker } from '../shared/infrastructure/queue.js';
import { createReadinessCheck } from '../shared/infrastructure/readiness.js';
import { createApp } from './app.js';
import { composeApprovals } from './approvals.js';
import { composeBilling, mergeConsumers } from './billing.js';
import { loadConfig } from './config.js';
import { composeContracts } from './contracts.js';
import { composeDocuments } from './documents.js';
import { composeIdentity } from './identity.js';
import { composeRegistries } from './registries.js';

const config = loadConfig(process.env);
const prisma = createPrismaClient(config.DATABASE_URL);
const mailer = createSmtpMailer(config.SMTP_URL, config.MAIL_FROM);
const metrics = new Metrics(prisma);
const { jobs, ...identity } = composeIdentity({
  prisma,
  mailer,
  masterKey: config.MASTER_KEY,
  appUrl: config.APP_URL,
  metrics,
});
const approvals = composeApprovals({ prisma, mailer, appUrl: config.APP_URL });
const contracts = composeContracts({ prisma, approvals: approvals.gate });
const registries = composeRegistries({
  prisma,
  cnpjLookup: config.AMBIENTE === 'producao' ? unavailableCnpjLookup : simulatedCnpjLookup,
  mailer,
  masterKey: config.MASTER_KEY,
  appUrl: config.APP_URL,
  authentication: identity.authentication,
});
const documents = composeDocuments({
  prisma,
  masterKey: config.MASTER_KEY,
  scan: createClamAvScanner(config.CLAMAV_URL),
});
const billing = composeBilling({ prisma, approvals: approvals.gate, files: documents.services.files });
const app = createApp({
  isReady: createReadinessCheck(async () => prisma.$queryRaw`SELECT 1`),
  logger: { level: config.LOG_LEVEL },
  services: {
    ...identity,
    ...registries.services,
    ...approvals.services,
    ...contracts.services,
    ...documents.services,
    ...billing.services,
  },
  metrics,
  trustedProxies: config.TRUSTED_PROXIES,
});
const worker = new Worker({
  prisma,
  jobs: { ...jobs, ...registries.jobs, ...approvals.jobs, ...contracts.jobs, ...documents.jobs },
  consumers: mergeConsumers(contracts.consumers, billing.consumers),
  daily: {
    'identity.verificar_auditoria': (empresaId) => identity.audit.assertIntact(empresaId),
    'contracts.conferir_margem': (empresaId) => contracts.margins.assertConsistent(empresaId),
  },
  onError: (info) => {
    app.log.error(info, 'falha na fila');
    metrics.failure(info.type ?? 'fila', info.reason);
  },
});

async function shutdown(): Promise<void> {
  await app.close();
  await worker.stop();
  await prisma.$disconnect();
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void shutdown());
}

await app.listen({ host: '0.0.0.0', port: config.PORT });
worker.start();
