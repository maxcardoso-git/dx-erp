import { randomInt } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { generateSync } from 'otplib';
import { createApp } from '../../src/bootstrap/app.js';
import { composeApprovals } from '../../src/bootstrap/approvals.js';
import { composeBilling, mergeConsumers } from '../../src/bootstrap/billing.js';
import { createCompany } from '../../src/bootstrap/company.js';
import { composeContracts } from '../../src/bootstrap/contracts.js';
import { composeDocuments } from '../../src/bootstrap/documents.js';
import { composeIdentity } from '../../src/bootstrap/identity.js';
import { composePayments } from '../../src/bootstrap/payables.js';
import { composeRegistries } from '../../src/bootstrap/registries.js';
import type { ApprovalGate } from '../../src/modules/approvals/application/ports/approvals.js';
import type { VirusScanner } from '../../src/modules/documents/application/ports/documents.js';
import type { MarginProjection } from '../../src/modules/contracts/application/margin-projection.js';
import type { AuditTrail } from '../../src/modules/identity/application/audit-trail.js';
import {
  simulatedCnpjLookup,
  unavailableCnpjLookup,
} from '../../src/modules/parties/adapters/outbound/cnpj-lookup.js';
import { isValidCnpj } from '../../src/modules/parties/domain/cnpj.js';
import { simulatedPaymentBank } from '../../src/modules/payables/adapters/outbound/payment-bank.js';
import type { PaymentBank } from '../../src/modules/payables/application/ports/payables.js';
import { SYSTEM_PROFILES, type SystemProfile } from '../../src/shared/domain/access.js';
import { createPrismaClient, withTenant, type Transaction } from '../../src/shared/infrastructure/database.js';
import type { PayeeGuard } from '../../src/modules/parties/application/ports/bank.js';
import { Metrics } from '../../src/shared/infrastructure/metrics.js';
import { Worker } from '../../src/shared/infrastructure/queue.js';

export const PASSWORD = 'cavalo certo bateria grampo';

export interface Session {
  accessToken: string;
  refreshToken: string;
}

export interface Person {
  email: string;
  usuarioId: string;
  /** Só nos perfis que exigem o segundo fator. */
  segredo?: string;
  session: Session;
}

export interface Company {
  empresaId: string;
  admin: Person;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Database = ReturnType<typeof createPrismaClient>;

/** Um endereço por pedido: o limite por endereço tem o próprio teste. */
const anyAddress = (): string => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

/** O Backend inteiro sobre o banco de teste, com caixa de e-mail e relógio do teste. */
export class ApiClient {
  readonly app: FastifyInstance;
  readonly mails: Array<{ to: string; text: string }> = [];
  /** As falhas de tarefas, que em uso viram alerta. */
  readonly failures: Array<{ type: string; reason: string }> = [];
  /** O antivírus. Libera tudo, até o teste dizer outra coisa. */
  scan: VirusScanner = async () => 'LIMPO';
  /** O banco que recebe os lotes. É o simulado, até o teste dizer outra coisa. */
  pay: PaymentBank['pay'] = simulatedPaymentBank.pay;
  /** Quanto o relógio do Backend está adiantado, em milissegundos. */
  ahead = 0;
  /** A consulta de CNPJ deixa de responder. */
  cnpjDown = false;
  /** A porta por onde os módulos donos dos documentos pedem aprovação. */
  readonly approvals: ApprovalGate<Transaction>;
  /** A porta por onde o módulo de pagamentos confere o favorecido. */
  readonly payees: PayeeGuard<Transaction>;
  readonly #admin: Database;
  readonly #prisma: Database;
  readonly #worker: Worker;
  readonly #audit: AuditTrail;
  readonly #margins: MarginProjection;

