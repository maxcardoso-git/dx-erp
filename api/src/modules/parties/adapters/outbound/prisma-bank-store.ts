import type { PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import { notFound } from '../../../../shared/domain/errors.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import type { Mailer } from '../../../../shared/infrastructure/mailer.js';
import { enqueue, type JobHandler } from '../../../../shared/infrastructure/queue.js';
import type { Secrets } from '../../../../shared/infrastructure/secrets.js';
import type { AdministratorDirectory, BankRepository, BankStore, PayeeGuard } from '../../application/ports/bank.js';
import { whyCannotPay, type BankDetails, type BankRecord, type Payee } from '../../domain/bank-details.js';

export const BANK_NOTICE_JOB = 'parties.avisar_dados_bancarios';

type Box = Pick<Secrets, 'encrypt' | 'decrypt'>;
type Directory = AdministratorDirectory<Transaction>;

async function findPayee(tx: Transaction, secrets: Box, id: string): Promise<Payee | null> {
  const row = await tx.parceiro.findUnique({ where: { id } });
  if (!row) return null;
  const { bancoDadosEnc, bancoAlteradoEm, bancoAlteradoPor } = row;
  const banco: BankRecord | null =
    bancoDadosEnc && bancoAlteradoEm && bancoAlteradoPor
      ? {
          dados: JSON.parse(secrets.decrypt(bancoDadosEnc, id)) as BankDetails,
          alteradoEm: bancoAlteradoEm,
          alteradoPor: bancoAlteradoPor,
          confirmadoEm: row.bancoConfirmadoEm,
          confirmadoPor: row.bancoConfirmadoPor,
        }
      : null;
  const { papeis, documento, razaoSocial, status, version } = row;
  return { id, papeis, documento, razaoSocial, status, version, banco };
}

function createRepository(
  tx: Transaction,
  context: TenantContext,
  secrets: Box,
  directory: Directory,
): BankRepository {
  const { empresaId } = context;
  return {
    async find(id, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM parceiro WHERE id = ${id}::uuid FOR UPDATE`;
      return findPayee(tx, secrets, id);
    },
    async save(id, version, { dados, alteradoEm, alteradoPor, confirmadoEm, confirmadoPor }) {
      await tx.parceiro.update({
        where: { id },
        data: {
          version,
          bancoDadosEnc: secrets.encrypt(JSON.stringify(dados), id),
          bancoAlteradoEm: alteradoEm,
          bancoAlteradoPor: alteradoPor,
          bancoConfirmadoEm: confirmadoEm,
          bancoConfirmadoPor: confirmadoPor,
        },
      });
    },
    async warnAdministrators() {
      for (const usuarioId of await directory.administrators(tx)) {
        await enqueue(tx, { empresaId, type: BANK_NOTICE_JOB, payload: { usuarioId } });
      }
    },
    audit: (entry) => recordAudit(tx, context, entry),
  };
}

export function createBankStore(prisma: PrismaClient, secrets: Box, directory: Directory): BankStore {
  return {
    run: (context, work) =>
      withTenant(prisma, context, (tx) => work(createRepository(tx, context, secrets, directory))),
  };
}

export function createPayeeGuard(secrets: Box): PayeeGuard<Transaction> {
  return {
    async assertPayable(tx, parceiroId) {
      // A troca da conta espera esta transação: o que foi conferido aqui é o que será pago.
      await tx.$queryRaw`SELECT 1 FROM parceiro WHERE id = ${parceiroId}::uuid FOR SHARE`;
      const payee = await findPayee(tx, secrets, parceiroId);
      if (!payee) throw notFound();
      const refusal = whyCannotPay(payee);
      if (refusal || !payee.banco) throw refusal ?? notFound();
      return { ...payee, banco: payee.banco };
    },
  };
}

/** A mensagem não leva a conta nem o nome do favorecido: os dados ficam no sistema. */
export function createBankNoticeJob(deps: {
  prisma: PrismaClient;
  mailer: Mailer;
  directory: Directory;
  appUrl: string;
}): JobHandler {
  return async ({ empresaId, payload }) => {
    const { usuarioId } = payload as { usuarioId: string };
    const email = await withTenant(deps.prisma, { empresaId }, (tx) => deps.directory.emailOf(tx, usuarioId));
    if (!email) return;

    await deps.mailer.send({
      to: email,
      subject: 'Dados bancários alterados no Supply',
      text: [
        'Os dados bancários de um fornecedor ou prestador mudaram. Os pagamentos a ele estão bloqueados até outra pessoa confirmar os dados novos.',
        'Antes de confirmar, fale com o favorecido por um contato que você já conhece.',
        `Para conferir, abra: ${deps.appUrl}`,
      ].join('\n\n'),
    });
  };
}
