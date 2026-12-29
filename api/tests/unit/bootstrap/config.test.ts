import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/bootstrap/config.js';

describe('configuração', () => {
  it('usa os valores padrão', () => {
    expect(loadConfig({ DATABASE_URL: 'postgresql://db/supply' })).toEqual({
      DATABASE_URL: 'postgresql://db/supply',
      PORT: 3000,
      LOG_LEVEL: 'info',
    });
  });

  it('impede o início e diz só o nome do que falta ou está errado', () => {
    expect(() => loadConfig({ PORT: 'valor-invalido' })).toThrow(
      /^Configuração ausente ou inválida: DATABASE_URL, PORT$/,
    );
  });
});
