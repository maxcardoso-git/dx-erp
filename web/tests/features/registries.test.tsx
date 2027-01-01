import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { setAccessToken } from '../../src/api/client';
import type { BankDetails, Partner } from '../../src/api/partners';
import { App } from '../../src/app/App';
import { always, me, opened, problem, sessionOf, stubApi, USER_ID } from '../api';

const ID = '00000000-0000-7000-8000-0000000000a1';
const OTHER = '00000000-0000-7000-8000-000000000002';
const CUSTOMERS = '/api/admin/v1/clientes';
const SUPPLIER = `/api/admin/v1/fornecedores/${ID}`;
const BANK = `${SUPPLIER}/dados-bancarios`;
const BANK_PAGE = `/cadastros/fornecedores/${ID}/conta`;

const supplier: Partial<Partner> = {
  id: ID,
  cnpj: '12ABC34501DE35',
  papeis: ['FORNECEDOR'],
  razao_social: 'Fornecedor Fictício',
  status: 'ATIVO',
  version: 3,
};

const waiting = (alterado_por: string): Partial<BankDetails> => ({
  situacao: 'AGUARDANDO_CONFIRMACAO',
  conta: { banco: '001', agencia: '0001', numero: '12345-6', tipo: 'CORRENTE' },
  chave_pix: null,
  alterado_em: '2026-01-10T12:00:00Z',
  alterado_por,
  confirmado_em: null,
  version: 3,
});

function open(address: string) {
  window.history.replaceState(null, '', address);
  render(<App />);
}

beforeEach(() => setAccessToken(null));

describe('menu conforme o perfil', () => {
  const menu = () => screen.findByRole('navigation', { name: 'Principal' });
  const names = (nav: HTMLElement) =>
    within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent);

  it('sem permissão, não mostra aprovações, cadastros nem auditoria', async () => {
    stubApi(sessionOf());
    open('/');
    expect(names(await menu())).toEqual(['Início', 'Situação do sistema']);
  });

  it('mostra só os cadastros que a pessoa consulta, e abre o primeiro', async () => {
    stubApi({
      ...sessionOf('parties:cliente:read', 'catalog:taxonomia:read'),
      [`GET ${CUSTOMERS}`]: always({ items: [], next_cursor: null }),
    });
    open('/cadastros');
    expect(await screen.findByRole('heading', { name: 'Clientes' })).toBeInTheDocument();
    expect(names(await menu())).toContain('Cadastros');
    expect(names(screen.getByRole('navigation', { name: 'Cadastros' }))).toEqual([
      'Clientes',
      'Centros de custo',
    ]);
    expect(screen.queryByRole('link', { name: 'Cadastrar cliente' })).not.toBeInTheDocument();
  });

  it('quem cuida só de alguns contratos decide aprovações, mas não abre cadastros', async () => {
    stubApi({
      'POST /api/auth/v1/refresh': [opened('abc')],
      'GET /api/auth/v1/me': [
        me(['approvals:solicitacao:decide', 'parties:cliente:read'], 'CONTRATO'),
      ],
    });
    open('/');
    expect(names(await menu())).toEqual(['Início', 'Aprovações', 'Situação do sistema']);
  });
});

describe('cadastro de cliente (R5)', () => {
  it('recusa mostra o motivo, no alto ou no campo, e mantém o que foi digitado', async () => {
    const repeated = 'Já existe um cadastro com este CNPJ';
    const short = 'Muito curto';
    const calls = stubApi({
      ...sessionOf('parties:cliente:read', 'parties:cliente:create'),
      [`POST ${CUSTOMERS}`]: [
        problem(409, 'DOCUMENTO_DUPLICADO', repeated),
        problem(422, 'DADOS_INVALIDOS', 'Dados inválidos', [{ field: 'cnpj', message: short }]),
      ],
    });
    open('/cadastros/clientes/novo');
    const cnpj = await screen.findByLabelText('CNPJ');
    await userEvent.type(cnpj, '12ABC34501DE35');
    await userEvent.type(screen.getByLabelText('Razão social'), 'Cliente Fictício');
    await userEvent.type(screen.getByLabelText('E-mail de cobrança'), 'cliente@empresa.test');
    await userEvent.type(screen.getByLabelText('Prazo de pagamento'), '30');
    await userEvent.selectOptions(screen.getByLabelText('Forma de pagamento'), 'PIX');
    const submit = screen.getByRole('button', { name: 'Cadastrar cliente' });
    await userEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent(repeated);

    await userEvent.click(submit);
    await waitFor(() => expect(cnpj).toHaveAccessibleDescription(expect.stringContaining(short)));
    expect(cnpj).toBeInvalid();
    expect(cnpj).toHaveValue('12ABC34501DE35');
    expect(calls.at(-1)?.body).toMatchObject({
      cnpj: '12ABC34501DE35',
      razao_social: 'Cliente Fictício',
      nome_fantasia: null,
      condicao_pgto_dias: 30,
    });
  });
});

