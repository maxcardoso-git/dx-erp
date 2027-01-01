import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createSecrets } from '../../src/shared/infrastructure/secrets.js';
import { ApiClient, type Company, type Person } from './api-client.js';

const CPF = '52998224725';
const EMAIL_KEY = 'pagamentos@fornecedor.test';
const ACCOUNT = { banco: '001', agencia: '1234-5', numero: '987654321-0', tipo: 'CORRENTE' };

let api: ApiClient;
let admin: pg.Client;
let company: Company;
let finance: Person;
let path: string;
let supplierId: string;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
}, 30_000);

beforeEach(async () => {
  company = await api.createCompany();
  finance = await api.createPerson(company, 'FINANCEIRO');
  const response = await call('POST', '/fornecedores', company.admin, {
    cnpj: '11222333000181',
    razao_social: 'Fornecedor Fictício Ltda',
    papel: 'FORNECEDOR',
  });
  supplierId = response.json().id;
  path = `/fornecedores/${supplierId}/dados-bancarios`;
}, 30_000);

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

function call(method: Parameters<ApiClient['call']>[0], url: string, who: Person, body?: object) {
  return api.call(method, `/admin/v1${url}`, { token: who.session.accessToken, ...(body && { body }) });
}

/** Cada código só vale uma vez: o relógio anda até o próximo. */
function nextCode(who: Person): string {
  api.ahead += 60_000;
  return api.code(who.segredo ?? '');
}

function change(version: number, extra: object = {}, who = company.admin) {
  // Só pede outro código quando o teste não trouxe um: pedir faz o relógio andar e vence o anterior.
  const codigo = 'codigo' in extra ? {} : { codigo: nextCode(who) };
  return call('PUT', path, who, { version, conta: ACCOUNT, ...codigo, ...extra });
}

const confirm = (who: Person, version: number) => call('POST', `${path}/confirmar`, who, { version });

const payable = (id = supplierId) =>
  api.asTenant(company.empresaId, (tx) => api.payees.assertPayable(tx, id)).then(
    (payee) => payee.banco.dados,
    (error: { code: string }) => error.code,
  );

