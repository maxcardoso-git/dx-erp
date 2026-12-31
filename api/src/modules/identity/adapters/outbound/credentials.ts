import { createPrivateKey, createPublicKey, hkdfSync } from 'node:crypto';
import argon2 from 'argon2';
import { jwtVerify, SignJWT } from 'jose';
import { generateSecret, generateURI, verifySync } from 'otplib';
import { AppError } from '../../../../shared/domain/errors.js';
import type { PasswordHasher, TokenIssuer, Totp } from '../../application/ports/identity.js';

const ARGON2 = { type: argon2.argon2id as 2, memoryCost: 64 * 1024, timeCost: 3, parallelism: 1 };
const MAX_WAITING = 40;

/** Cada cálculo usa 64 MB. Só `maxParallel` rodam juntos, em threads fora da principal. */
export function createPasswordHasher(maxParallel = 4, algorithm = argon2): PasswordHasher {
  let running = 0;
  const waiting: Array<() => void> = [];

  const limited = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running < maxParallel) running += 1;
    else {
      if (waiting.length >= MAX_WAITING) {
        throw new AppError('unavailable', 'SISTEMA_OCUPADO', 'O sistema está ocupado. Tente de novo em instantes');
      }
      // Quem termina passa a vez, sem mudar a contagem.
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };

  const hash = (plain: string): Promise<string> => limited(() => algorithm.hash(plain, ARGON2));
  const decoy = hash(crypto.randomUUID());

  return {
    hash,
    async verify(saved, plain) {
      // Conta inexistente gasta o mesmo tempo: a demora não diz se o e-mail existe.
      const target = saved ?? (await decoy);
      const matches = await limited(() => algorithm.verify(target, plain));
      return saved !== null && matches;
    },
  };
}

const ISSUER = 'supply';
/** Cabeçalho fixo de uma chave Ed25519 em PKCS#8, seguido dos 32 bytes da chave. */
const ED25519_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

export function createTokenIssuer(masterKey: Buffer): TokenIssuer {
  const seed = Buffer.from(hkdfSync('sha256', masterKey, '', 'supply:jwt', 32));
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKey = createPublicKey(privateKey);

  const issue = (audience: string, subject: string, claims: Record<string, unknown>): Promise<string> =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer(ISSUER)
      .setAudience(audience)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(privateKey);

  // Só nós assinamos: com a assinatura certa, o conteúdo é o que foi emitido.
  const read = async (audience: string, jwt: string) => {
    try {
      const options = { issuer: ISSUER, audience, algorithms: ['EdDSA'] };
      const { payload } = await jwtVerify(jwt, publicKey, options);
      return { usuarioId: String(payload.sub), empresaId: String(payload['empresa_id']), payload };
    } catch {
      return null;
    }
  };

  return {
    issueAccess: ({ usuarioId, empresaId, sessaoId, permsVersion }) =>
      issue('acesso', usuarioId, { empresa_id: empresaId, sid: sessaoId, perms_version: permsVersion }),
    async readAccess(jwt) {
      const found = await read('acesso', jwt);
      if (!found) return null;
      const { payload, ...claims } = found;
      const permsVersion = payload['perms_version'] as number;
      return { ...claims, sessaoId: String(payload['sid']), permsVersion };
    },
    issueSetup: ({ usuarioId, empresaId }) =>
      issue('segundo-fator', usuarioId, { empresa_id: empresaId }),
    async readSetup(jwt) {
      const found = await read('segundo-fator', jwt);
      return found && { usuarioId: found.usuarioId, empresaId: found.empresaId };
    },
  };
}

export const totp: Totp = {
  createSecret: () => generateSecret(),
  uri: (secret, email) => generateURI({ issuer: 'Supply', label: email, secret }),
  verify(secret, code, lastStep, now) {
    if (!/^\d{6}$/.test(code)) return null;
    const result = verifySync({
      secret,
      token: code,
      epoch: Math.floor(now.getTime() / 1000),
      // Aceita um intervalo de diferença no relógio do celular.
      epochTolerance: 30,
      ...(lastStep !== null && { afterTimeStep: lastStep }),
    });
    return result.valid && 'timeStep' in result ? result.timeStep : null;
  },
};
