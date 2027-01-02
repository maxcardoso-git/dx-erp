import { expect, test, type Page } from '@playwright/test';
import type { Permission } from '../../src/features/access/permissions';

const ME = '00000000-0000-7000-8000-000000000001';
const OTHER = '00000000-0000-7000-8000-000000000002';
const ID = '00000000-0000-7000-8000-0000000000a1';
const SUPPLIER = `/api/admin/v1/fornecedores/${ID}`;
const BANK = `${SUPPLIER}/dados-bancarios`;

interface Answer {
  status?: number;
  body: unknown;
}
type Api = Record<string, (body: unknown) => Answer>;

const listOf = (...items: object[]) => (): Answer => ({ body: { items, next_cursor: null } });
const refused = (status: number, code: string, title: string) => (): Answer => ({
  status,
  body: { status, code, title },
});

/** Simula o Backend para quem já entrou com estas permissões. Rota não prevista responde 404. */
async function signedIn(page: Page, permissions: Permission[], api: Api): Promise<void> {
  const answers: Api = {
    'POST /api/auth/v1/refresh': () => ({
      body: { access_token: 'abc', expira_em: '2099-01-01T12:00:00Z' },
    }),
    'GET /api/auth/v1/me': () => ({
      body: {
        usuario: { id: ME, nome: 'Pessoa Fictícia', email: 'pessoa@empresa.test', perfis: [] },
        empresa: { razao_social: 'Empresa Fictícia' },
        permissoes: permissions.map((permissao) => ({
          permissao,
          escopo_tipo: 'EMPRESA',
          escopo_ids: [],
        })),
      },
    }),
    ...api,
  };
  await page.route(
    ({ pathname }) => pathname.startsWith('/api/'),
    async (route) => {
      const request = route.request();
      const name = `${request.method()} ${new URL(request.url()).pathname}`;
      const answer = answers[name] ?? refused(404, 'NAO_ENCONTRADO', `Sem resposta para ${name}`);
      const { status = 200, body } = answer(request.postDataJSON());
      await route.fulfill({ status, json: body });
    },
  );
}

test.afterEach(async ({ page }) => {
  const overflow = () =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth;
  expect(await page.evaluate(overflow), 'a página não rola para o lado').toBeLessThanOrEqual(0);
});

test('a recusa do cliente mostra o motivo e mantém o que foi digitado (R5.1)', async ({ page }) => {
  const reason = 'Já existe um cadastro com este CNPJ';
  await signedIn(page, ['parties:cliente:read', 'parties:cliente:create'], {
    'POST /api/admin/v1/clientes': refused(409, 'DOCUMENTO_DUPLICADO', reason),
  });
  await page.goto('/cadastros/clientes/novo');
  await page.getByLabel('CNPJ').fill('12ABC34501DE35');
  await page.getByLabel('Razão social').fill('Cliente Fictício');
  await page.getByLabel('E-mail de cobrança').fill('cliente@empresa.test');
  await page.getByLabel('Prazo de pagamento').fill('30');
  await page.getByLabel('Forma de pagamento').selectOption('PIX');
  await page.getByRole('button', { name: 'Cadastrar cliente' }).click();
  await expect(page.getByRole('alert')).toContainText(reason);
  await expect(page.getByLabel('Razão social')).toHaveValue('Cliente Fictício');
});

