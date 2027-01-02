import { createHash } from 'node:crypto';
import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorize, type Permission, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import { checkFile, cleanName, MAX_UPLOADS, type StoredFile } from '../domain/file.js';
import type { FileStore, LinkSigner } from './ports/documents.js';

/** 03 segurança, seção 6. */
const LINK_MS = 5 * 60 * 1000;

export class FileStorage {
  readonly #store: FileStore;
  readonly #signer: LinkSigner;
  readonly #now: () => Date;
  #uploads = 0;

  constructor(store: FileStore, signer: LinkSigner, now: () => Date) {
    this.#store = store;
    this.#signer = signer;
    this.#now = now;
  }

  /** `receive` só é chamado se houver vaga: o que passa do limite nem chega à memória. */
  async upload(
    principal: Principal,
    receive: () => Promise<{ nome: string; conteudo: Uint8Array }>,
    origin: RequestOrigin,
  ): Promise<StoredFile> {
    authorize(principal, 'documents:arquivo:create');
    if (this.#uploads >= MAX_UPLOADS) {
      throw new AppError(
        'too_many',
        'ENVIOS_SIMULTANEOS',
        'Há muitos envios ao mesmo tempo. Aguarde um instante e envie de novo.',
      );
    }
    this.#uploads += 1;
    try {
      const { nome, conteudo } = await receive();
      const file: StoredFile = {
        id: newId(),
        nome: cleanName(nome),
        tipo: checkFile(nome, conteudo),
        tamanho: conteudo.length,
        sha256: createHash('sha256').update(conteudo).digest('hex'),
        antivirus: 'PENDENTE',
        enviadoPor: principal.usuarioId,
        enviadoEm: this.#now(),
      };
      await this.#store.save(
        { ...origin, empresaId: principal.empresaId, userId: principal.usuarioId },
        file,
        conteudo,
      );
      return file;
    } finally {
      this.#uploads -= 1;
    }
  }

  async get(principal: Principal, id: string): Promise<StoredFile> {
    return this.#visible(principal, 'documents:arquivo:read', id);
  }

  /** Depois de o antivírus falhar nas três tentativas, a pessoa pede outra verificação. */
  async scanAgain(principal: Principal, id: string, origin: RequestOrigin): Promise<StoredFile> {
    const file = await this.#visible(principal, 'documents:arquivo:create', id);
    const context = { ...origin, empresaId: principal.empresaId, userId: principal.usuarioId };
    if (!(await this.#store.requestScan(context, id))) {
      throw new AppError(
        'conflict',
        'VERIFICACAO_DISPENSADA',
        'O arquivo já foi verificado ou a verificação está em andamento',
      );
    }
    return file;
  }

  async createLink(principal: Principal, id: string): Promise<{ link: string; expiraEm: Date }> {
    const file = await this.#visible(principal, 'documents:arquivo:read', id);
    if (file.antivirus !== 'LIMPO') throw blocked(file);
    const expiraEm = new Date(this.#now().getTime() + LINK_MS);
    const claim = `${principal.empresaId}.${id}.${expiraEm.getTime()}`;
    return { link: `${claim}.${this.#signer.sign(claim)}`, expiraEm };
  }

  /** O link vale sozinho, sem a sessão. Falso, alterado ou vencido, responde como inexistente. */
  async open(link: string): Promise<{ file: StoredFile; content: Uint8Array }> {
    const [empresaId = '', id = '', expira = '', signature = ''] = link.split('.');
    const intact = this.#signer.verify(`${empresaId}.${id}.${expira}`, signature);
    if (!intact || BigInt(expira) < BigInt(this.#now().getTime())) throw notFound();
    const found = await this.#store.readClean(empresaId, id);
    if (!found) throw notFound();
    return found;
  }

  /** Para os módulos que leem o arquivo. Antes de o antivírus liberar, recusa com o motivo. */
  async read(principal: Principal, id: string): Promise<{ file: StoredFile; content: Uint8Array }> {
    const file = await this.#visible(principal, 'documents:arquivo:read', id);
    const found = await this.#store.readClean(principal.empresaId, id);
    if (!found) throw blocked(file);
    return found;
  }

  async #visible(principal: Principal, permission: Permission, id: string): Promise<StoredFile> {
    const grants = authorize(principal, permission);
    const file = await this.#store.find(principal.empresaId, id);
    const all = grants.some(({ escopoTipo }) => escopoTipo === 'EMPRESA');
    if (!file || (!all && file.enviadoPor !== principal.usuarioId)) throw notFound();
    return file;
  }
}

function blocked({ antivirus }: StoredFile): AppError {
  return antivirus === 'INFECTADO'
    ? new AppError('conflict', 'ARQUIVO_INFECTADO', 'O antivírus encontrou um vírus, e o arquivo foi descartado')
    : new AppError('conflict', 'ARQUIVO_EM_VERIFICACAO', 'O arquivo ainda está em verificação');
}
