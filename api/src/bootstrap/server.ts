import { createPrismaClient } from '../shared/infrastructure/database.js';
import { createReadinessCheck } from '../shared/infrastructure/readiness.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig(process.env);
const prisma = createPrismaClient(config.DATABASE_URL);
const app = createApp({
  isReady: createReadinessCheck(async () => prisma.$queryRaw`SELECT 1`),
  logger: { level: config.LOG_LEVEL },
});

async function shutdown(): Promise<void> {
  await app.close();
  await prisma.$disconnect();
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void shutdown());
}

await app.listen({ host: '0.0.0.0', port: config.PORT });
