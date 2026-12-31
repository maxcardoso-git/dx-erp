import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import {
  registerApprovalRequestRoutes,
  registerApprovalRuleRoutes,
} from '../modules/approvals/adapters/inbound/approval-routes.js';
import type { ApprovalRequests } from '../modules/approvals/application/approval-requests.js';
import type { ApprovalRules } from '../modules/approvals/application/approval-rules.js';
import { registerCatalogRoutes } from '../modules/catalog/adapters/inbound/catalog-routes.js';
import type { FinancialCatalog } from '../modules/catalog/application/financial-catalog.js';
import { registerIdentityAdminRoutes } from '../modules/identity/adapters/inbound/admin-routes.js';
import { registerAuditRoutes } from '../modules/identity/adapters/inbound/audit-routes.js';
import { registerAuthRoutes } from '../modules/identity/adapters/inbound/auth-routes.js';
import type { AuditTrail } from '../modules/identity/application/audit-trail.js';
import type { Authentication } from '../modules/identity/application/authentication.js';
import type { UserAdministration } from '../modules/identity/application/user-administration.js';
import { registerPartnerRoutes } from '../modules/parties/adapters/inbound/partner-routes.js';
import type { PartnerRegistry } from '../modules/parties/application/partner-registry.js';
import { newId } from '../shared/domain/ids.js';
import { registerAccessControl, registerZod, type Authenticate } from '../shared/infrastructure/http.js';
import { registerOpenApi } from '../shared/infrastructure/openapi.js';
import { registerProblemDetails, sendProblem } from '../shared/infrastructure/problem-details.js';

export interface IdentityServices {
  authentication: Authentication;
  administration: UserAdministration;
  audit: AuditTrail;
}

export interface RegistryServices {
  partners: PartnerRegistry;
  catalog: FinancialCatalog;
}

export interface ApprovalServices {
  approvalRules: ApprovalRules;
  approvalRequests: ApprovalRequests;
}

export type ApiServices = IdentityServices & RegistryServices & ApprovalServices;

export interface AppDependencies {
  isReady: () => Promise<boolean>;
  logger?: FastifyServerOptions['logger'];
  /** Sem ele, só os sinais de vida e de pronto respondem. */
  services?: ApiServices;
  /** Quantos proxies há na frente. O endereço de quem chama vem do cabeçalho que eles escrevem. */
  trustedProxies?: number;
}

function registerApi(
  app: FastifyInstance,
  { authentication, administration, audit, partners, catalog, approvalRules, approvalRequests }: ApiServices,
): void {
  const authenticate: Authenticate = (token, origin) => authentication.authenticate(token, origin);

  void app.register(
    async (api) => {
      registerZod(api);
      registerAccessControl(api, authenticate);
      await api.register(cookie);
      await api.register(rateLimit, {
        max: 300,
        timeWindow: '1 minute',
        // Depois de saber quem é: um escritório inteiro pode sair pelo mesmo endereço.
        hook: 'preHandler',
        keyGenerator: (request) => request.principal?.usuarioId ?? request.ip,
      });
      await api.register(async (scope) => registerAuthRoutes(scope, authentication, authenticate), {
        prefix: '/auth/v1',
      });
      await api.register(
        async (scope) => {
          registerIdentityAdminRoutes(scope, administration);
          registerAuditRoutes(scope, audit);
          registerPartnerRoutes(scope, partners);
          registerCatalogRoutes(scope, catalog);
          registerApprovalRuleRoutes(scope, approvalRules);
        },
        { prefix: '/admin/v1' },
      );
      await api.register(async (scope) => registerApprovalRequestRoutes(scope, approvalRequests), {
        prefix: '/app/v1',
      });
    },
    { prefix: '/api' },
  );
}

export function createApp({
  isReady,
  logger = false,
  services,
  trustedProxies = 0,
}: AppDependencies): FastifyInstance {
  const app = Fastify({
    logger,
    // Em função: com um número, o Fastify não confia em proxy nenhum e todos teriam o endereço da Web.
    trustProxy: (_address, hop) => hop < trustedProxies,
    genReqId: () => newId(),
  });
  registerProblemDetails(app);
  registerOpenApi(app);
  if (services) registerApi(app, services);

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/readyz', async (request, reply) => {
    if (await isReady()) return { status: 'ready' };
    return sendProblem(request, reply, 503, 'SISTEMA_INDISPONIVEL', 'O sistema não está pronto');
  });

  return app;
}
