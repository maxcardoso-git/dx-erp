const UNAVAILABLE = new Set([
  ...['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE'],
  // Prisma: banco inacessível, tempo esgotado, conexão fechada, sem conexão livre, transação expirada.
  ...['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028'],
  ...['DatabaseNotReachable', 'ConnectionClosed', 'SocketTimeout', 'TooManyConnections'],
  // PostgreSQL: consulta cancelada, trava não obtida, desligando, desligado, iniciando, cheio.
  ...['57014', '55P03', '57P01', '57P02', '57P03', '53300'],
]);

const hasCode = (error: unknown, code: string): boolean =>
  (error as { code?: unknown } | null)?.code === code;

/** Valor que o banco exige único já existe. */
export const isUniqueViolation = (error: unknown): boolean => hasCode(error, 'P2002');

/** Outro registro ainda aponta para o que se quis excluir. */
export const isForeignKeyViolation = (error: unknown): boolean => hasCode(error, 'P2003');

/** O gatilho do banco recusou um lançamento em mês fechado. */
export const isClosedPeriod = (error: unknown): boolean =>
  error instanceof Error && /\bPERIODO_FECHADO\b/.test(error.message);

/**
 * Banco parado, conexão perdida ou limite de tempo do contrato "Acesso aos dados".
 * O erro chega embrulhado de formas diferentes, por isso a busca nas causas.
 */
export function isDatabaseUnavailable(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 6 && typeof current === 'object' && current !== null; depth += 1) {
    const { code, kind, originalCode, message, cause, meta } = current as Record<string, unknown>;
    if ([code, kind, originalCode].some((value) => typeof value === 'string' && UNAVAILABLE.has(value))) {
      return true;
    }
    // O driver "pg" não dá código a estes dois.
    if (
      typeof message === 'string' &&
      /timeout exceeded when trying to connect|Connection terminated/.test(message)
    ) {
      return true;
    }
    current = cause ?? (meta as Record<string, unknown> | undefined)?.['driverAdapterError'];
  }
  return false;
}
