import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type ApiServices } from '../../../src/bootstrap/app.js';
import { SYSTEM_PROFILES, systemProfilePermissions, type SystemProfile } from '../../../src/shared/domain/access.js';
import { notFound } from '../../../src/shared/domain/errors.js';
import { registerAccessControl } from '../../../src/shared/infrastructure/http.js';

const ALL = Object.keys(SYSTEM_PROFILES) as SystemProfile[];
const READ_ADMIN: SystemProfile[] = ['ADMINISTRADOR', 'AUDITOR'];
const ADMIN: SystemProfile[] = ['ADMINISTRADOR'];
const READ_FINANCE: SystemProfile[] = ['ADMINISTRADOR', 'FINANCEIRO', 'AUDITOR'];
const WRITE_CONTRACTS: SystemProfile[] = ['ADMINISTRADOR', 'COMERCIAL'];
const READ_CONTRACTS: SystemProfile[] = [...READ_FINANCE, 'COMERCIAL', 'GESTOR_CONTRATO'];
/** Pergunta a um serviço de fora, para preencher um cadastro: não mostra dado da empresa. */
const CNPJ_LOOKUP = 'GET /api/admin/v1/cnpj/{cnpj}';

/** Quem pode chamar cada rota. Rota nova sem linha aqui faz o teste falhar. */
const EXPECTED: Record<string, SystemProfile[] | 'public'> = {
  'POST /api/auth/v1/login': 'public',
  'POST /api/auth/v1/refresh': 'public',
  'POST /api/auth/v1/logout': 'public',
  'POST /api/auth/v1/convites/aceitar': 'public',
  'POST /api/auth/v1/2fa/setup': 'public',
  'POST /api/auth/v1/2fa/confirm': 'public',
  'GET /api/auth/v1/me': ALL,
  'GET /api/auth/v1/sessoes': ALL,
  'DELETE /api/auth/v1/sessoes/{id}': ALL,
  'GET /api/admin/v1/usuarios': READ_ADMIN,
  'POST /api/admin/v1/usuarios': ADMIN,
  'GET /api/admin/v1/usuarios/{id}': READ_ADMIN,
  'PATCH /api/admin/v1/usuarios/{id}': ADMIN,
  'POST /api/admin/v1/usuarios/{id}/reenviar-convite': ADMIN,
  'POST /api/admin/v1/usuarios/{id}/bloquear': ADMIN,
  'POST /api/admin/v1/usuarios/{id}/desbloquear': ADMIN,
  'POST /api/admin/v1/usuarios/{id}/redefinir-2fa': ADMIN,
  'GET /api/admin/v1/usuarios/{id}/sessoes': READ_ADMIN,
  'DELETE /api/admin/v1/usuarios/{id}/sessoes': ADMIN,
  'GET /api/admin/v1/perfis': READ_ADMIN,
  'POST /api/admin/v1/perfis': ADMIN,
  'PUT /api/admin/v1/perfis/{id}': ADMIN,
  'GET /api/admin/v1/permissoes': READ_ADMIN,
  'GET /api/admin/v1/auditoria': READ_ADMIN,
  'GET /api/admin/v1/auditoria/verificar-cadeia': READ_ADMIN,
  'GET /api/admin/v1/clientes': [...READ_FINANCE, 'COMERCIAL'],
  'POST /api/admin/v1/clientes': ADMIN,
  'GET /api/admin/v1/clientes/{id}': [...READ_FINANCE, 'COMERCIAL'],
  'PATCH /api/admin/v1/clientes/{id}': ADMIN,
  'GET /api/admin/v1/fornecedores': [...READ_FINANCE, 'COMPRAS'],
  'POST /api/admin/v1/fornecedores': ADMIN,
  'GET /api/admin/v1/fornecedores/{id}': [...READ_FINANCE, 'COMPRAS'],
  'PATCH /api/admin/v1/fornecedores/{id}': ADMIN,
  'GET /api/admin/v1/fornecedores/{id}/dados-bancarios': READ_FINANCE,
  'PUT /api/admin/v1/fornecedores/{id}/dados-bancarios': ADMIN,
  'POST /api/admin/v1/fornecedores/{id}/dados-bancarios/confirmar': ['ADMINISTRADOR', 'FINANCEIRO'],
  [CNPJ_LOOKUP]: ADMIN,
  'GET /api/admin/v1/plano-contas': READ_FINANCE,
  'POST /api/admin/v1/plano-contas': ADMIN,
  'PATCH /api/admin/v1/plano-contas/{id}': ADMIN,
  'DELETE /api/admin/v1/plano-contas/{id}': ADMIN,
  'GET /api/admin/v1/centros-custo': [...READ_FINANCE, 'COMERCIAL', 'COMPRAS'],
  'POST /api/admin/v1/centros-custo': ADMIN,
  'PATCH /api/admin/v1/centros-custo/{id}': ADMIN,
  'GET /api/admin/v1/parametros-fiscais': READ_FINANCE,
  'POST /api/admin/v1/parametros-fiscais': ADMIN,
  'GET /api/admin/v1/parametros-fiscais/{id}': READ_FINANCE,
  'PUT /api/admin/v1/parametros-fiscais/{id}': ADMIN,
  'GET /api/admin/v1/alcadas': READ_ADMIN,
  'POST /api/admin/v1/alcadas': ADMIN,
  'GET /api/admin/v1/alcadas/{id}': READ_ADMIN,
  'PUT /api/admin/v1/alcadas/{id}': ADMIN,
  'GET /api/app/v1/aprovacoes/pendentes': [...READ_FINANCE, 'GESTOR_CONTRATO'],
  'POST /api/app/v1/aprovacoes/{id}/decidir': ['ADMINISTRADOR', 'FINANCEIRO', 'GESTOR_CONTRATO'],
  'POST /api/app/v1/arquivos': ['ADMINISTRADOR', 'FINANCEIRO'],
  'GET /api/app/v1/arquivos/{id}': READ_FINANCE,
  'POST /api/app/v1/arquivos/{id}/verificar': ['ADMINISTRADOR', 'FINANCEIRO'],
  'GET /api/app/v1/arquivos/{id}/link': READ_FINANCE,
  'GET /api/app/v1/arquivos/baixar': 'public',
  'GET /api/app/v1/contratos': READ_CONTRACTS,
  'POST /api/app/v1/contratos': WRITE_CONTRACTS,
  'GET /api/app/v1/contratos/{id}': READ_CONTRACTS,
  'PATCH /api/app/v1/contratos/{id}': WRITE_CONTRACTS,
  'POST /api/app/v1/contratos/{id}/submeter': WRITE_CONTRACTS,
  'POST /api/app/v1/contratos/{id}/suspender': ADMIN,
  'POST /api/app/v1/contratos/{id}/reativar': ADMIN,
  'POST /api/app/v1/contratos/{id}/encerrar': ADMIN,
  'POST /api/app/v1/contratos/{id}/cancelar': ADMIN,
  'GET /api/app/v1/contratos/{id}/aditivos': READ_CONTRACTS,
  'POST /api/app/v1/contratos/{id}/aditivos': WRITE_CONTRACTS,
  'GET /api/app/v1/contratos/{id}/cronogramas': READ_CONTRACTS,
  'GET /api/app/v1/contratos/{id}/custos': READ_CONTRACTS,
  'PUT /api/app/v1/contratos/{id}/custos': [...WRITE_CONTRACTS, 'GESTOR_CONTRATO'],
  'GET /api/app/v1/contratos/{id}/previsoes': READ_CONTRACTS,
  'POST /api/app/v1/contratos/{id}/previsoes': ['ADMINISTRADOR', 'GESTOR_CONTRATO'],
  'GET /api/app/v1/contratos/{id}/margem': READ_CONTRACTS,
  'POST /api/app/v1/contratos/{id}/margem/recalcular': ['ADMINISTRADOR', 'FINANCEIRO'],
  'GET /api/app/v1/notas': READ_FINANCE,
  'POST /api/app/v1/notas': ['ADMINISTRADOR', 'FINANCEIRO'],
  'GET /api/app/v1/notas/{id}': READ_FINANCE,
  'POST /api/app/v1/notas/{id}/confirmar': ['ADMINISTRADOR', 'FINANCEIRO'],
  'DELETE /api/app/v1/notas/{id}': ['ADMINISTRADOR', 'FINANCEIRO'],
  'GET /api/app/v1/titulos': READ_FINANCE,
  'GET /api/app/v1/titulos/{id}': READ_FINANCE,
  'PATCH /api/app/v1/titulos/{id}': ['ADMINISTRADOR', 'FINANCEIRO'],
  'POST /api/app/v1/titulos/{id}/reenviar': ['ADMINISTRADOR', 'FINANCEIRO'],
  'GET /api/admin/v1/contas-bancarias': READ_FINANCE,
  'POST /api/admin/v1/contas-bancarias': ADMIN,
  'PATCH /api/admin/v1/contas-bancarias/{id}': ADMIN,
  'GET /api/app/v1/lotes-pagamento': READ_FINANCE,
  'POST /api/app/v1/lotes-pagamento': ['FINANCEIRO'],
  'GET /api/app/v1/lotes-pagamento/{id}': READ_FINANCE,
  'POST /api/app/v1/lotes-pagamento/{id}/submeter': ['FINANCEIRO'],
  'POST /api/app/v1/lotes-pagamento/{id}/enviar': ['FINANCEIRO'],
  'POST /api/app/v1/lotes-pagamento/{id}/cancelar': ['FINANCEIRO'],
};

