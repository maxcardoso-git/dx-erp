import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../src/api/client';
import { App } from '../../src/app/App';
import { me, noSession, opened, problem, stubApi } from '../api';

const REFRESH = 'POST /api/auth/v1/refresh';
const LOGIN = 'POST /api/auth/v1/login';
const ME = 'GET /api/auth/v1/me';
const ACCEPT = 'POST /api/auth/v1/convites/aceitar';
const SETUP = 'POST /api/auth/v1/2fa/setup';
const CONFIRM = 'POST /api/auth/v1/2fa/confirm';
const LOGOUT = 'POST /api/auth/v1/logout';

const typed = 'frase longa de teste';
const signedIn = () => opened('abc', { status: 'autenticado' });

function open(address = '/') {
  window.history.replaceState(null, '', address);
  render(<App />);
}

async function fillLogin() {
  await userEvent.type(await screen.findByLabelText('E-mail'), 'pessoa@empresa.test');
  await userEvent.type(screen.getByLabelText('Senha'), typed);
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
}

beforeEach(() => setAccessToken(null));

describe('entrada', () => {
  it('quem não entrou vê a entrada, e depois a tela que abriu, com o menu', async () => {
    const calls = stubApi({ [REFRESH]: [noSession()], [LOGIN]: [signedIn()], [ME]: [me()] });
    open();
    expect(await screen.findByRole('heading', { name: 'Entrar no Supply' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    await fillLogin();
    expect(await screen.findByRole('heading', { name: 'Empresa Fictícia' })).toBeInTheDocument();
    const menu = screen.getByRole('navigation', { name: 'Principal' });
    expect(within(menu).getByRole('link', { name: 'Início' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(document.title).toBe('Início · Supply');
    expect(calls.at(-1)?.headers.get('authorization')).toBe('Bearer abc');
  });

  it('quem já entrou volta direto, sem digitar a senha', async () => {
    const calls = stubApi({ [REFRESH]: [opened('abc')], [ME]: [me()] });
    open();
    expect(await screen.findByText(/Você entrou como Pessoa Fictícia/)).toBeInTheDocument();
    expect(calls[0]?.headers.get('x-csrf')).toBe('1');
  });

  it('pede o código só quando a conta tem segundo fator, e mantém o que foi digitado', async () => {
    const calls = stubApi({
      [REFRESH]: [noSession()],
      [LOGIN]: [problem(401, 'TOTP_OBRIGATORIO', 'Informe o código'), signedIn()],
      [ME]: [me()],
    });
    open();
    await fillLogin();
    const code = await screen.findByLabelText('Código');
    await waitFor(() => expect(code).toHaveFocus());
    await userEvent.type(code, '123456{Enter}');
    await screen.findByText(/Você entrou como/);
    const [first, second] = calls.filter((call) => call.route === LOGIN);
    expect(first?.body).not.toHaveProperty('codigo');
    expect(second?.body).toEqual({ ...(first?.body as object), codigo: '123456' });
  });

  it('campo vazio não é enviado, e o foco vai para ele', async () => {
    const calls = stubApi({ [REFRESH]: [noSession()] });
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Entrar' }));
    expect(await screen.findByText('Digite o seu e-mail')).toBeInTheDocument();
    const email = screen.getByLabelText('E-mail');
    expect(email).toHaveFocus();
    expect(email).toHaveAccessibleDescription('Digite o seu e-mail');
    expect(calls).toHaveLength(1);
  });

  it('sair encerra a sessão e volta para a entrada', async () => {
    const calls = stubApi({
      [REFRESH]: [opened('abc')],
      [ME]: [me()],
      [LOGOUT]: [new Response(null, { status: 204 })],
    });
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Sair' }));
    expect(await screen.findByRole('heading', { name: 'Entrar no Supply' })).toBeInTheDocument();
    expect(calls.at(-1)?.route).toBe(LOGOUT);
  });
});

describe('convite', () => {
  async function createPassword() {
    await userEvent.type(await screen.findByLabelText('Nome'), 'Pessoa Fictícia');
    await userEvent.type(screen.getByLabelText('Senha'), typed);
    await userEvent.type(screen.getByLabelText('Repita a senha'), typed);
    await userEvent.click(screen.getByRole('button', { name: 'Criar senha e entrar' }));
  }

  it('a pessoa convidada cria a senha, liga o segundo fator, guarda os códigos e entra', async () => {
    const calls = stubApi({
      [ACCEPT]: [Response.json({ email: 'pessoa@empresa.test' })],
      [LOGIN]: [Response.json({ status: 'configurar_segundo_fator', token_configuracao: 'x' })],
      [SETUP]: [Response.json({ segredo: 'ABCDEFGH', uri: 'otpauth://totp/Supply' })],
      [CONFIRM]: [opened('abc', { codigos_recuperacao: ['AAAA-1111'] })],
      [ME]: [me()],
    });
    open('/convite#id.assinatura');
    await createPassword();

    expect(await screen.findByText('ABCD EFGH')).toBeInTheDocument();
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
      'Ligar o aplicativo',
    );
    await userEvent.type(screen.getByLabelText('Código'), '123456{Enter}');

    expect(await screen.findByText('AAAA-1111')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Já guardei os códigos' }));
    expect(await screen.findByText(/Você entrou como/)).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    expect(calls[0]?.body).toMatchObject({ convite: 'id.assinatura', nome: 'Pessoa Fictícia' });
  });

  it('convite vencido mostra o motivo, e senha recusada aparece no campo', async () => {
    stubApi({
      [ACCEPT]: [
        problem(422, 'CONVITE_EXPIRADO', 'Este convite já foi usado ou venceu'),
        problem(422, 'SENHA_FRACA', 'Esta senha é muito comum'),
      ],
    });
    open('/convite#id.assinatura');
    await createPassword();
    expect(await screen.findByRole('alert')).toHaveTextContent('já foi usado ou venceu');
    await userEvent.click(screen.getByRole('button', { name: 'Criar senha e entrar' }));
    await waitFor(() => expect(screen.getByLabelText('Senha')).toHaveFocus());
    expect(screen.getByLabelText('Senha')).toHaveAccessibleDescription(/muito comum/);
  });

  it('se a entrada falha depois de criar a senha, segue pela tela normal', async () => {
    stubApi({ [ACCEPT]: [Response.json({ email: 'pessoa@empresa.test' })] });
    open('/convite#id.assinatura');
    await createPassword();
    expect(await screen.findByText(/A sua senha foi criada/)).toBeInTheDocument();
    expect(screen.getByLabelText('E-mail')).toHaveValue('pessoa@empresa.test');
  });
});

describe('quando o sistema falha', () => {
  it('com 503 ao abrir, avisa sem detalhe interno e permite tentar de novo', async () => {
    stubApi({
      [REFRESH]: [problem(503, 'SISTEMA_INDISPONIVEL', 'db.interno'), opened('abc')],
      [ME]: [me()],
    });
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('O sistema não está pronto');
    expect(document.body).not.toHaveTextContent('db.interno');
    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText(/Você entrou como/)).toBeInTheDocument();
  });

  it('após 15 s sem resposta, avisa, mantém o texto digitado e não repete o envio', async () => {
    const late = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(late.signal);
    const calls = stubApi({
      [REFRESH]: [noSession()],
      [LOGIN]: [
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason));
          }),
      ],
    });
    open();
    await fillLogin();
    expect(await screen.findByRole('button', { name: 'Entrando…' })).toBeInTheDocument();
    late.abort(new DOMException('tempo', 'TimeoutError'));

    expect(await screen.findByRole('alert')).toHaveTextContent('não respondeu em 15 segundos');
    expect(screen.getByLabelText('E-mail')).toHaveValue('pessoa@empresa.test');
    expect(screen.getByLabelText('Senha')).toHaveValue(typed);
    expect(timeout).toHaveBeenCalledWith(15_000);
    expect(calls.filter((call) => call.route === LOGIN)).toHaveLength(1);
    timeout.mockRestore();
  });

  it('endereço que não existe mostra "Não encontrado"', async () => {
    stubApi({});
    open('/nada');
    expect(await screen.findByRole('heading', { name: 'Não encontrado' })).toBeInTheDocument();
  });
});
