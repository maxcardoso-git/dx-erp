import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createClamAvScanner } from '../../src/modules/documents/adapters/outbound/clamav.js';
import { readXml } from '../../src/shared/infrastructure/xml-reader.js';
import { ApiClient, type Company, type Person } from './api-client.js';

const MB = 1024 * 1024;
const XML = '<?xml version="1.0" encoding="UTF-8"?><nota><numero>007</numero><valor>10.50</valor></nota>';
/** O vírus de teste EICAR, inofensivo. Em partes, para um antivírus não barrar este arquivo. */
const EICAR = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE', '!$H+H*'].join('');
const INFECTED_XML = `<nota>${EICAR}</nota>`;
const pdf = (size: number): Buffer => Buffer.concat([Buffer.from('%PDF-1.7\n')], size);

let api: ApiClient;
let company: Company;
let finance: Person;

beforeAll(async () => {
  api = new ApiClient(inject('adminUrl'), inject('appUrl'));
  company = await api.createCompany();
  finance = await api.createPerson(company, 'FINANCEIRO');
});

beforeEach(() => {
  api.scan = async () => 'LIMPO';
  api.failures.length = 0;
});

afterAll(() => api?.close());

const tokenOf = (person: Person): { token: string } => ({ token: person.session.accessToken });

const statusOf = async (id: string): Promise<string> =>
  (await api.call('GET', `/app/v1/arquivos/${id}`, tokenOf(finance))).json().antivirus;

const linkOf = (id: string, person = finance) =>
  api.call('GET', `/app/v1/arquivos/${id}/link`, tokenOf(person));

async function send(content: string | Uint8Array = XML, name = 'nota.xml'): Promise<string> {
  const response = await api.upload(finance, name, content);
  expect(response.statusCode, response.body).toBe(202);
  return response.json().id;
}

/** As tarefas que falharam voltam à fila mais tarde: o teste não espera. */
async function retryNow(): Promise<void> {
  await api.asTenant(company.empresaId, (tx) => tx.$executeRaw`UPDATE job SET run_at = now() WHERE status = 'PENDENTE'`);
  await api.runJobs();
}

describe('envio de arquivos', () => {
  it('fica bloqueado até o antivírus liberar, e depois é baixado igual ao enviado', async () => {
    const id = await send();
    expect(await statusOf(id)).toBe('PENDENTE');
    const early = await linkOf(id);
    expect([early.statusCode, early.json().code]).toEqual([409, 'ARQUIVO_EM_VERIFICACAO']);

    await api.runJobs();
    expect(await statusOf(id)).toBe('LIMPO');
    const { url } = (await linkOf(id)).json();
    const file = await api.app.inject(url);
    expect(file.statusCode).toBe(200);
    expect(file.body).toBe(XML);
    expect(file.headers['content-disposition']).toBe("attachment; filename*=UTF-8''nota.xml");
    expect(file.headers['x-content-type-options']).toBe('nosniff');
  });

  it('o link não serve alterado nem depois de 5 minutos', async () => {
    const id = await send();
    await api.runJobs();
    const { url } = (await linkOf(id)).json() as { url: string };
    const other = await send();
    await api.runJobs();
    expect((await api.app.inject(url.replace(id, other))).statusCode).toBe(404);
    api.ahead = 5 * 60 * 1000 + 1;
    try {
      expect((await api.app.inject(url)).statusCode).toBe(404);
    } finally {
      api.ahead = 0;
    }
  });

  it.each([
    ['extensão falsa', 'nota.pdf', XML, 'EXTENSAO_FALSA'],
    ['programa com nome de nota', 'nota.xml', 'MZ\x90\x00', 'TIPO_NAO_ACEITO'],
    ['DOCTYPE', 'nota.xml', '<?xml version="1.0"?><!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><a>&b;</a>', 'DOCTYPE_PROIBIDO'],
    ['XML em UTF-16, que esconderia o DOCTYPE', 'nota.xml', Buffer.from('\ufeff<a/>', 'utf16le'), 'TIPO_NAO_ACEITO'],
    ['arquivo vazio', 'nota.xml', '', 'ARQUIVO_VAZIO'],
    ['mais de 20 MB', 'nota.pdf', pdf(20 * MB + 1), 'ARQUIVO_GRANDE'],
  ])('R9.4: recusa %s, com o motivo', async (_case, name, content, code) => {
    const response = await api.upload(finance, name, content);
    expect([response.statusCode, response.json().code]).toEqual([422, code]);
    expect(response.json().title).not.toBe('');
  });

  it('aceita exatamente 20 MB', async () => {
    await send(pdf(20 * MB), 'nota.pdf');
    await api.runJobs();
  });

  it('pessoa de outra empresa recebe 404', async () => {
    const id = await send();
    await api.runJobs();
    const stranger = (await api.createCompany()).admin;
    for (const path of ['', '/link', '/verificar']) {
      const method = path === '/verificar' ? 'POST' : 'GET';
      const response = await api.call(method, `/app/v1/arquivos/${id}${path}`, tokenOf(stranger));
      expect(response.statusCode).toBe(404);
    }
  });
});

