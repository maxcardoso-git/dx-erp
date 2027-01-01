import type { TenantContext } from '../../../../shared/application/request-context.js';
import type { StoredFile } from '../../domain/file.js';

export interface FileStore {
  /** Grava o arquivo e pede a verificação na mesma transação. */
  save(context: TenantContext, file: StoredFile, content: Uint8Array): Promise<void>;
  find(empresaId: string, id: string): Promise<StoredFile | null>;
  /** Nulo enquanto o antivírus não liberar. */
  readClean(empresaId: string, id: string): Promise<{ file: StoredFile; content: Uint8Array } | null>;
  /** Falso quando já há uma verificação na fila ou o arquivo já tem resultado. */
  requestScan(context: TenantContext, id: string): Promise<boolean>;
}

export interface LinkSigner {
  sign: (text: string) => string;
  verify: (text: string, signature: string) => boolean;
}

/** Diz se o conteúdo tem vírus. Sem resposta a tempo, falha: nunca supõe que está limpo. */
export type VirusScanner = (content: Uint8Array) => Promise<'LIMPO' | 'INFECTADO'>;