/** Todo caso de uso responde "não encontrado": aqui só importa quem chega até ele. */
const useCases = new Proxy({}, { get: () => () => Promise.reject(notFound()) });

const services = {
  administration: useCases,
  audit: useCases,
  partners: useCases,
  bank: useCases,
  catalog: useCases,
  approvalRules: useCases,
  approvalRequests: useCases,
  contracts: useCases,
  costs: useCases,
  forecasts: useCases,
  files: useCases,
  invoices: useCases,
  titles: useCases,
  accounts: useCases,
  batches: useCases,
  authentication: new Proxy(
    {
      // O token do teste é o nome do perfil.
      authenticate: async (perfil: SystemProfile) => ({
        usuarioId: perfil,
        empresaId: randomUUID(),
        sessaoId: randomUUID(),
        grants: systemProfilePermissions(perfil).map((permissao) => ({
          permissao,
          escopoTipo: 'EMPRESA',
          escopoIds: [],
        })),
      }),
    },
    { get: (own, name) => Reflect.get(own, name) ?? Reflect.get(useCases, name) },
  ),
} as unknown as ApiServices;

let app: FastifyInstance;

beforeAll(async () => {
  app = createApp({ isReady: async () => true, services, trustedProxies: 1 });
  await app.ready();
});

afterAll(() => app.close());

