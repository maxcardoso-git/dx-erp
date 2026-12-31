import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';
import type { Partner, PartnerRole } from '../../domain/partner.js';

export interface Page {
  limit: number;
  /** Id do último item da página anterior. */
  cursor?: string | undefined;
}

/** Tudo dentro de uma transação, só com os dados da empresa do contexto. */
export interface PartnerRepository {
  list(roles: readonly PartnerRole[], page: Page): Promise<Partner[]>;
  find(id: string, options?: { lock: boolean }): Promise<Partner | null>;
  /** Recusa com DOCUMENTO_DUPLICADO quando a empresa já tem o CNPJ. */
  create(partner: Partner): Promise<void>;
  update(partner: Partner): Promise<void>;
  audit(entry: AuditEntry): Promise<void>;
}

export interface PartnerStore {
  run<T>(context: TenantContext, work: (repo: PartnerRepository) => Promise<T>): Promise<T>;
}

export interface CnpjRecord {
  razaoSocial: string;
  situacao: string;
}

/** Consulta externa de CNPJ. Falha quando o serviço não responde. */
export interface CnpjLookup {
  find(cnpj: string): Promise<CnpjRecord | null>;
}
