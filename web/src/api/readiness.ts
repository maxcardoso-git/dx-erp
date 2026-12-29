const TIMEOUT_MS = 15_000;

/** Pergunta ao Backend se o sistema está pronto. Demora, queda e resposta estranha valem "não". */
export async function fetchReadiness(): Promise<boolean> {
  try {
    const response = await fetch('/readyz', {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null && 'status' in body && body.status === 'ready';
  } catch {
    return false;
  }
}
