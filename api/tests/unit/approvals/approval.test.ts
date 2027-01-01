import { describe, expect, it } from 'vitest';
import {
  assertValidRule,
  decide,
  escalate,
  resolveRule,
  type ApprovalRequest,
  type ApprovalRule,
  type DecisionType,
  type Role,
} from '../../../src/modules/approvals/domain/approval.js';
import { SYSTEM_PROFILES, type SystemProfile } from '../../../src/shared/domain/access.js';

const NOW = new Date('2026-03-10T12:00:00Z');

const rule = (changes: Partial<ApprovalRule> = {}): ApprovalRule => ({
  id: 'regra-1',
  tipoDocumento: 'LOTE_PAGAMENTO',
  faixaMin: '0.00',
  faixaMax: '5000.00',
  niveis: [{ aprovadores: ['FINANCEIRO'] }],
  prazoHoras: 48,
  ...changes,
});

const pending = (changes: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: 'pedido-1',
  tipoDocumento: 'LOTE_PAGAMENTO',
  documentoId: 'lote-1',
  contratoId: null,
  valor: '9000.00',
  conteudoHash: 'a'.repeat(64),
  autorId: 'autor',
  coautorIds: ['quem-alterou'],
  solicitanteId: 'quem-enviou',
  niveis: [{ aprovadores: ['FINANCEIRO'] }, { aprovadores: ['ADMINISTRADOR'] }],
  prazoHoras: 48,
  nivelAtual: 1,
  status: 'PENDENTE',
  expiraEm: NOW,
  decisoes: [],
  version: 1,
  ...changes,
});

const role = (perfil: SystemProfile, changes: Partial<Role> = {}): Role => ({
  perfil,
  escopoTipo: 'EMPRESA',
  escopoIds: [],
  ...changes,
});

const vote = (
  request: ApprovalRequest,
  usuarioId: string,
  roles: Role[],
  decisao: DecisionType = 'APROVAR',
  motivo: string | null = null,
): ApprovalRequest => decide(request, { usuarioId, roles, decisao, motivo, now: NOW });

describe('alçada conforme o valor', () => {
  const rules = [rule(), rule({ id: 'regra-2', faixaMin: '5000.01', faixaMax: null })];

  it.each([
    ['0.00', 'regra-1'],
    ['5000.00', 'regra-1'],
    ['5000.01', 'regra-2'],
    ['10000.00', 'regra-2'],
  ])('R$ %s segue a %s', (valor, id) => {
    expect(resolveRule(rules, 'LOTE_PAGAMENTO', valor).id).toBe(id);
  });

  it('sem alçada para o documento ou para o valor, o pedido é recusado', () => {
    const refused = expect.objectContaining({ code: 'ALCADA_NAO_CONFIGURADA' });
    expect(() => resolveRule(rules, 'CONTRATO', '10.00')).toThrow(refused);
    expect(() => resolveRule([rule()], 'LOTE_PAGAMENTO', '5000.01')).toThrow(refused);
  });

  it('faixas que se cruzam são recusadas, inclusive num só valor', () => {
    const crossing = rule({ id: 'nova', faixaMin: '5000.00', faixaMax: null });
    expect(() => assertValidRule(crossing, [rule()])).toThrow(expect.objectContaining({ code: 'FAIXA_SOBREPOSTA' }));
    expect(() => assertValidRule({ ...crossing, tipoDocumento: 'TITULO' }, [rule()])).not.toThrow();
    expect(() => assertValidRule({ ...crossing, faixaMin: '5000.01' }, [rule()])).not.toThrow();
    expect(() => assertValidRule(rule({ faixaMax: null }), [rule()])).not.toThrow();
  });

  it('máximo menor que o mínimo e perfil que não decide são recusados', () => {
    const inverted = rule({ faixaMin: '10.00', faixaMax: '9.99' });
    expect(() => assertValidRule(inverted, [])).toThrow(expect.objectContaining({ code: 'FAIXA_INVALIDA' }));
    const auditor = rule({ niveis: [{ aprovadores: ['AUDITOR'] }] });
    expect(() => assertValidRule(auditor, [])).toThrow(expect.objectContaining({ code: 'APROVADOR_INVALIDO' }));
  });
});

describe('quem pode decidir (R8.1)', () => {
  const profiles = Object.keys(SYSTEM_PROFILES) as SystemProfile[];

  it.each(profiles)('com o perfil %s, quem criou, alterou ou enviou o documento é impedido', (perfil) => {
    const request = pending({ niveis: [{ aprovadores: [perfil] }] });
    for (const usuarioId of ['autor', 'quem-alterou', 'quem-enviou']) {
      expect(() => vote(request, usuarioId, [role(perfil)])).toThrow(
        expect.objectContaining({ code: 'AUTOR_NAO_APROVA' }),
      );
    }
  });

  it.each(profiles)('o perfil %s só decide no nível em que consta', (perfil) => {
    if (perfil === 'FINANCEIRO') expect(vote(pending(), 'outra', [role(perfil)]).nivelAtual).toBe(2);
    else expect(() => vote(pending(), 'outra', [role(perfil)])).toThrow(expect.objectContaining({ kind: 'not_found' }));
  });

  it('o gestor decide só nos contratos dele', () => {
    const request = pending({ contratoId: 'contrato-1', niveis: [{ aprovadores: ['GESTOR_CONTRATO'] }] });
    const manager = (escopoIds: string[]) => [role('GESTOR_CONTRATO', { escopoTipo: 'CONTRATO', escopoIds })];
    expect(vote(request, 'gestor', manager(['contrato-1'])).status).toBe('APROVADA');
    const refused = expect.objectContaining({ kind: 'not_found' });
    expect(() => vote(request, 'gestor', manager(['contrato-2']))).toThrow(refused);
    expect(() => vote({ ...request, contratoId: null }, 'gestor', manager(['contrato-1']))).toThrow(refused);
  });

  it('a mesma pessoa não aprova dois níveis', () => {
    const both = [role('FINANCEIRO'), role('ADMINISTRADOR')];
    const second = vote(pending(), 'outra', both);
    expect(second.status).toBe('PENDENTE');
    expect(() => vote(second, 'outra', both)).toThrow(expect.objectContaining({ code: 'JA_DECIDIU' }));
    expect(vote(second, 'terceira', both).status).toBe('APROVADA');
  });
});

describe('decisão', () => {
  it.each([
    ['RECUSAR', 'RECUSADA'],
    ['DEVOLVER', 'DEVOLVIDA'],
  ] as const)('%s exige motivo e encerra o pedido', (decisao, status) => {
    const finance = [role('FINANCEIRO')];
    expect(() => vote(pending(), 'outra', finance, decisao)).toThrow(
      expect.objectContaining({ code: 'MOTIVO_OBRIGATORIO' }),
    );
    const closed = vote(pending(), 'outra', finance, decisao, 'Valor errado');
    expect(closed.status).toBe(status);
    expect(() => vote(closed, 'terceira', finance)).toThrow(expect.objectContaining({ code: 'APROVACAO_ENCERRADA' }));
  });
});

describe('prazo vencido (R8.3)', () => {
  it('sobe de nível e, no último, fica nele com um novo prazo', () => {
    const next = new Date('2026-03-12T12:00:00Z');
    const second = escalate(pending(), NOW);
    expect(second).toMatchObject({ nivelAtual: 2, status: 'PENDENTE', expiraEm: next });
    expect(escalate(second, NOW)).toMatchObject({ nivelAtual: 2, status: 'PENDENTE', expiraEm: next });
  });
});
