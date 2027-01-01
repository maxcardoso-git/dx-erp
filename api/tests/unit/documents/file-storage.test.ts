import { describe, expect, it, vi } from 'vitest';
import type { FileStore } from '../../../src/modules/documents/application/ports/documents.js';
import { FileStorage } from '../../../src/modules/documents/application/file-storage.js';
import { cleanName, MAX_UPLOADS } from '../../../src/modules/documents/domain/file.js';
import type { Principal } from '../../../src/shared/domain/access.js';

const PRINCIPAL: Principal = {
  usuarioId: 'pessoa',
  empresaId: 'empresa',
  sessaoId: 'sessao',
  grants: [{ permissao: 'documents:arquivo:create', escopoTipo: 'EMPRESA', escopoIds: [] }],
};
const NOTE = { nome: 'nota.xml', conteudo: Buffer.from('<nota/>') };

describe('envios simultâneos', () => {
  it('o 11º é barrado sem chegar à memória, e a vaga volta quando um termina', async () => {
    const store = { save: async () => undefined } as unknown as FileStore;
    const signer = { sign: () => '', verify: () => false };
    const files = new FileStorage(store, signer, () => new Date());

    let release = (): void => undefined;
    const arriving = new Promise<void>((done) => {
      release = done;
    });
    const slow = Array.from({ length: MAX_UPLOADS }, () =>
      files.upload(PRINCIPAL, () => arriving.then(() => NOTE), {}),
    );
    const receive = vi.fn(async () => NOTE);
    await expect(files.upload(PRINCIPAL, receive, {})).rejects.toMatchObject({ code: 'ENVIOS_SIMULTANEOS' });
    expect(receive).not.toHaveBeenCalled();

    release();
    await Promise.all(slow);
    await expect(files.upload(PRINCIPAL, receive, {})).resolves.toMatchObject({ antivirus: 'PENDENTE' });
  });
});

describe('nome do arquivo', () => {
  it.each([
    ['../../etc/nota.xml', 'nota.xml'],
    ['C:\\notas\\nota.xml', 'nota.xml'],
    ['nota\r\nSet-Cookie.xml', 'notaSet-Cookie.xml'],
    ['/', 'arquivo'],
  ])('%j vira %s', (name, expected) => {
    expect(cleanName(name)).toBe(expected);
  });
});