describe('antivírus', () => {
  it('parado: o arquivo continua bloqueado, há alerta e a pessoa pede outra verificação', async () => {
    api.scan = createClamAvScanner('tcp://127.0.0.1:1');
    const id = await send();
    await api.runJobs();
    await retryNow();
    await retryNow();
    const alert = { type: 'documents.verificar_arquivo', reason: 'ANTIVIRUS_INDISPONIVEL' };
    expect(api.failures).toEqual([alert, alert, alert]);
    expect(await statusOf(id)).toBe('PENDENTE');
    expect((await linkOf(id)).statusCode).toBe(409);

    api.scan = async () => 'LIMPO';
    const again = () => api.call('POST', `/app/v1/arquivos/${id}/verificar`, tokenOf(finance));
    const both = await Promise.all([again(), again()]);
    expect(both.map(({ statusCode }) => statusCode).sort()).toEqual([202, 409]);
    await api.runJobs();
    expect(await statusOf(id)).toBe('LIMPO');
  });

  describe('no protocolo do ClamAV', () => {
    let server: Server;
    let url: string;
    /** O que o servidor responde. Nulo: recebe tudo e fica calado. */
    let answer: ((content: Buffer) => string) | null;

    beforeAll(async () => {
      server = createServer((socket) => {
        let received = Buffer.alloc(0);
        socket.on('error', () => undefined);
        socket.on('data', (chunk: Buffer) => {
          received = Buffer.concat([received, chunk]);
          const content = contentOf(received);
          if (content && answer) socket.end(answer(content));
        });
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      url = `tcp://127.0.0.1:${(server.address() as { port: number }).port}`;
    });
    afterAll(() => server.close());

    it('envia o arquivo inteiro em pedaços e entende a resposta', async () => {
      const scan = createClamAvScanner(url);
      const sent = pdf(3 * MB + 7);
      answer = (content) => (content.equals(sent) ? 'stream: OK\0' : 'stream: Win.Test.EICAR_HDB-1 FOUND\0');
      expect(await scan(sent)).toBe('LIMPO');
      expect(await scan(Buffer.from('outro'))).toBe('INFECTADO');
    });

    it('resposta de erro ou silêncio nunca liberam o arquivo', async () => {
      answer = () => 'INSTREAM size limit exceeded. ERROR\0';
      await expect(createClamAvScanner(url)(pdf(10))).rejects.toMatchObject({ code: 'ANTIVIRUS_ERRO' });
      answer = null;
      await expect(createClamAvScanner(url, 50)(pdf(10))).rejects.toMatchObject({ code: 'ANTIVIRUS_DEMOROU' });
    });
  });

  it('R9.4: o arquivo infectado é rejeitado com aviso, e o conteúdo some', async () => {
    api.scan = async (content) => (Buffer.from(content).includes(EICAR) ? 'INFECTADO' : 'LIMPO');
    await expectRejected(await send(INFECTED_XML));
  });

  const real = process.env['TEST_CLAMAV_URL'];
  it.skipIf(!real)('R9.4: o ClamAV de verdade barra o vírus de teste e libera a nota', async () => {
    const scan = createClamAvScanner(real ?? '');
    expect(await scan(Buffer.from(EICAR))).toBe('INFECTADO');
    api.scan = scan;
    const id = await send();
    await api.runJobs();
    expect(await statusOf(id)).toBe('LIMPO');
  });
});

async function expectRejected(id: string): Promise<void> {
  await api.runJobs();
  expect(await statusOf(id)).toBe('INFECTADO');
  const link = await linkOf(id);
  expect([link.statusCode, link.json().code]).toEqual([409, 'ARQUIVO_INFECTADO']);
  const kept = await api.asTenant(company.empresaId, (tx) => tx.arquivoConteudo.count({ where: { arquivoId: id } }));
  expect(kept).toBe(0);
}

/** O conteúdo recebido pelo INSTREAM, ou nulo enquanto falta o pedaço final, de tamanho zero. */
function contentOf(received: Buffer): Buffer | null {
  const chunks: Buffer[] = [];
  let at = 'zINSTREAM\0'.length;
  while (received.length >= at + 4) {
    const size = received.readUInt32BE(at);
    if (size === 0) return Buffer.concat(chunks);
    chunks.push(received.subarray(at + 4, at + 4 + size));
    at += 4 + size;
  }
  return null;
}

describe('leitura de XML', () => {
  it('mantém números como texto, com os zeros e os centavos', async () => {
    expect(await readXml(Buffer.from(XML))).toEqual({ nota: { numero: '007', valor: '10.50' } });
  });

  it('lê a codificação declarada', async () => {
    const latin = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>São</a>', 'latin1');
    expect(await readXml(latin)).toEqual({ a: 'São' });
  });

  it.each([
    ['DOCTYPE', '<!DOCTYPE a><a/>'],
    ['XML quebrado', '<a><b></a>'],
    ['codificação que esconderia um DOCTYPE', '<?xml version="1.0" encoding="UTF-7"?><a/>'],
  ])('recusa %s', async (_case, text) => {
    await expect(readXml(Buffer.from(text))).rejects.toMatchObject({ code: 'XML_ILEGIVEL' });
  });

  it('passado o prazo, para a leitura', async () => {
    const heavy = `<a>${'<b>1</b>'.repeat(400_000)}</a>`;
    await expect(readXml(Buffer.from(heavy), 20)).rejects.toMatchObject({ code: 'XML_ILEGIVEL' });
  });
});
