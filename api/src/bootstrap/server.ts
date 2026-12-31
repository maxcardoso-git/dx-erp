import {
  simulatedCnpjLookup,
  unavailableCnpjLookup,
} from '../modules/parties/adapters/outbound/cnpj-lookup.js';
import { createPrismaClient } from '../shared/infrastructure/database.js';
import { createSmtpMailer } from '../shared/infrastructure/mailer.js';
import { Worker } from '../shared/infrastructure/queue.js';
import { createReadinessCheck } from '../shared/infrastructure/readiness.js';
import { createApp } from './app.js';
import { composeApprovals } from './approvals.js';
import { loadConfig } from './config.js';
import { composeIdentity } from './identity.js';
import { composeRegistries } from './registries.js';

const config = loadConfig(process.env);
const prisma = createPrismaClient(config.DATABASE_URL);
const mailer = createSmtpMailer(config.SMTP_URL, config.MAIL_FROM);
const { jobs, ...identity } = composeIdentity({
  prisma,
  mailer,
  masterKey: config.MASTER_KEY,
  appUrl: config.APP_URL,
});
const approvals = composeApprovals({ prisma, mailer, appUrl: config.APP_URL });
const registries = composeRegistries({
  prisma,
  cnpjLookup: config.AMBIENTE === 'producao' ? unavailableCnpjLookup : simulatedCnpjLookup,
});
const app = createApp({
  isReady: createReadinessCheck(async () => prisma.$queryRaw`SELECT 1`),
  logger: { level: config.LOG_LEVEL },
  services: { ...identity, ...registries, ...approvals.services },
  trustedProxies: config.TRUSTED_PROXIES,
});
const worker = new Worker({
  prisma,
  jobs: { ...jobs, ...approvals.jobs },
  daily: { 'identity.verificar_auditoria': (empresaId) => identity.audit.assertIntact(empresaId) },
  onError: (info) => app.log.error(info, 'falha na fila'),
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
