const TIMEOUT_MS = 2_000;

/** Pronto quando o banco responde dentro do prazo. A causa da falha não sai daqui. */
export function createReadinessCheck(
  ping: () => Promise<unknown>,
  timeoutMs = TIMEOUT_MS,
): () => Promise<boolean> {
  return async () => {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    try {
      return await Promise.race([ping().then(() => true), timeout]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
}
