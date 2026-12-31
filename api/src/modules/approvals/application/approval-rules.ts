import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import { assertValidRule, type ApprovalRule } from '../domain/approval.js';
import type { ApprovalStore } from './ports/approvals.js';

export type ApprovalRuleInput = Omit<ApprovalRule, 'id'>;

/** Alçadas: quem aprova cada documento, conforme o valor. */
export class ApprovalRules {
  readonly #store: ApprovalStore;

  constructor(store: ApprovalStore) {
    this.#store = store;
  }

  async list(principal: Principal): Promise<ApprovalRule[]> {
    authorizeCompanyWide(principal, 'approvals:alcada:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.listRules());
  }

  async get(principal: Principal, id: string): Promise<ApprovalRule> {
    authorizeCompanyWide(principal, 'approvals:alcada:read');
    const rule = await this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.findRule(id));
    if (!rule) throw notFound();
    return rule;
  }

  async create(principal: Principal, input: ApprovalRuleInput, origin: RequestOrigin): Promise<ApprovalRule> {
    authorizeCompanyWide(principal, 'approvals:alcada:admin');
    const rule: ApprovalRule = { ...input, id: newId() };
    const context = { ...origin, empresaId: principal.empresaId, userId: principal.usuarioId };
    await this.#store.run(context, async (repo) => {
      await repo.lockRules();
      assertValidRule(rule, await repo.listRules());
      await repo.createRule(rule);
      await repo.audit({ action: 'ALCADA_CRIADA', entity: 'regra_alcada', entityId: rule.id, after: { ...rule } });
    });
    return rule;
  }

  async replace(
    principal: Principal,
    id: string,
    input: ApprovalRuleInput,
    origin: RequestOrigin,
  ): Promise<ApprovalRule> {
    authorizeCompanyWide(principal, 'approvals:alcada:admin');
    const after: ApprovalRule = { ...input, id };
    const context = { ...origin, empresaId: principal.empresaId, userId: principal.usuarioId };
    await this.#store.run(context, async (repo) => {
      await repo.lockRules();
      const before = await repo.findRule(id);
      if (!before) throw notFound();
      assertValidRule(after, await repo.listRules());
      await repo.updateRule(after);
      await repo.audit({
        action: 'ALCADA_ALTERADA',
        entity: 'regra_alcada',
        entityId: id,
        before: { ...before },
        after: { ...after },
      });
    });
    return after;
  }
}
