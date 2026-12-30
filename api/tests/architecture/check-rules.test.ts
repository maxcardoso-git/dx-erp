import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkDirectory, checkSource } from '../../scripts/check-rules.js';

const DOMAIN = 'modules/contracts/domain/contrato.ts';

describe('regras do código', () => {
  it('o código do projeto não tem violação', () => {
    const src = fileURLToPath(new URL('../../src', import.meta.url));
    expect(checkDirectory(src)).toEqual([]);
  });

  it.each([
    ['domínio que usa framework', DOMAIN, `import Fastify from 'fastify';`],
    ['domínio que usa aplicação', DOMAIN, `import { x } from '../application/x.js';`],
    ['domínio que usa outro módulo', DOMAIN, `import type { T } from '../../parties/domain/t.js';`],
    ['importação dinâmica proibida', DOMAIN, `const x = await import('../../../bootstrap/app.js');`],
    [
      'aplicação que usa o banco',
      'modules/contracts/application/criar.ts',
      `import { withTenant } from '../../../shared/infrastructure/database.js';`,
    ],
    [
      'entrada que usa saída',
      'modules/contracts/adapters/inbound/rotas.ts',
      `import { repo } from '../outbound/repo.js';`,
    ],
    [
      'saída que usa o domínio de outro módulo',
      'modules/contracts/adapters/outbound/clientes.ts',
      `import { Cliente } from '../../../parties/domain/cliente.js';`,
    ],
    ['base que usa um módulo', 'shared/domain/x.ts', `export * from '../../modules/parties/domain/c.js';`],
    ['arquivo fora das camadas', 'utils/x.ts', `export const x = 1;`],
  ])('barra %s', (_name, file, source) => {
    expect(checkSource(file, source)).toHaveLength(1);
  });

  it.each([
    ['parseFloat', 'const v = parseFloat(texto);'],
    ['Number', 'const v = Number(texto);'],
    ['toNumber', 'const v = valor.toNumber();'],
    ['conversão com +', 'const v = +texto;'],
    ['número com casas decimais', 'const taxa = 0.05;'],
  ])('barra ponto flutuante no domínio: %s', (_name, source) => {
    expect(checkSource(DOMAIN, source)).toHaveLength(1);
  });

  it('aceita decimal, inteiros e a porta publicada por outro módulo', () => {
    expect(
      checkSource(DOMAIN, `import { Decimal } from 'decimal.js';\nconst v = new Decimal('0.05').times(12);`),
    ).toEqual([]);
    expect(
      checkSource(
        'modules/contracts/adapters/outbound/clientes.ts',
        `import type { ClienteQueryPort } from '../../../parties/application/ports/cliente-query.js';`,
      ),
    ).toEqual([]);
  });
});