describe('dados bancários (R12)', () => {
  it('quem alterou a conta não pode confirmá-la', async () => {
    stubApi({
      ...sessionOf('parties:banco:read', 'parties:banco:update', 'parties:banco:approve'),
      [`GET ${SUPPLIER}`]: always(supplier),
      [`GET ${BANK}`]: always(waiting(USER_ID)),
    });
    open(BANK_PAGE);
    expect(await screen.findByText(/Peça a outra pessoa para confirmá-los/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Confirmar dados bancários' }),
    ).not.toBeInTheDocument();
  });

  it('outra pessoa confirma a versão que conferiu', async () => {
    const calls = stubApi({
      ...sessionOf('parties:banco:read', 'parties:banco:approve'),
      [`GET ${SUPPLIER}`]: always(supplier),
      [`GET ${BANK}`]: always(waiting(OTHER)),
      [`POST ${BANK}/confirmar`]: always({ ...waiting(OTHER), situacao: 'CONFIRMADO', version: 4 }),
    });
    open(BANK_PAGE);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar dados bancários' }));
    expect(await screen.findByText('Dados bancários confirmados.')).toBeInTheDocument();
    expect(calls.find(({ route }) => route === `POST ${BANK}/confirmar`)?.body).toEqual({
      version: 3,
    });
    expect(
      screen.queryByRole('button', { name: 'Alterar dados bancários' }),
    ).not.toBeInTheDocument();
  });

  it('a mudança não sai sem o código do segundo fator', async () => {
    const calls = stubApi({
      ...sessionOf('parties:banco:read', 'parties:banco:update'),
      [`GET ${SUPPLIER}`]: always(supplier),
      [`GET ${BANK}`]: always(waiting(OTHER)),
      [`PUT ${BANK}`]: always(waiting(USER_ID)),
    });
    open(BANK_PAGE);
    await userEvent.click(await screen.findByRole('button', { name: 'Alterar dados bancários' }));
    const code = screen.getByLabelText('Código');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar dados bancários' }));
    await waitFor(() => expect(code).toBeInvalid());
    expect(calls.some(({ route }) => route.startsWith('PUT'))).toBe(false);

    await userEvent.type(code, '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar dados bancários' }));
    expect(
      await screen.findByText(/Agora outra pessoa precisa confirmá-los/),
    ).toBeInTheDocument();
    expect(calls.find(({ route }) => route === `PUT ${BANK}`)?.body).toMatchObject({
      codigo: '123456',
      version: 3,
    });
  });
});

describe('alíquotas e contas (R5)', () => {
  it('alíquota com datas sobrepostas mostra o motivo, e o percentual vai como fração', async () => {
    const reason = 'Já existe uma alíquota deste imposto nestas datas';
    const calls = stubApi({
      ...sessionOf('catalog:fiscal:read', 'catalog:fiscal:admin'),
      'GET /api/admin/v1/parametros-fiscais': always({ items: [], next_cursor: null }),
      'POST /api/admin/v1/parametros-fiscais': [problem(409, 'VIGENCIA_SOBREPOSTA', reason)],
    });
    open('/cadastros/aliquotas');
    await userEvent.click(await screen.findByRole('button', { name: 'Criar alíquota' }));
    await userEvent.type(screen.getByLabelText('Alíquota'), '0,65');
    await userEvent.type(screen.getByLabelText('Vale desde'), '2026-01-01');
    await userEvent.click(screen.getByRole('button', { name: 'Criar alíquota' }));
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(calls.find(({ route }) => route.startsWith('POST /api/admin'))?.body).toMatchObject({
      aliquota: '0.0065',
      vigencia_fim: null,
    });
  });

  it('conta já usada não é excluída, e o motivo aparece na confirmação', async () => {
    const reason = 'Esta conta já foi usada. Inative-a';
    const account = {
      id: ID,
      codigo: '3.1',
      nome: 'Serviços',
      tipo: 'ANALITICA',
      linha_dre: 'RECEITA_BRUTA',
      ativa: true,
    };
    stubApi({
      ...sessionOf('catalog:plano:read', 'catalog:plano:admin'),
      'GET /api/admin/v1/plano-contas': always({ items: [account], next_cursor: null }),
      [`DELETE /api/admin/v1/plano-contas/${ID}`]: [problem(409, 'CONTA_EM_USO', reason)],
    });
    open('/cadastros/contas');
    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Serviços' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Excluir conta' }));
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.getByText('3.1')).toBeInTheDocument();
  });
});
