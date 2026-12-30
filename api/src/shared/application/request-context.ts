/** De onde veio o pedido, para a auditoria. */
export interface RequestOrigin {
  ip?: string | undefined;
  userAgent?: string | undefined;
  requestId?: string | undefined;
}

export interface TenantContext extends RequestOrigin {
  empresaId: string;
  userId?: string;
}

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}
