import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { AppError } from '../domain/errors.js';

/** Texto, repetição em lista ou elemento com filhos. Atributos começam com `@`. Nada vira número. */
export type XmlNode = string | XmlNode[] | { [name: string]: XmlNode };

// Rodando do código, sem compilar, a extensão é .ts.
const WORKER = new URL(`./xml-worker${path.extname(import.meta.url)}`, import.meta.url);

function unreadable(): AppError {
  return new AppError('invalid', 'XML_ILEGIVEL', 'Não foi possível ler o arquivo XML');
}

/** O texto, na codificação declarada. Só as que mantêm o ASCII: outra esconderia um DOCTYPE. */
function decode(content: Uint8Array): string {
  const start = new TextDecoder('latin1').decode(content.subarray(0, 200));
  const declared = /^(?:ï»¿)?\s*<\?xml[^>]*\sencoding=["']([\w-]+)["']/.exec(start)?.[1] ?? 'utf-8';
  if (!/^(utf-8|us-ascii|iso-8859-1|windows-1252)$/i.test(declared)) throw unreadable();
  try {
    return new TextDecoder(declared, { fatal: true }).decode(content);
  } catch {
    throw unreadable();
  }
}

/** Lê em outra thread, com limite de tempo e de memória: um XML feito para travar não para o Backend. */
export async function readXml(content: Uint8Array, timeoutMs = 30_000): Promise<XmlNode> {
  const text = decode(content);
  if (/<!(DOCTYPE|ENTITY)/i.test(text)) throw unreadable();
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, {
      workerData: text,
      resourceLimits: { maxOldGenerationSizeMb: 256 },
      env: {},
    });
    const finish = (settle: () => void): void => {
      clearTimeout(timer);
      void worker.terminate();
      settle();
    };
    const timer = setTimeout(() => finish(() => reject(unreadable())), timeoutMs);
    worker.once('message', (tree: XmlNode | null) =>
      finish(() => (tree === null ? reject(unreadable()) : resolve(tree))),
    );
    worker.once('error', () => finish(() => reject(unreadable())));
  });
}
