import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/bootstrap/config.js';

const key = Buffer.alloc(32, 1);
const required = {
  AMBIENTE: 'homologacao',
  DATABASE_URL: 'postgresql://db/supply',
  MASTER_KEY: key.toString('base64'),
  APP_URL: 'https://supply.exemplo.test/',
  SMTP_URL: 'smtp://mailpit:1025',
  MAIL_FROM: 'supply@exemplo.test',
  CLAMAV_URL: 'tcp://clamav:3310',
};

describe('configuração', () => {
  it('usa os valores padrão', () => {
    expect(loadConfig(required)).toEqual({
      ...required,
      MASTER_KEY: key,
      APP_URL: 'https://supply.exemplo.test',
      TRUSTED_PROXIES: 1,
      PORT: 3000,
      LOG_LEVEL: 'info',
    });
  });

  it('impede o início e diz só o nome do que falta ou está errado', () => {
    const { DATABASE_URL: _missing, ...rest } = required;
    expect(() => loadConfig({ ...rest, PORT: 'valor-invalido' })).toThrow(
      /^Configuração ausente ou inválida: DATABASE_URL, PORT$/,
    );
  });

  it('em homologação, recusa serviço de e-mail real e endereço sem HTTPS', () => {
    expect(() => loadConfig({ ...required, SMTP_URL: 'smtps://smtp.real.test' })).toThrow(/: SMTP_URL$/);
    expect(() => loadConfig({ ...required, APP_URL: 'http://supply.exemplo.test' })).toThrow(/: APP_URL$/);
  });

  it('recusa uma chave mestra curta', () => {
    const short = Buffer.alloc(16, 1).toString('base64');
    expect(() => loadConfig({ ...required, MASTER_KEY: short })).toThrow(/: MASTER_KEY$/);
  });
});
