import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ApprovalRequest } from '../../src/api/approvals';
import { setAccessToken } from '../../src/api/client';
import { App } from '../../src/app/App';
import { always, problem, sessionOf, stubApi } from '../api';

const CONTRACT = '00000000-0000-7000-8000-0000000000c1';
const PENDING = 'GET /api/app/v1/aprovacoes/pendentes';

const request = (id: string, extra: Partial<ApprovalRequest>): Partial<ApprovalRequest> => ({
  id,
  tipo_documento: 'CONTRATO',
  contrato_id: CONTRACT,
  valor: '12500.00',
  nivel_atual: 1,
  total_niveis: 2,
  status: 'PENDENTE',
  expira_em: '2099-01-01T12:00:00Z',
  version: 1,
  ...extra,
});
const first = request('p1', {});
const second = request('p2', { tipo_documento: 'ADITIVO', expira_em: '2026-01-01T12:00:00Z' });

const session = () => ({
  ...sessionOf('approvals:solicitacao:read', 'approvals:solicitacao:decide'),
  [`GET /api/app/v1/contratos/${CONTRACT}`]: always({
    id: CONTRACT,
    nome: 'Projeto Fictício',
    numero: 'CT-1',
    inicio_vigencia: '2026-01-01',
    fim_vigencia: '2026-12-31',
  }),
});

function open() {
  window.history.replaceState(null, '', '/aprovacoes');
  render(<App />);
}

const card = (name: string) => screen.findByRole('article', { name });

beforeEach(() => setAccessToken(null));

describe('aprovações (R8)', () => {
  it('contrato e aditivo aparecem na mesma lista, com valor, nível e prazo', async () => {
    stubApi({ ...session(), [PENDING]: always({ items: [first, second], next_cursor: null }) });
    open();
    const contract = await card('Contrato · Projeto Fictício');
    expect(contract).toHaveTextContent(/R\$\s12\.500,00/);
    expect(contract).toHaveTextContent('1 de 2');
    expect(contract).toHaveTextContent('Decidir até');
    expect(await card('Aditivo de contrato · Projeto Fictício')).toHaveTextContent(
      'Prazo vencido em',
    );
  });

  it('a previsão mostra quantos pontos a margem muda, e não reais', async () => {
    const forecast = request('p3', { tipo_documento: 'PREVISAO', valor: '2.01' });
    stubApi({ ...session(), [PENDING]: always({ items: [forecast], next_cursor: null }) });
    open();
    const shown = await card('Previsão do contrato · Projeto Fictício');
    expect(shown).toHaveTextContent('Mudança na margem');
    expect(shown).toHaveTextContent('2,01 pontos');
    expect(shown).not.toHaveTextContent('R$');
  });

  it('aprovar pede confirmação e diz que falta o próximo nível', async () => {
    const calls = stubApi({
      ...session(),
      [PENDING]: [
        Response.json({ items: [first], next_cursor: null }),
        Response.json({ items: [], next_cursor: null }),
      ],
      'POST /api/app/v1/aprovacoes/p1/decidir': always({ ...first, nivel_atual: 2, version: 2 }),
    });
    open();
    const contract = within(await card('Contrato · Projeto Fictício'));
    await userEvent.click(contract.getByRole('button', { name: /^Aprovar/ }));
    expect(calls.some(({ route }) => route.startsWith('POST /api/app'))).toBe(false);
    await userEvent.click(contract.getByRole('button', { name: 'Confirmar aprovação' }));

    expect(await screen.findByText(/Falta a aprovação do próximo/)).toBeInTheDocument();
    expect(await screen.findByText('Nenhum pedido espera a sua decisão.')).toBeInTheDocument();
    expect(calls.find(({ route }) => route.startsWith('POST /api/app'))?.body).toEqual({
      decisao: 'APROVAR',
      motivo: null,
      version: 1,
    });
  });

  it.each([
    ['Devolver', 'Confirmar devolução', 'DEVOLVER'],
    ['Recusar', 'Confirmar recusa', 'RECUSAR'],
  ])('%s exige o motivo', async (action, confirm, decisao) => {
    const calls = stubApi({
      ...session(),
      [PENDING]: always({ items: [first], next_cursor: null }),
      'POST /api/app/v1/aprovacoes/p1/decidir': always({ ...first, status: 'RECUSADA' }),
    });
    open();
    const contract = within(await card('Contrato · Projeto Fictício'));
    await userEvent.click(contract.getByRole('button', { name: new RegExp(`^${action}`) }));
    await userEvent.click(contract.getByRole('button', { name: confirm }));
    const reason = contract.getByLabelText('Motivo');
    await waitFor(() => expect(reason).toBeInvalid());
    expect(calls.some(({ route }) => route.startsWith('POST /api/app'))).toBe(false);

    await userEvent.type(reason, 'Valor errado');
    await userEvent.click(contract.getByRole('button', { name: confirm }));
    await waitFor(() =>
      expect(calls.find(({ route }) => route.startsWith('POST /api/app'))?.body).toEqual({
        decisao,
        motivo: 'Valor errado',
        version: 1,
      }),
    );
  });

  it('quem criou o documento vê o motivo do impedimento', async () => {
    const reason = 'Quem criou, alterou ou enviou não pode aprovar';
    stubApi({
      ...session(),
      [PENDING]: always({ items: [first], next_cursor: null }),
      'POST /api/app/v1/aprovacoes/p1/decidir': [problem(403, 'SEGREGACAO_VIOLADA', reason)],
    });
    open();
    const contract = within(await card('Contrato · Projeto Fictício'));
    await userEvent.click(contract.getByRole('button', { name: /^Aprovar/ }));
    await userEvent.click(contract.getByRole('button', { name: 'Confirmar aprovação' }));
    expect(await screen.findByText(reason)).toBeInTheDocument();
  });
});
