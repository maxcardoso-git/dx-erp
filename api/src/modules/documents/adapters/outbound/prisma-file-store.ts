import type { Arquivo, PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import { enqueue, type JobHandler } from '../../../../shared/infrastructure/queue.js';
import type { FileStore, VirusScanner } from '../../application/ports/documents.js';
import type { StoredFile } from '../../domain/file.js';

export const SCAN_JOB = 'documents.verificar_arquivo';

function toFile({ empresaId: _tenant, ...file }: Arquivo): StoredFile {
  return file;
}

const askScan = (tx: Transaction, empresaId: string, arquivoId: string): Promise<string> =>
  enqueue(tx, { empresaId, type: SCAN_JOB, payload: { arquivoId } });

export function createFileStore(prisma: PrismaClient): FileStore {
  return {
    async save(context, file, content) {
      const { empresaId } = context;
      await withTenant(prisma, context, async (tx) => {
        await tx.arquivo.create({ data: { ...file, empresaId } });
        // O create do Prisma pede de volta o que gravou: com 20 MB, passa do limite de 5 s do banco.
        await tx.$executeRaw`
          INSERT INTO arquivo_conteudo (arquivo_id, empresa_id, conteudo)
          VALUES (${file.id}::uuid, ${empresaId}::uuid, ${new Uint8Array(content)})`;
        await recordAudit(tx, context, {
          action: 'documents.arquivo.enviado',
          entity: 'arquivo',
          entityId: file.id,
          after: { tipo: file.tipo, tamanho: file.tamanho, sha256: file.sha256 },
        });
        await askScan(tx, empresaId, file.id);
      });
    },

    find: (empresaId, id) =>
      withTenant(prisma, { empresaId }, async (tx) => {
        const row = await tx.arquivo.findUnique({ where: { id } });
        return row && toFile(row);
      }),

    readClean: (empresaId, id) => withTenant(prisma, { empresaId }, (tx) => readCleanFile(tx, id)),

    requestScan: (context, id) =>
      withTenant(prisma, context, async (tx) => {
        // A trava na linha faz dois pedidos simultâneos gerarem uma só verificação.
        const [row] = await tx.$queryRaw<{ antivirus: string }[]>`
          SELECT antivirus FROM arquivo WHERE id = ${id}::uuid FOR UPDATE`;
        const waiting = await tx.job.count({
          where: {
            type: SCAN_JOB,
            status: { in: ['PENDENTE', 'EXECUTANDO'] },
            payload: { path: ['arquivoId'], equals: id },
          },
        });
        if (row?.antivirus !== 'PENDENTE' || waiting > 0) return false;
        await askScan(tx, context.empresaId, id);
        return true;
      }),
  };
}

/** Único caminho para ler um arquivo: só devolve o que o antivírus liberou. */
export async function readCleanFile(
  tx: Transaction,
  id: string,
): Promise<{ file: StoredFile; content: Uint8Array } | null> {
  const row = await tx.arquivo.findUnique({ where: { id, antivirus: 'LIMPO' } });
  const stored = row && (await tx.arquivoConteudo.findUnique({ where: { arquivoId: id } }));
  return stored ? { file: toFile(row), content: stored.conteudo } : null;
}

/** A falha volta à fila e alerta. O arquivo continua bloqueado enquanto não houver resposta. */
export function createScanJob(prisma: PrismaClient, scan: VirusScanner): JobHandler {
  return async ({ empresaId, payload }) => {
    const { arquivoId } = payload as { arquivoId: string };
    const pending = await withTenant(prisma, { empresaId }, (tx) =>
      tx.arquivoConteudo.findFirst({ where: { arquivoId, arquivo: { antivirus: 'PENDENTE' } } }),
    );
    if (!pending) return;
    // Fora da transação: a resposta pode demorar 30 s.
    const result = await scan(pending.conteudo);
    await withTenant(prisma, { empresaId }, (tx) => recordScan(tx, { empresaId }, arquivoId, result));
  };
}

async function recordScan(
  tx: Transaction,
  context: TenantContext,
  id: string,
  result: 'LIMPO' | 'INFECTADO',
): Promise<void> {
  const { count } = await tx.arquivo.updateMany({
    where: { id, antivirus: 'PENDENTE' },
    data: { antivirus: result },
  });
  if (count === 0) return;
  if (result === 'INFECTADO') await tx.arquivoConteudo.delete({ where: { arquivoId: id } });
  await recordAudit(tx, context, {
    action: 'documents.arquivo.verificado',
    entity: 'arquivo',
    entityId: id,
    after: { antivirus: result },
  });
}
