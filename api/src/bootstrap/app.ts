import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { registerProblemDetails, sendProblem } from '../shared/infrastructure/problem-details.js';

export interface AppDependencies {
  isReady: () => Promise<boolean>;
  logger?: FastifyServerOptions['logger'];
}

export function createApp({ isReady, logger = false }: AppDependencies): FastifyInstance {
  const app = Fastify({ logger });
  registerProblemDetails(app);

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/readyz', async (request, reply) => {
    if (await isReady()) return { status: 'ready' };
    return sendProblem(request, reply, 503, 'SISTEMA_INDISPONIVEL', 'O sistema não está pronto');
  });

  return app;
}