  constructor(adminUrl: string, appUrl: string) {
    this.#admin = createPrismaClient(adminUrl, 1);
    this.#prisma = createPrismaClient(appUrl, 8);
    const common = {
      prisma: this.#prisma,
      mailer: {
        send: async ({ to, text }: { to: string; text: string }) => {
          this.mails.push({ to, text });
        },
      },
      appUrl: 'https://supply.test',
      now: () => this.now(),
    };
    const metrics = new Metrics(this.#prisma);
    const masterKey = Buffer.alloc(32, 7);
    const { jobs, ...identity } = composeIdentity({ ...common, metrics, masterKey });
    const approvals = composeApprovals(common);
    this.approvals = approvals.gate;
    const contracts = composeContracts({ ...common, approvals: approvals.gate });
    const registries = composeRegistries({
      ...common,
      masterKey,
      authentication: identity.authentication,
      cnpjLookup: {
        find: (cnpj) => (this.cnpjDown ? unavailableCnpjLookup : simulatedCnpjLookup).find(cnpj),
      },
    });
    this.payees = registries.payees;
    const documents = composeDocuments({ ...common, masterKey, scan: (content) => this.scan(content) });
    const payments = composePayments({
      ...common,
      approvals: approvals.gate,
      payees: registries.payees,
      bank: { disponivel: true, pay: (remittance) => this.pay(remittance) },
      masterKey,
    });
    const billing = composeBilling({
      ...common,
      approvals: approvals.gate,
      files: documents.services.files,
      hold: payments.hold,
    });
    this.app = createApp({
      isReady: async () => true,
      services: {
        ...identity,
        ...registries.services,
        ...approvals.services,
        ...contracts.services,
        ...documents.services,
        ...billing.services,
        ...payments.services,
      },
      metrics,
      trustedProxies: 1,
    });
    this.#worker = new Worker({
      prisma: this.#prisma,
      jobs: {
        ...jobs,
        ...registries.jobs,
        ...approvals.jobs,
        ...contracts.jobs,
        ...documents.jobs,
        ...payments.jobs,
      },
      consumers: mergeConsumers(contracts.consumers, billing.consumers, payments.consumers),
      onError: ({ type = 'fila', reason }) => this.failures.push({ type, reason }),
    });
    this.#audit = identity.audit;
    this.#margins = contracts.margins;
  }

