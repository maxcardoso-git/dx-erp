import { useEffect, useRef } from 'react';

/** Aviso de falha. Recebe o foco, para quem não vê a tela saber o que houve. */
export function ErrorNotice({ error }: { error: Error | null }) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => notice.current?.focus(), [error]);
  if (!error) return null;
  return (
    <div
      ref={notice}
      role="alert"
      tabIndex={-1}
      className="mb-6 flex gap-3 rounded-control border border-danger bg-surface p-4"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-6 shrink-0 text-danger"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v6M12 16.5v.5" />
      </svg>
      <p>{error.message}</p>
    </div>
  );
}
