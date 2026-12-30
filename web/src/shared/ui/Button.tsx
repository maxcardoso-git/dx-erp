import type { ReactNode } from 'react';

interface ButtonProps {
  children: ReactNode;
  busyLabel: string;
  busy: boolean;
  onClick: () => void;
}

/** Ação principal. Ocupado, mantém o foco e a largura e ignora novos cliques. */
export function Button({ children, busyLabel, busy, onClick }: ButtonProps) {
  return (
    <button
      type="button"
      aria-disabled={busy}
      onClick={busy ? undefined : onClick}
      className="min-h-11 w-full rounded-control bg-action px-6 py-3 text-control font-semibold text-on-action transition-colors duration-150 hover:bg-action-hover active:bg-action-pressed aria-disabled:cursor-progress sm:w-56"
    >
      {busy ? busyLabel : children}
    </button>
  );
}
