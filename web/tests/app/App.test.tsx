import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';

beforeEach(() => window.history.replaceState(null, '', '/situacao'));

const ready = (): Response => Response.json({ status: 'ready' });
const notReady = (): Response =>
  Response.json({ code: 'SISTEMA_INDISPONIVEL', detail: 'db.interno' }, { status: 503 });

function stubFetch(...answers: Array<() => Response | Promise<Response>>) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const answer of answers) fetchMock.mockImplementationOnce(async () => answer());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('situação do sistema', () => {
  it('diz que o sistema está pronto quando o Backend confirma', async () => {
    stubFetch(ready);
    render(<App />);
    expect(await screen.findByText('O sistema está pronto')).toBeInTheDocument();
  });

  it('com 503, avisa sem mostrar detalhe interno e permite tentar de novo', async () => {
    const fetchMock = stubFetch(notReady, ready);
    render(<App />);
    expect(await screen.findByText('O sistema não está pronto')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('db.interno');

    const button = screen.getByRole('button', { name: 'Tentar novamente' });
    await userEvent.click(button);
    expect(await screen.findByText('O sistema está pronto')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(button).toHaveFocus();
  });

  it.each([
    ['queda de rede', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['resposta que não é do Backend', () => new Response('<html></html>')],
  ])('trata %s como sistema não pronto', async (_name, answer) => {
    stubFetch(answer);
    render(<App />);
    expect(await screen.findByText('O sistema não está pronto')).toBeInTheDocument();
  });

  it('durante a verificação, anuncia o estado e ignora novos cliques', async () => {
    const fetchMock = stubFetch(() => new Promise<Response>(() => {}));
    render(<App />);
    expect(await screen.findByRole('status')).toHaveTextContent('Verificando o sistema…');
    await userEvent.click(screen.getByRole('button', { name: 'Verificando…' }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('tema', () => {
  it('começa claro, muda para escuro e guarda a escolha', async () => {
    stubFetch(ready);
    render(<App />);
    const choice = await screen.findByLabelText('Tema');
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');

    await userEvent.selectOptions(choice, 'Escuro');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(localStorage.getItem('supply:tema')).toBe('escuro');
    await screen.findByText('O sistema está pronto');
  });
});
