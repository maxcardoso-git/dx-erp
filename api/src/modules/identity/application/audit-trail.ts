import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import type { AuditFilter, AuditReader, AuditRecord, AuditWatch, ChainReport } from './ports/audit.js';

/** Em partes: cada consulta precisa caber no limite de tempo do banco. */
const LINKS_PER_QUERY = 5_000;
const CHAIN_START = { seq: 0n, hash: '0'.repeat(64) };

/** UC-ID-08 e UC-ID-09: consultar a auditoria e conferir se alguém mexeu nela. */
export class AuditTrail {
  readonly #reader: AuditReader;

  readonly #watch: AuditWatch;

  constructor(reader: AuditReader, watch: AuditWatch) {
    this.#reader = reader;
    this.#watch = watch;
  }

  async list(
    principal: Principal,
    filter: AuditFilter,
    page: { limit: number; cursor?: string | undefined },
  ): Promise<AuditRecord[]> {
    authorizeCompanyWide(principal, 'identity:auditoria:read');
    return this.#reader.list(principal.empresaId, filter, page);
  }

  /** Com `upTo`, para nesse registro: o hash dele pode ser comparado com um publicado antes. */
  async verify(principal: Principal, upTo?: bigint): Promise<ChainReport> {
    authorizeCompanyWide(principal, 'identity:auditoria:read');
    return this.#check(principal.empresaId, upTo);
  }

  /** Para a verificação diária: falha quando a cadeia está quebrada, e a falha vira alerta. */
  async assertIntact(empresaId: string): Promise<void> {
    const report = await this.#check(empresaId);
    this.#watch.publish(empresaId, report);
    if (report.brokenAt === null) return;
    // Se o aviso por e-mail falhar, o alerta técnico sai do mesmo jeito.
    const cause = await this.#watch.warn(empresaId).catch((error: unknown) => error);
    throw Object.assign(new Error('A cadeia da auditoria não confere', { cause }), {
      code: 'AUDITORIA_ADULTERADA',
    });
  }

  async #check(empresaId: string, upTo?: bigint): Promise<ChainReport> {
    let last = CHAIN_START;
    let checked = 0;
    for (;;) {
      const links = await this.#reader.links(empresaId, last.seq, LINKS_PER_QUERY);
      for (const link of links) {
        if (upTo !== undefined && link.seq > upTo) return { checked, brokenAt: null, lastHash: last.hash };
        if (link.prevHash !== last.hash || link.hash !== link.expected) {
          return { checked, brokenAt: link.seq, lastHash: last.hash };
        }
        last = link;
        checked += 1;
      }
      if (links.length < LINKS_PER_QUERY) return { checked, brokenAt: null, lastHash: last.hash };
    }
  }
}
