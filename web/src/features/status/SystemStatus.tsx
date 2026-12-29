import { useCallback, useEffect, useState } from 'react';
import { fetchReadiness } from '../../api/readiness';
import { Button } from '../../shared/ui/Button';

type Status = 'checking' | 'ready' | 'unavailable';

const MESSAGES: Record<Status, { title: string; text: string }> = {
  checking: { title: 'Verificando o sistema…', text: 'Isso leva alguns segundos.' },
  ready: {
    title: 'O sistema está pronto',
    text: 'O servidor e o banco de dados respondem. A entrada com a sua conta ainda não faz parte desta versão.',
  },
  unavailable: {
    title: 'O sistema não está pronto',
    text: 'Não foi possível carregar os dados. Aguarde alguns instantes e tente novamente.',
  },
};

const ICONS: Record<Status, { path: string; color: string }> = {
  checking: { path: 'M12 7v5l3 2', color: 'text-muted' },
  ready: { path: 'm8 12 3 3 5-6', color: 'text-success' },
  unavailable: { path: 'M12 7v6M12 16.5v.5', color: 'text-warning' },
};

export function SystemStatus() {
  const [status, setStatus] = useState<Status>('checking');

  const check = useCallback(async () => {
    setStatus('checking');
    setStatus((await fetchReadiness()) ? 'ready' : 'unavailable');
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  const { title, text } = MESSAGES[status];
  const icon = ICONS[status];

  return (
    <div className="max-w-160">
      <h1 className="font-heading text-page-narrow font-semibold text-title sm:text-page">
        Situação do sistema
      </h1>
      <section
        aria-label="Resultado da verificação"
        className="mt-6 rounded-panel border border-divider bg-surface p-4 sm:p-6"
      >
        <div role="status" className="flex min-h-32 gap-3 sm:min-h-24">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className={`mt-0.5 size-6 shrink-0 ${icon.color}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d={icon.path} />
          </svg>
          <div>
            <p className="font-heading text-section font-semibold text-title">{title}</p>
            <p className="mt-2">{text}</p>
          </div>
        </div>
        <div className="mt-6">
          <Button busy={status === 'checking'} busyLabel="Verificando…" onClick={() => void check()}>
            {status === 'ready' ? 'Verificar novamente' : 'Tentar novamente'}
          </Button>
        </div>
      </section>
    </div>
  );
}
