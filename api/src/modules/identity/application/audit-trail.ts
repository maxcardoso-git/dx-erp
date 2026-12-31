import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import type { AuditFilter, AuditReader, AuditRecord } from './ports/audit.js';

/** Em partes: cada consulta precisa caber no limite de tempo do banco. */
const LINKS_PER_QUERY = 5_000;
const CHAIN_START = { seq: 0n, hash: '0'.repeat(64) };

export interface ChainReport {
  /** Quantos registros estão certos, desde o primeiro. */
  checked: number;
  /** O primeiro registro que não confere. */
  brokenAt: bigint | null;
  /**
   * O hash do último registro certo. Quem guarda este valor fora do banco descobre
   * uma cadeia refeita por inteiro, que sozinha parece íntegra.
   */
  lastHash: string;
}

/** UC-ID-08 e UC-ID-09: consultar a auditoria e conferir se alguém mexeu nela. */
export class AuditTrail {
  readonly #reader: AuditReader;

  constructor(reader: AuditReader) {
    this.#reader = reader;
  }

  async list(
    principal: Principal,
    filter: AuditFilter,
    page: { limit: number; cursor?: string | undefined },
  ): Promise<AuditRecord[]> {
    authorizeCompanyWide(principal, 'identity:auditoria:read');
    return this.#reader.list(principal.empresaId, filter, page);
  }

  async verify(principal: Principal): Promise<ChainReport> {
    authorizeCompanyWide(principal, 'identity:auditoria:read');
    return this.#check(principal.empresaId);
  }

  /** Para a verificação diária: falha quando a cadeia está quebrada, e a falha vira alerta. */
  async assertIntact(empresaId: string): Promise<void> {
    const { brokenAt } = await this.#check(empresaId);
    if (brokenAt !== null) {
      throw Object.assign(new Error('A cadeia da auditoria não confere'), { code: 'AUDITORIA_ADULTERADA' });
    }
  }

  async #check(empresaId: string): Promise<ChainReport> {
    let last = CHAIN_START;
    let checked = 0;
    for (;;) {
      const links = await this.#reader.links(empresaId, last.seq, LINKS_PER_QUERY);
      for (const link of links) {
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
