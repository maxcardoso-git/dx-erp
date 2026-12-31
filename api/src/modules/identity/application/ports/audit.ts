export interface AuditFilter {
  entidade?: string | undefined;
  entidadeId?: string | undefined;
  usuarioId?: string | undefined;
  acao?: string | undefined;
  de?: Date | undefined;
  /** Não inclui este instante. */
  ate?: Date | undefined;
}

export interface AuditRecord {
  id: string;
  ocorridoEm: Date;
  /** Sem pessoa quando a ação foi do próprio sistema. */
  usuario: { id: string; nome: string | null } | null;
  ip: string | null;
  acao: string;
  entidade: string;
  entidadeId: string | null;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
}

export interface ChainLink {
  seq: bigint;
  hash: string;
  prevHash: string;
  /** O hash calculado de novo, a partir do conteúdo atual da linha. */
  expected: string;
}

/** Só leitura: quem grava é a transação de cada mudança. */
export interface AuditReader {
  /** Do mais novo para o mais antigo. */
  list(
    empresaId: string,
    filter: AuditFilter,
    page: { limit: number; cursor?: string | undefined },
  ): Promise<AuditRecord[]>;
  /** Os próximos registros da cadeia, em ordem, depois de `afterSeq`. */
  links(empresaId: string, afterSeq: bigint, limit: number): Promise<ChainLink[]>;
}
