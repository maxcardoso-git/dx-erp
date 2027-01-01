import { connect } from 'node:net';
import type { VirusScanner } from '../../application/ports/documents.js';

const CHUNK_BYTES = 64 * 1024;
const MAX_ANSWER_BYTES = 4 * 1024;

function failure(code: string): Error {
  return Object.assign(new Error('o antivírus não respondeu'), { code });
}

function lengthOf(size: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(size);
  return bytes;
}

/** O comando INSTREAM do clamd: pedaços com o tamanho na frente, e um de tamanho zero no fim. */
function* frames(content: Uint8Array): Generator<Uint8Array> {
  yield Buffer.from('zINSTREAM\0');
  for (let start = 0; start < content.length; start += CHUNK_BYTES) {
    const chunk = content.subarray(start, start + CHUNK_BYTES);
    yield lengthOf(chunk.length);
    yield chunk;
  }
  yield lengthOf(0);
}

function interpret(answer: string): 'LIMPO' | 'INFECTADO' {
  if (answer === 'stream: OK') return 'LIMPO';
  if (answer.endsWith(' FOUND')) return 'INFECTADO';
  throw failure('ANTIVIRUS_ERRO');
}

/** Fala com o clamd em `tcp://servidor:porta`. Tudo junto não passa de `timeoutMs`. */
export function createClamAvScanner(url: string, timeoutMs = 30_000): VirusScanner {
  const { hostname, port } = new URL(url);
  return (content) =>
    new Promise((resolve, reject) => {
      const socket = connect({ host: hostname, port: Number(port) });
      let answer = '';
      const stop = (code: string): void => {
        clearTimeout(timer);
        socket.destroy();
        reject(failure(code));
      };
      const timer = setTimeout(() => stop('ANTIVIRUS_DEMOROU'), timeoutMs);
      socket.setEncoding('utf8');
      socket.on('error', () => stop('ANTIVIRUS_INDISPONIVEL'));
      socket.on('data', (text: string) => {
        answer += text;
        if (answer.length > MAX_ANSWER_BYTES) stop('ANTIVIRUS_ERRO');
      });
      socket.on('close', () => {
        clearTimeout(timer);
        try {
          resolve(interpret(answer.replace(/\0$/, '').trim()));
        } catch (error) {
          reject(error as Error);
        }
      });
      for (const frame of frames(content)) socket.write(frame);
    });
}
