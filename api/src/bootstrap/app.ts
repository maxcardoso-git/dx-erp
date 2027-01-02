import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import {
  registerApprovalRequestRoutes,
  registerApprovalRuleRoutes,
} from '../modules/approvals/adapters/inbound/approval-routes.js';
import type { ApprovalRequests } from '../modules/approvals/application/approval-requests.js';
import type { ApprovalRules } from '../modules/approvals/application/approval-rules.js';
import { registerInvoiceRoutes, registerTitleRoutes } from '../modules/billing/adapters/inbound/billing-routes.js';
import type { InvoiceDesk } from '../modules/billing/application/invoice-desk.js';
import type { TitleLedger } from '../modules/billing/application/titles.js';
import { registerCatalogRoutes } from '../modules/catalog/adapters/inbound/catalog-routes.js';
import type { FinancialCatalog } from '../modules/catalog/application/financial-catalog.js';
import { registerContractRoutes } from '../modules/contracts/adapters/inbound/contract-routes.js';
import { registerCostRoutes } from '../modules/contracts/adapters/inbound/cost-routes.js';
import { registerForecastRoutes } from '../modules/contracts/adapters/inbound/forecast-routes.js';
import type { ContractRegistry } from '../modules/contracts/application/contract-registry.js';
import type { CostRegistry } from '../modules/contracts/application/cost-registry.js';
import type { ForecastRegistry } from '../modules/contracts/application/forecast-registry.js';
import { registerFileRoutes } from '../modules/documents/adapters/inbound/file-routes.js';
import type { FileStorage } from '../modules/documents/application/file-storage.js';
import { registerIdentityAdminRoutes } from '../modules/identity/adapters/inbound/admin-routes.js';
import { registerAuditRoutes } from '../modules/identity/adapters/inbound/audit-routes.js';
import { registerAuthRoutes } from '../modules/identity/adapters/inbound/auth-routes.js';
import type { AuditTrail } from '../modules/identity/application/audit-trail.js';
import type { Authentication } from '../modules/identity/application/authentication.js';
import type { UserAdministration } from '../modules/identity/application/user-administration.js';
import { registerBankRoutes } from '../modules/parties/adapters/inbound/bank-routes.js';
import { registerPartnerRoutes } from '../modules/parties/adapters/inbound/partner-routes.js';
import type { BankRegistry } from '../modules/parties/application/bank-registry.js';
import type { PartnerRegistry } from '../modules/parties/application/partner-registry.js';
import { registerBatchRoutes } from '../modules/payables/adapters/inbound/batch-routes.js';
import type { PaymentBatches } from '../modules/payables/application/payment-batches.js';
import { registerAccountRoutes } from '../modules/treasury/adapters/inbound/account-routes.js';
import type { AccountRegistry } from '../modules/treasury/application/account-registry.js';
import { newId } from '../shared/domain/ids.js';
import { registerAccessControl, registerZod, type Authenticate } from '../shared/infrastructure/http.js';
import type { Metrics } from '../shared/infrastructure/metrics.js';
import { registerOpenApi } from '../shared/infrastructure/openapi.js';
import { registerProblemDetails, sendProblem } from '../shared/infrastructure/problem-details.js';

export interface IdentityServices {
  authentication: Authentication;
  administration: UserAdministration;
  audit: AuditTrail;
}

export interface RegistryServices {
  partners: PartnerRegistry;
  bank: BankRegistry;
  catalog: FinancialCatalog;
}

export interface ApprovalServices {
  approvalRules: ApprovalRules;
  approvalRequests: ApprovalRequests;
}

export interface ContractServices {
  contracts: ContractRegistry;
  costs: CostRegistry;
  forecasts: ForecastRegistry;
}

export interface DocumentServices {
  files: FileStorage;
}

export interface BillingServices {
  invoices: InvoiceDesk;
  titles: TitleLedger;
}

export interface PaymentServices {
  accounts: AccountRegistry;
  batches: PaymentBatches;
}

export type ApiServices = IdentityServices &
  RegistryServices &
  ApprovalServices &
  ContractServices &
  DocumentServices &
  BillingServices &
  PaymentServices;

export interface AppDependencies {
  isReady: () => Promise<boolean>;
  logger?: FastifyServerOptions['logger'];
  /** Sem ele, só os sinais de vida e de pronto respondem. */
  services?: ApiServices;
  metrics?: Metrics;
  /** Quantos proxies há na frente. O endereço de quem chama vem do cabeçalho que eles escrevem. */
  trustedProxies?: number;
}

function registerApi(
  app: FastifyInstance,
  services: ApiServices,
): void {
  const { authentication, administration, audit, partners, bank, catalog, approvalRules, approvalRequests } =
    services;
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
          registerBankRoutes(scope, bank);
          registerCatalogRoutes(scope, catalog);
          registerApprovalRuleRoutes(scope, approvalRules);
          registerAccountRoutes(scope, services.accounts);
        },
        { prefix: '/admin/v1' },
      );
      await api.register(
        async (scope) => {
          registerApprovalRequestRoutes(scope, approvalRequests);
          registerContractRoutes(scope, services.contracts);
          registerCostRoutes(scope, services.costs);
          registerForecastRoutes(scope, services.forecasts);
          registerInvoiceRoutes(scope, services.invoices);
          registerTitleRoutes(scope, services.titles);
          registerBatchRoutes(scope, services.batches);
        },
        { prefix: '/app/v1' },
      );
      await api.register(async (scope) => registerFileRoutes(scope, services.files), { prefix: '/app/v1' });
    },
    { prefix: '/api' },
  );
}

function registerMetrics(app: FastifyInstance, metrics: Metrics): void {
  app.addHook('onResponse', async (request, reply) => {
    const route = request.is404 ? 'inexistente' : (request.routeOptions.url ?? 'inexistente');
    metrics.request(request.method, route, reply.statusCode, reply.elapsedTime);
  });

  app.get('/metrics', async (request, reply) => {
    // Só para a rede interna: o que passou pela Web traz o cabeçalho que ela escreve.
    if (request.headers['x-forwarded-for'] !== undefined) return reply.callNotFound();
    return reply.type(metrics.contentType).send(await metrics.render());
  });
}

export function createApp({
  isReady,
  logger = false,
  services,
  metrics,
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
  if (metrics) registerMetrics(app, metrics);
  if (services) registerApi(app, services);

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/readyz', async (request, reply) => {
    if (await isReady()) return { status: 'ready' };
    return sendProblem(request, reply, 503, 'SISTEMA_INDISPONIVEL', 'O sistema não está pronto');
  });

  return app;
}