for (const [who, author] of [
  ['quem alterou a conta não a confirma', ME],
  ['outra pessoa confirma a conta', OTHER],
] as const) {
  test(`${who} (R12.3)`, async ({ page }) => {
    let sent: unknown = null;
    const details = (situacao: string) => ({
      situacao,
      conta: { banco: '001', agencia: '0001', numero: '12345-6', tipo: 'CORRENTE' },
      chave_pix: null,
      alterado_em: '2026-01-10T12:00:00Z',
      alterado_por: author,
      confirmado_em: null,
      version: 3,
    });
    await signedIn(page, ['parties:banco:read', 'parties:banco:approve'], {
      [`GET ${SUPPLIER}`]: () => ({
        body: {
          id: ID,
          cnpj: '12ABC34501DE35',
          papeis: ['FORNECEDOR'],
          razao_social: 'Fornecedor Fictício',
          status: 'ATIVO',
          version: 3,
        },
      }),
      [`GET ${BANK}`]: () => ({ body: details(sent ? 'CONFIRMADO' : 'AGUARDANDO_CONFIRMACAO') }),
      [`POST ${BANK}/confirmar`]: (body) => {
        sent = body;
        return { body: details('CONFIRMADO') };
      },
    });
    await page.goto(`/cadastros/fornecedores/${ID}/conta`);
    const confirm = page.getByRole('button', { name: 'Confirmar dados bancários' });
    if (author === ME) {
      await expect(page.getByText(/Peça a outra pessoa para confirmá-los/)).toBeVisible();
      await expect(confirm).toHaveCount(0);
      return;
    }
    await confirm.click();
    await expect(page.getByText('Dados bancários confirmados.')).toBeVisible();
    expect(sent).toEqual({ version: 3 });
  });
}

test('as pendências ficam em uma lista, e a decisão sai só com o teclado (R8.2)', async ({
  page,
}) => {
  const contract = '00000000-0000-7000-8000-0000000000c1';
  const request = (id: string, tipo_documento: string, valor: string) => ({
    id,
    tipo_documento,
    contrato_id: contract,
    valor,
    nivel_atual: 1,
    total_niveis: 1,
    status: 'PENDENTE',
    expira_em: '2099-01-01T12:00:00Z',
    version: 1,
  });
  const all = [request('p1', 'CONTRATO', '12500.00'), request('p2', 'PREVISAO', '2.01')];
  let decision: unknown = null;
  await signedIn(page, ['approvals:solicitacao:read', 'approvals:solicitacao:decide'], {
    'GET /api/app/v1/aprovacoes/pendentes': () => listOf(...(decision ? all.slice(1) : all))(),
    [`GET /api/app/v1/contratos/${contract}`]: () => ({
      body: {
        id: contract,
        nome: 'Projeto Fictício',
        numero: 'CT-1',
        inicio_vigencia: '2026-01-01',
        fim_vigencia: '2026-12-31',
      },
    }),
    'POST /api/app/v1/aprovacoes/p1/decidir': (body) => {
      decision = body;
      return { body: { ...all[0], status: 'APROVADA', version: 2 } };
    },
  });
  await page.goto('/aprovacoes');
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article', { name: /^Previsão/ })).toContainText('2,01 pontos');

  const first = page.getByRole('article', { name: /^Contrato/ });
  await first.getByRole('button', { name: /^Aprovar/ }).focus();
  await page.keyboard.press('Enter');
  const confirm = first.getByRole('button', { name: 'Confirmar aprovação' });
  for (let steps = 0; steps < 20; steps += 1) {
    if (await confirm.evaluate((button) => button === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Contrato: pedido aprovado.')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(1);
  expect(decision).toEqual({ decisao: 'APROVAR', motivo: null, version: 1 });
});

test('a auditoria mostra quem fez, quando e o que mudou (R16.1)', async ({ page }) => {
  await signedIn(page, ['identity:auditoria:read'], {
    'GET /api/admin/v1/auditoria': listOf({
      id: 'r1',
      acao: 'APROVACAO_DECIDIDA',
      entidade: 'solicitacao_aprovacao',
      entidade_id: 'p1',
      usuario: { id: OTHER, nome: 'Aprovadora Fictícia' },
      ocorrido_em: '2026-01-10T15:30:00Z',
      antes: { status: 'PENDENTE' },
      depois: { status: 'APROVADA' },
      ip: null,
    }),
  });
  await page.goto('/auditoria');
  const entry = page.getByRole('article');
  await expect(entry).toContainText('Aprovadora Fictícia');
  await expect(entry).toContainText('10/01/2026, 12:30');
  await entry.getByText('Ver o que mudou').click();
  await expect(entry.getByText('APROVADA')).toBeVisible();
});
