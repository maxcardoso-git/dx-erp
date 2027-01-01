import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { setAccessToken } from '../../src/api/client';
import { App } from '../../src/app/App';
import { toAuditFilters } from '../../src/features/audit/filters';
import { always, sessionOf, stubApi } from '../api';

const AUDIT = 'GET /api/admin/v1/auditoria';
const VERIFY = 'GET /api/admin/v1/auditoria/verificar-cadeia';

const record = {
  id: 'r1',
  acao: 'APROVACAO_DECIDIDA',
  entidade: 'solicitacao_aprovacao',
  entidade_id: 'p1',
  usuario: { id: 'u2', nome: 'Aprovadora Fictícia' },
  ocorrido_em: '2026-01-10T15:30:00Z',
  antes: { status: 'PENDENTE', valor: '100.00' },
  depois: { status: 'APROVADA', valor: '100.00' },
  ip: null,
};

function open(address = '/auditoria') {
  window.history.replaceState(null, '', address);
  render(<App />);
}

beforeEach(() => setAccessToken(null));

describe('auditoria (R16)', () => {
  it('mostra quem fez, quando, e só os campos que mudaram', async () => {
    stubApi({
      ...sessionOf('identity:auditoria:read'),
      [AUDIT]: always({ items: [record], next_cursor: null }),
    });
    open();
    const entry = await screen.findByRole('article');
    expect(entry).toHaveTextContent('Aprovadora Fictícia');
    expect(entry).toHaveTextContent('10/01/2026, 12:30');
    await userEvent.click(within(entry).getByText('Ver o que mudou'));
    const row = within(entry).getByRole('row', { name: /Situação/ });
    expect(row).toHaveTextContent('PENDENTE');
    expect(row).toHaveTextContent('APROVADA');
    expect(within(entry).queryByText('100.00')).not.toBeInTheDocument();
  });

  it('os filtros vão para o endereço, e o último dia entra inteiro na consulta', async () => {
    const calls = stubApi({
      ...sessionOf('identity:auditoria:read'),
      [AUDIT]: always({ items: [], next_cursor: null }),
    });
    open('/auditoria?entidade=contrato&de=2026-01-01');
    await userEvent.type(await screen.findByLabelText(/^Até/), '2026-01-31');
    await userEvent.click(screen.getByRole('button', { name: 'Filtrar registros' }));
    await waitFor(() => expect(window.location.search).toContain('ate=2026-01-31'));
    await waitFor(() =>
      expect(calls.filter(({ route }) => route === AUDIT).at(-1)?.query).toEqual({
        entidade: 'contrato',
        de: '2026-01-01T03:00:00.000Z',
        ate: '2026-02-01T03:00:00.000Z',
      }),
    );
    expect(await screen.findByText('Nenhum resultado para estes filtros')).toBeInTheDocument();
  });

  it('filtro inválido no endereço é ignorado', () => {
    expect(toAuditFilters({ entidade: 'toString', de: '2026-13-45', ate: 7 })).toEqual({
      entidade: undefined,
      de: undefined,
      ate: undefined,
    });
  });

  it('avisa quando a sequência foi alterada', async () => {
    stubApi({
      ...sessionOf('identity:auditoria:read'),
      [AUDIT]: always({ items: [record], next_cursor: null }),
      [VERIFY]: always({ integra: false, registros_conferidos: 4, quebrada_em: '5' }),
    });
    open();
    await userEvent.click(await screen.findByRole('button', { name: /Conferir se algum/ }));
    expect(
      await screen.findByText(/a sequência foi alterada a partir do registro 5/),
    ).toBeInTheDocument();
  });
});
