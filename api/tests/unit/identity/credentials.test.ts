import { randomBytes } from 'node:crypto';
import type argon2 from 'argon2';
import { generateSync } from 'otplib';
import { describe, expect, it } from 'vitest';
import {
  createPasswordHasher,
  createTokenIssuer,
  totp,
} from '../../../src/modules/identity/adapters/outbound/credentials.js';
import { createSecrets } from '../../../src/shared/infrastructure/secrets.js';

describe('senhas', () => {
  it('nunca faz mais de quatro cálculos ao mesmo tempo', async () => {
    let running = 0;
    let highest = 0;
    const slow = {
      async hash() {
        running += 1;
        highest = Math.max(highest, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return 'hash';
      },
    } as unknown as typeof argon2;
    const hasher = createPasswordHasher(4, slow);
    await Promise.all(Array.from({ length: 20 }, () => hasher.hash('senha')));
    expect(highest).toBe(4);
  });

  it('confere a senha certa e recusa a errada e a conta inexistente', async () => {
    const hasher = createPasswordHasher();
    const saved = await hasher.hash('uma senha longa de teste');
    expect(saved).toMatch(/^\$argon2id\$/);
    expect(await hasher.verify(saved, 'uma senha longa de teste')).toBe(true);
    expect(await hasher.verify(saved, 'outra senha')).toBe(false);
    expect(await hasher.verify(null, 'uma senha longa de teste')).toBe(false);
  });
});

describe('segundo fator', () => {
  it('o mesmo código não vale duas vezes', () => {
    const secret = totp.createSecret();
    const now = new Date();
    const code = generateSync({ secret, epoch: Math.floor(now.getTime() / 1000) });
    const step = totp.verify(secret, code, null, now);
    expect(step).not.toBeNull();
    expect(totp.verify(secret, code, step, now)).toBeNull();
  });
});

describe('tokens', () => {
  it('o token do cadastro do segundo fator não abre o sistema', async () => {
    const tokens = createTokenIssuer(randomBytes(32));
    const setup = await tokens.issueSetup({ usuarioId: 'u', empresaId: 'e' });
    expect(await tokens.readSetup(setup)).toEqual({ usuarioId: 'u', empresaId: 'e' });
    expect(await tokens.readAccess(setup)).toBeNull();
  });

  it('recusa o token assinado com outra chave', async () => {
    const claims = { usuarioId: 'u', empresaId: 'e', sessaoId: 's', permsVersion: 1 };
    const token = await createTokenIssuer(randomBytes(32)).issueAccess(claims);
    expect(await createTokenIssuer(randomBytes(32)).readAccess(token)).toBeNull();
  });
});

describe('dados cifrados', () => {
  it('só abre com a mesma chave e no mesmo registro', () => {
    const secrets = createSecrets(randomBytes(32));
    const encrypted = secrets.encrypt('segredo', 'registro-1');
    expect(encrypted).not.toContain('segredo');
    expect(secrets.decrypt(encrypted, 'registro-1')).toBe('segredo');
    expect(() => secrets.decrypt(encrypted, 'registro-2')).toThrow();
    expect(() => createSecrets(randomBytes(32)).decrypt(encrypted, 'registro-1')).toThrow('outra chave');
  });

  it('a assinatura do convite não serve para outro convite', () => {
    const secrets = createSecrets(randomBytes(32));
    expect(secrets.verify('convite-1', secrets.sign('convite-1'))).toBe(true);
    expect(secrets.verify('convite-2', secrets.sign('convite-1'))).toBe(false);
  });
});
