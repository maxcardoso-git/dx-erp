import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import type { AccountStore, CompanyAccount, NewAccount } from './ports/treasury.js';

/** Contas bancárias da empresa. Os dados não mudam: conta errada é inativada e cadastrada de novo. */
export class AccountRegistry {
  readonly #store: AccountStore;

  constructor(store: AccountStore) {
    this.#store = store;
  }

  async list(principal: Principal): Promise<CompanyAccount[]> {
    authorizeCompanyWide(principal, 'treasury:conta:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.list());
  }

  async create(principal: Principal, input: NewAccount, origin: RequestOrigin): Promise<CompanyAccount> {
    authorizeCompanyWide(principal, 'treasury:conta:admin');
    const { nome, banco, agencia, numero } = input;
    const account: CompanyAccount = {
      id: newId(),
      nome,
      banco,
      agencia,
      numeroFinal: numero.slice(-2),
      ativa: true,
      version: 1,
    };
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      await repo.create(account, numero);
      await repo.audit({
        action: 'CONTA_EMPRESA_CRIADA',
        entity: 'conta_bancaria',
        entityId: account.id,
        after: { nome, banco, agencia, final: account.numeroFinal },
      });
      return account;
    });
  }

  async setActive(
    principal: Principal,
    id: string,
    { ativa, version }: { ativa: boolean; version: number },
    origin: RequestOrigin,
  ): Promise<CompanyAccount> {
    authorizeCompanyWide(principal, 'treasury:conta:admin');
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      const account = await repo.find(id, { lock: true });
      if (!account) throw notFound();
      if (account.version !== version) {
        throw new AppError('conflict', 'CONFLITO_VERSAO', 'Outra pessoa mudou este cadastro. Abra-o de novo');
      }
      await repo.setActive(id, ativa);
      await repo.audit({
        action: 'CONTA_EMPRESA_ALTERADA',
        entity: 'conta_bancaria',
        entityId: id,
        before: { ativa: account.ativa },
        after: { ativa },
      });
      return { ...account, ativa, version: version + 1 };
    });
  }
}
