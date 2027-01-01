import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/** Uso de cada chave derivada. Uma chave por uso: o que serve a um não abre o outro. */
type Purpose = 'dados' | 'convite' | 'arquivo';

export interface Secrets {
  /** `owner` amarra o texto cifrado ao registro: copiado para outro, ele não abre. */
  encrypt: (text: string, owner: string) => string;
  decrypt: (encrypted: string, owner: string) => string;
  sign: (text: string) => string;
  verify: (text: string, signature: string) => boolean;
}

function deriveKey(masterKey: Buffer, purpose: Purpose): Buffer {
  return Buffer.from(hkdfSync('sha256', masterKey, '', `supply:${purpose}`, 32));
}

/** Assina o que vai em um endereço, para que ninguém o invente nem altere. */
export function createSigner(masterKey: Buffer, purpose: Purpose): Pick<Secrets, 'sign' | 'verify'> {
  const key = deriveKey(masterKey, purpose);
  const sign = (text: string): string => createHmac('sha256', key).update(text).digest('base64url');
  return {
    sign,
    verify(text, signature) {
      const expected = Buffer.from(sign(text));
      const received = Buffer.from(signature);
      return expected.length === received.length && timingSafeEqual(expected, received);
    },
  };
}

/** AES-256-GCM (03 segurança, seção 5). O texto cifrado leva a identificação da chave, para a troca. */
export function createSecrets(masterKey: Buffer): Secrets {
  const dataKey = deriveKey(masterKey, 'dados');
  const keyId = createHmac('sha256', dataKey).update('id').digest('hex').slice(0, 8);

  return {
    ...createSigner(masterKey, 'convite'),
    encrypt(text, owner) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', dataKey, iv).setAAD(Buffer.from(owner));
      const content = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      const parts = [iv, cipher.getAuthTag(), content].map((part) => part.toString('base64url'));
      return [keyId, ...parts].join('.');
    },
    decrypt(encrypted, owner) {
      const [id, ...parts] = encrypted.split('.');
      const [iv, tag, content] = parts.map((part) => Buffer.from(part, 'base64url'));
      if (id !== keyId || !iv || !tag || !content) throw new Error('dado cifrado com outra chave');
      const decipher = createDecipheriv('aes-256-gcm', dataKey, iv, { authTagLength: 16 })
        .setAAD(Buffer.from(owner))
        .setAuthTag(tag);
      return Buffer.concat([decipher.update(content), decipher.final()]).toString('utf8');
    },
  };
}