async function statusOf(route: string, token?: string): Promise<number> {
  const [method, url = ''] = route.split(' ');
  const response = await app.inject({
    method: method as 'GET',
    url: url.replaceAll(/\{\w+\}/g, randomUUID()),
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return response.statusCode;
}

describe('quem pode chamar cada rota', () => {
  it('toda rota da API está na lista deste teste', () => {
    const { paths = {} } = app.swagger() as { paths?: Record<string, object> };
    const routes = Object.entries(paths).flatMap(([path, operations]) =>
      Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(routes.toSorted()).toEqual(Object.keys(EXPECTED).toSorted());
  });

  it.each(Object.entries(EXPECTED).filter(([, who]) => who !== 'public'))('%s', async (route, who) => {
    expect(await statusOf(route)).toBe(401);
    for (const perfil of ALL) {
      const status = await statusOf(route, perfil);
      if (who.includes(perfil)) expect([200, 404, 422], perfil).toContain(status);
      else expect(status, perfil).toBe(403);
    }
  });

  it('o auditor consulta tudo e não grava nada da empresa (R4.3)', async () => {
    const business = Object.keys(EXPECTED).filter((route) => !route.includes('/auth/'));
    for (const route of business) {
      const status = await statusOf(route, 'AUDITOR');
      if (route.startsWith('GET ') && route !== CNPJ_LOOKUP) expect(status, route).not.toBe(403);
      else expect(status, route).toBe(403);
    }
  });

  it('rota que não diz quem pode chamá-la impede o início', () => {
    const guarded = createApp({ isReady: async () => true });
    registerAccessControl(guarded, async () => Promise.reject(notFound()));
    expect(() => guarded.get('/api/solta', async () => 'aberta')).toThrow('não declara "access"');
  });
});

describe('limite de acessos', () => {
  const login = (address: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/v1/login',
      headers: { 'x-forwarded-for': address },
      payload: { email: 'a@empresa.test', senha: 'qualquer' },
    });

  it('a 11ª entrada no mesmo minuto recebe 429, e outro endereço continua entrando', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) expect((await login('10.0.0.1')).statusCode).toBe(404);
    const blocked = await login('10.0.0.1');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe('LIMITE_EXCEDIDO');
    expect((await login('10.0.0.2')).statusCode).toBe(404);
  });

  it('um endereço inventado no cabeçalho não escapa do limite', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) await login(`10.9.9.${attempt}, 10.0.0.3`);
    expect((await login('10.9.9.99, 10.0.0.3')).statusCode).toBe(429);
  });
});
