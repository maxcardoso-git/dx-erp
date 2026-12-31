import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import { isValidCnpj, normalizeCnpj } from '../domain/cnpj.js';
import { assertComplete, type Partner, type PartnerData, type PartnerRole } from '../domain/partner.js';
import type { CnpjLookup, CnpjRecord, Page, PartnerStore } from './ports/parties.js';

/** Clientes e fornecedores têm rotas e permissões próprias, sobre o mesmo cadastro. */
export type PartnerGroup = 'cliente' | 'fornecedor';

const GROUPS = {
  cliente: {
    roles: ['CLIENTE'],
    read: 'parties:cliente:read',
    create: 'parties:cliente:create',
    update: 'parties:cliente:update',
  },
  fornecedor: {
    roles: ['FORNECEDOR', 'PJ'],
    read: 'parties:fornecedor:read',
    create: 'parties:fornecedor:create',
    update: 'parties:fornecedor:update',
  },
} as const;

export interface NewPartner extends PartnerData {
  cnpj: string;
  papel: PartnerRole;
}

export interface PartnerChange {
  /** Só os campos que mudam. */
  data: Partial<PartnerData & Pick<Partner, 'status'>>;
  /** A versão que a pessoa estava vendo. */
  version: number;
}

function parseCnpj(text: string): string {
  const cnpj = normalizeCnpj(text);
  if (!isValidCnpj(cnpj)) {
    throw new AppError('invalid', 'DOCUMENTO_INVALIDO', 'CNPJ inválido. Confira os caracteres digitados');
  }
  return cnpj;
}

function belongsTo(partner: Partner, group: PartnerGroup): boolean {
  const roles: readonly PartnerRole[] = GROUPS[group].roles;
  return partner.papeis.some((role) => roles.includes(role));
}

export class PartnerRegistry {
  readonly #store: PartnerStore;
  readonly #cnpjLookup: CnpjLookup;

  constructor(store: PartnerStore, cnpjLookup: CnpjLookup) {
    this.#store = store;
    this.#cnpjLookup = cnpjLookup;
  }

  async list(principal: Principal, group: PartnerGroup, page: Page): Promise<Partner[]> {
    const { roles, read } = GROUPS[group];
    authorizeCompanyWide(principal, read);
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.list(roles, page));
  }

  async get(principal: Principal, group: PartnerGroup, id: string): Promise<Partner> {
    authorizeCompanyWide(principal, GROUPS[group].read);
    const partner = await this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.find(id));
    if (!partner || !belongsTo(partner, group)) throw notFound();
    return partner;
  }

  async create(
    principal: Principal,
    group: PartnerGroup,
    { cnpj, papel, ...data }: NewPartner,
    origin: RequestOrigin,
  ): Promise<Partner> {
    authorizeCompanyWide(principal, GROUPS[group].create);
    const partner: Partner = {
      ...data,
      id: newId(),
      papeis: [papel],
      documento: parseCnpj(cnpj),
      status: 'ATIVO',
      version: 1,
    };
    assertComplete(partner);

    const context = { ...origin, empresaId: principal.empresaId, userId: principal.usuarioId };
    await this.#store.run(context, async (repo) => {
      await repo.create(partner);
      await repo.audit({
        action: 'PARCEIRO_CRIADO',
        entity: 'parceiro',
        entityId: partner.id,
        after: { ...partner },
      });
    });
    return partner;
  }

  async update(
    principal: Principal,
    group: PartnerGroup,
    id: string,
    { data, version }: PartnerChange,
    origin: RequestOrigin,
  ): Promise<Partner> {
    authorizeCompanyWide(principal, GROUPS[group].update);
    const context = { ...origin, empresaId: principal.empresaId, userId: principal.usuarioId };
    return this.#store.run(context, async (repo) => {
      const before = await repo.find(id, { lock: true });
      if (!before || !belongsTo(before, group)) throw notFound();
      if (before.version !== version) {
        throw new AppError(
          'conflict',
          'CONFLITO_VERSAO',
          'Outra pessoa mudou este cadastro. Abra de novo e refaça a mudança',
        );
      }
      const after: Partner = { ...before, ...data, version: version + 1 };
      assertComplete(after);
      await repo.update(after);
      await repo.audit({
        action: 'PARCEIRO_ALTERADO',
        entity: 'parceiro',
        entityId: id,
        before: { ...before },
        after: { ...after },
      });
      return after;
    });
  }

  /** Só ajuda a preencher: o cadastro não depende dela. */
  async lookupCnpj(principal: Principal, text: string): Promise<CnpjRecord & { cnpj: string }> {
    authorizeCompanyWide(principal, 'parties:parceiro:create');
    const cnpj = parseCnpj(text);
    let record: CnpjRecord | null;
    try {
      record = await this.#cnpjLookup.find(cnpj);
    } catch {
      throw new AppError(
        'unavailable',
        'CONSULTA_CNPJ_INDISPONIVEL',
        'A consulta de CNPJ não respondeu. Preencha os dados à mão',
      );
    }
    if (!record) throw notFound();
    return { ...record, cnpj };
  }
}