describe('troca de dados bancários (R12)', () => {
  it('sem código, com código errado ou já usado, nada muda (R12.1)', async () => {
    expect((await change(1, { codigo: undefined })).json().code).toBe('TOTP_OBRIGATORIO');
    expect((await change(1, { codigo: '000000' })).json().code).toBe('SEGUNDO_FATOR_INVALIDO');
    const codigo = nextCode(company.admin);
    expect((await change(1, { codigo })).statusCode).toBe(200);
    expect((await change(2, { codigo })).json().code).toBe('SEGUNDO_FATOR_INVALIDO');
    expect((await call('GET', path, finance)).json()).toMatchObject({ version: 2, conta: ACCOUNT });
  });

  it('5 códigos errados bloqueiam a conta, e nem o código certo passa', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) await change(1, { codigo: '000000' });
    expect((await change(1)).json().code).toBe('SEGUNDO_FATOR_INVALIDO');
    expect((await call('GET', path, finance)).json().situacao).toBe('SEM_DADOS');
  });

  it('um dado recusado não gasta o código da pessoa', async () => {
    const codigo = nextCode(company.admin);
    const wrongKey = { tipo: 'CNPJ', chave: '99888777000161' };
    expect((await change(1, { codigo, chave_pix: wrongKey })).json().code).toBe('TITULARIDADE_DIVERGENTE');
    expect((await change(7, { codigo })).json().code).toBe('CONFLITO_VERSAO');
    expect((await change(1, { codigo })).statusCode).toBe(200);
  });

  it.each(['FORNECEDOR', 'PJ'])('%s não recebe por chave PIX que é um CPF', async (papel) => {
    const created = await call('POST', '/fornecedores', company.admin, {
      cnpj: '99888777000100',
      razao_social: 'Outro Fictício Ltda',
      regime_tributario: 'SIMPLES_NACIONAL',
      papel,
    });
    expect(created.statusCode).toBe(201);
    path = `/fornecedores/${created.json().id}/dados-bancarios`;
    const response = await change(1, { conta: undefined, chave_pix: { tipo: 'CPF', chave: CPF } });
    expect(response.statusCode).toBe(422);
    expect((await call('GET', path, finance)).json().situacao).toBe('SEM_DADOS');
  });

  it('avisa os Administradores por e-mail, sem os dados (R12.1)', async () => {
    const before = api.mails.length;
    await change(1);
    await api.runJobs();
    const mails = api.mails.slice(before);
    expect(mails.map(({ to }) => to)).toEqual([company.admin.email]);
    expect(mails[0]?.text).toContain('bloqueados até outra pessoa confirmar');
    expect(mails[0]?.text).not.toContain('98765');
  });

  it('bloqueia o pagamento na hora, e só outra pessoa libera (R12.2, R12.3)', async () => {
    expect(await payable()).toBe('SEM_DADOS_BANCARIOS');
    expect((await change(1)).json().situacao).toBe('AGUARDANDO_CONFIRMACAO');
    expect(await payable()).toBe('DADOS_BANCARIOS_NAO_CONFIRMADOS');

    const refused = await confirm(company.admin, 2);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ code: 'SEGREGACAO_VIOLADA', title: expect.stringContaining('outra pessoa') });

    expect((await confirm(finance, 2)).json()).toMatchObject({
      situacao: 'CONFIRMADO',
      confirmado_por: finance.usuarioId,
    });
    expect(await payable()).toEqual({ conta: ACCOUNT, chavePix: null });

    // Uma conta já confirmada volta a bloquear quando muda.
    expect((await change(3, { conta: { ...ACCOUNT, numero: '111-1' } })).statusCode).toBe(200);
    expect(await payable()).toBe('DADOS_BANCARIOS_NAO_CONFIRMADOS');
  });

  it('quem confirma confirma o que viu: se os dados mudaram de novo, é recusado', async () => {
    await change(1);
    await change(2, { conta: { ...ACCOUNT, numero: '666-6' } });
    expect((await confirm(finance, 2)).json().code).toBe('CONFLITO_VERSAO');
    expect(await payable()).toBe('DADOS_BANCARIOS_NAO_CONFIRMADOS');
  });

  it('o próprio banco de dados recusa a confirmação de quem alterou', async () => {
    await change(1);
    await expect(
      admin.query(
        'UPDATE parceiro SET banco_confirmado_por = banco_alterado_por, banco_confirmado_em = now() WHERE id = $1',
        [supplierId],
      ),
    ).rejects.toThrow('parceiro_banco_segregacao');
  });

  it('a troca espera o pagamento que já conferiu a conta', async () => {
    await change(1);
    await confirm(finance, 2);
    const codigo = nextCode(company.admin);
    let changed = false;
    const changing = await api.asTenant(company.empresaId, async (tx) => {
      await api.payees.assertPayable(tx, supplierId);
      const pending = change(3, { codigo }).then((response) => {
        changed = true;
        return response;
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(changed).toBe(false);
      return [pending];
    });
    expect((await changing[0])?.statusCode).toBe(200);
  });

  it('outra empresa não vê, não muda e não paga', async () => {
    await change(1);
    const other = await api.createCompany();
    expect((await call('GET', path, other.admin)).statusCode).toBe(404);
    expect((await change(2, {}, other.admin)).statusCode).toBe(404);
    expect((await confirm(other.admin, 2)).statusCode).toBe(404);
    const refusal = await api
      .asTenant(other.empresaId, (tx) => api.payees.assertPayable(tx, supplierId))
      .catch((error: { code: string }) => error.code);
    expect(refusal).toBe('NAO_ENCONTRADO');
  });
});

describe('dados cifrados no banco', () => {
  const stored = async () =>
    (await admin.query('SELECT to_jsonb(p) AS linha FROM parceiro p WHERE id = $1', [supplierId])).rows[0].linha;

  it('conta e chave PIX não aparecem no cadastro nem na auditoria', async () => {
    await change(1, { chave_pix: { tipo: 'EMAIL', chave: EMAIL_KEY } });
    const audit = await admin.query('SELECT before, after FROM audit_log WHERE entity_id = $1', [supplierId]);
    expect(audit.rows).toContainEqual({
      before: null,
      after: { conta: { banco: '001', agencia: '1234-5', final: '-0' }, chavePix: { tipo: 'EMAIL' } },
    });
    const text = JSON.stringify([await stored(), audit.rows]);
    expect(text).not.toContain(EMAIL_KEY);
    expect(text).not.toContain('987654321');
    const list = await call('GET', '/fornecedores', finance);
    expect(list.body).not.toContain('banco');
  });

  it('a chave guardada à parte recupera os dados, e outra chave não', async () => {
    await change(1);
    const { banco_dados_enc: encrypted } = await stored();
    const recovered = createSecrets(Buffer.alloc(32, 7)).decrypt(encrypted, supplierId);
    expect(JSON.parse(recovered).conta).toEqual(ACCOUNT);
    expect(() => createSecrets(Buffer.alloc(32, 8)).decrypt(encrypted, supplierId)).toThrow('outra chave');
    // Copiado para outro favorecido, o texto cifrado não abre.
    expect(() => createSecrets(Buffer.alloc(32, 7)).decrypt(encrypted, company.empresaId)).toThrow();
  });
});
