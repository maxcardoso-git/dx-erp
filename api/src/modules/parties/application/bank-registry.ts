import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import {
  checkBankDetails,
  maskBankDetails,
  type BankDetails,
  type BankRecord,
  type Payee,
} from '../domain/bank-details.js';
import type { BankRepository, BankStore, SecondFactor } from './ports/bank.js';

export interface BankChange {
  dados: BankDetails;
  /** A versão do cadastro que a pessoa estava vendo. */
  version: number;
  codigo?: string | undefined;
}

/** Dados bancários de fornecedores e PJs: quem altera não confirma, e sem confirmação não se paga (R12). */
export class BankRegistry {
  readonly #store: BankStore;
  readonly #secondFactor: SecondFactor;
  readonly #now: () => Date;

  constructor(store: BankStore, secondFactor: SecondFactor, now: () => Date) {
    this.#store = store;
    this.#secondFactor = secondFactor;
    this.#now = now;
  }

  async get(principal: Principal, id: string): Promise<Payee> {
    authorizeCompanyWide(principal, 'parties:banco:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => supplierOf(repo, id));
  }

  async change(
    principal: Principal,
    id: string,
    { dados, version, codigo }: BankChange,
    origin: RequestOrigin,
  ): Promise<Payee> {
    authorizeCompanyWide(principal, 'parties:banco:update');
    const context = { ...origin, empresaId: principal.empresaId, userId: principal.usuarioId };
    // Antes do código, que só vale uma vez: um dado errado não gasta o da pessoa.
    await this.#store.run(context, async (repo) => {
      const payee = await supplierOf(repo, id);
      assertVersion(payee, version);
      checkBankDetails(dados, payee);
    });
    await this.#secondFactor.confirm(principal, codigo, origin);

    return this.#store.run(context, async (repo) => {
      const before = await supplierOf(repo, id, { lock: true });
      assertVersion(before, version);
      const banco: BankRecord = {
        dados: checkBankDetails(dados, before),
        alteradoEm: this.#now(),
        alteradoPor: principal.usuarioId,
        confirmadoEm: null,
        confirmadoPor: null,
      };
      await repo.save(id, version + 1, banco);
      await repo.warnAdministrators();
      await repo.audit({
        action: 'DADOS_BANCARIOS_ALTERADOS',
        entity: 'parceiro',
        entityId: id,
        ...(before.banco && { before: maskBankDetails(before.banco.dados) }),
        after: maskBankDetails(banco.dados),
      });
      return { ...before, banco, version: version + 1 };
    });
  }

  /** `version` prova que a pessoa conferiu estes dados, e não os de antes de outra mudança. */
  async confirm(principal: Principal, id: string, version: number, origin: RequestOrigin): Promise<Payee> {
    authorizeCompanyWide(principal, 'parties:banco:approve');
    const context = { ...origin, empresaId: principal.empresaId, userId: principal.usuarioId };
    return this.#store.run(context, async (repo) => {
      const before = await supplierOf(repo, id, { lock: true });
      assertVersion(before, version);
      if (!before.banco || before.banco.confirmadoPor) {
        throw new AppError('conflict', 'NADA_A_CONFIRMAR', 'Não há mudança de dados bancários esperando confirmação');
      }
      if (before.banco.alteradoPor === principal.usuarioId) {
        throw new AppError(
          'forbidden',
          'SEGREGACAO_VIOLADA',
          'Quem alterou os dados bancários não pode confirmá-los. Peça a outra pessoa',
        );
      }
      const banco = { ...before.banco, confirmadoEm: this.#now(), confirmadoPor: principal.usuarioId };
      await repo.save(id, version + 1, banco);
      await repo.audit({
        action: 'DADOS_BANCARIOS_CONFIRMADOS',
        entity: 'parceiro',
        entityId: id,
        after: maskBankDetails(banco.dados),
      });
      return { ...before, banco, version: version + 1 };
    });
  }
}

async function supplierOf(repo: BankRepository, id: string, options?: { lock: boolean }): Promise<Payee> {
  const payee = await repo.find(id, options);
  if (!payee?.papeis.some((papel) => papel !== 'CLIENTE')) throw notFound();
  return payee;
}

function assertVersion(payee: Payee, version: number): void {
  if (payee.version === version) return;
  throw new AppError(
    'conflict',
    'CONFLITO_VERSAO',
    'Outra pessoa mudou este cadastro. Abra de novo e refaça a mudança',
  );
}