  /** A verificação diária da auditoria, em uma empresa. Devolve o código do alerta, se houver. */
  async checkAudit(empresaId: string): Promise<string | null> {
    return this.#audit.assertIntact(empresaId).then(
      () => null,
      (error: { code: string }) => error.code,
    );
  }

  /** A conferência diária da margem, em uma empresa. Devolve o código do alerta, se houver. */
  async checkMargins(empresaId: string): Promise<string | null> {
    return this.#margins.assertConsistent(empresaId).then(
      () => null,
      (error: { code: string }) => error.code,
    );
  }

  /** As medidas, como o monitor as lê na rede interna. */
  async metrics(): Promise<string> {
    return (await this.app.inject('/metrics')).body;
  }

  /** Uma transação na empresa, como a que o módulo dono do documento abre. */
  asTenant<T>(empresaId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.#prisma, { empresaId }, work);
  }

  /** Executa as tarefas que já venceram. */
  runJobs(): Promise<void> {
    return this.#worker.runOnce();
  }

  now(): Date {
    return new Date(Date.now() + this.ahead);
  }

  async close(): Promise<void> {
    await this.app.close();
    await this.#prisma.$disconnect();
    await this.#admin.$disconnect();
  }

  call(
    method: Method,
    url: string,
    options: { token?: string; body?: object; headers?: Record<string, string> } = {},
  ): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method,
      url: `/api${url}`,
      headers: {
        'x-forwarded-for': anyAddress(),
        ...(options.token && { authorization: `Bearer ${options.token}` }),
        ...options.headers,
      },
      ...(options.body && { payload: options.body }),
    });
  }

  /** Envia um arquivo como o formulário do navegador envia. */
  upload(person: Person, nome: string, conteudo: Uint8Array | string): Promise<LightMyRequestResponse> {
    const limit = '----teste';
    return this.app.inject({
      method: 'POST',
      url: '/api/app/v1/arquivos',
      headers: {
        'x-forwarded-for': anyAddress(),
        authorization: `Bearer ${person.session.accessToken}`,
        'content-type': `multipart/form-data; boundary=${limit}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${limit}\r\nContent-Disposition: form-data; name="arquivo"; filename="${nome}"\r\n` +
            'Content-Type: application/octet-stream\r\n\r\n',
        ),
        Buffer.from(conteudo),
        Buffer.from(`\r\n--${limit}--\r\n`),
      ]),
    });
  }

  login(email: string, senha = PASSWORD, codigo?: string): Promise<LightMyRequestResponse> {
    return this.call('POST', '/auth/v1/login', { body: { email, senha, ...(codigo && { codigo }) } });
  }

  refresh(current: string): Promise<LightMyRequestResponse> {
    return this.call('POST', '/auth/v1/refresh', {
      headers: { 'x-csrf': '1', cookie: `__Secure-rt=${current}` },
    });
  }

  code(segredo: string): string {
    return generateSync({ secret: segredo, epoch: Math.floor(this.now().getTime() / 1000) });
  }

  /** O convite que chegou por e-mail, como a tela o lê do endereço. */
  async inviteFor(email: string): Promise<string> {
    await this.#worker.runOnce();
    const mail = this.mails.findLast(({ to }) => to === email);
    const invite = /\/convite#(\S+)/.exec(mail?.text ?? '')?.[1];
    if (!invite) throw new Error(`Nenhum convite chegou a ${email}`);
    return invite;
  }

  accept(convite: string): Promise<LightMyRequestResponse> {
    return this.call('POST', '/auth/v1/convites/aceitar', {
      body: { convite, nome: 'Pessoa Fictícia', senha: PASSWORD },
    });
  }

  async createCompany(options: { alcadaProvisoria?: boolean } = {}): Promise<Company> {
    const digits = String(randomInt(1e12, 1e13)).padStart(14, '9');
    const email = `admin${digits}@empresa.test`;
    const empresaId = await createCompany(this.#admin, {
      razaoSocial: `Empresa Fictícia ${digits}`,
      cnpj: digits,
      regimeTributario: 'LUCRO_PRESUMIDO',
      admin: { nome: 'Administração Fictícia', email },
      ...options,
    });
    return { empresaId, admin: await this.#enter(email) };
  }

  async invite(company: Company, perfil: SystemProfile): Promise<string> {
    const token = company.admin.session.accessToken;
    const { items } = (await this.call('GET', '/admin/v1/perfis', { token })).json();
    const found = items.find((item: { nome: string }) => item.nome === SYSTEM_PROFILES[perfil].nome);
    const email = `${perfil.toLowerCase()}${randomInt(1e12)}@empresa.test`;
    const response = await this.call('POST', '/admin/v1/usuarios', {
      token,
      body: { nome: 'Pessoa Fictícia', email, perfis: [{ perfil_id: found.id }] },
    });
    if (response.statusCode !== 201) throw new Error(response.body);
    return email;
  }

  async createPerson(company: Company, perfil: SystemProfile): Promise<Person> {
    return this.#enter(await this.invite(company, perfil));
  }

  /** Aceita o convite, configura o segundo fator quando o perfil exige e entra. */
  async #enter(email: string): Promise<Person> {
    await this.accept(await this.inviteFor(email));
    let response = await this.login(email);
    let segredo = '';
    if (response.json().status === 'configurar_segundo_fator') {
      const { token_configuracao } = response.json();
      const setup = await this.call('POST', '/auth/v1/2fa/setup', { body: { token_configuracao } });
      segredo = setup.json().segredo;
      response = await this.call('POST', '/auth/v1/2fa/confirm', {
        body: { token_configuracao, codigo: this.code(segredo) },
      });
    }
    const session = sessionOf(response);
    const me = await this.call('GET', '/auth/v1/me', { token: session.accessToken });
    return { email, usuarioId: me.json().usuario.id, session, ...(segredo && { segredo }) };
  }
}

/** Um CNPJ fictício, diferente a cada chamada, com os dígitos verificadores certos. */
export function newCnpj(): string {
  const base = `99${String(randomInt(1e10)).padStart(10, '0')}`;
  for (let digits = 0; digits < 100; digits += 1) {
    const cnpj = `${base}${String(digits).padStart(2, '0')}`;
    if (isValidCnpj(cnpj)) return cnpj;
  }
  throw new Error('Nenhum dígito verificador serve');
}

export function sessionOf(response: LightMyRequestResponse): Session {
  const cookie = response.cookies.find(({ name }) => name === '__Secure-rt');
  if (response.statusCode !== 200 || !cookie) throw new Error(`Sem sessão: ${response.body}`);
  return { accessToken: response.json().access_token, refreshToken: cookie.value };
}
