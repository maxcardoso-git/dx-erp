import type { ReactNode } from 'react';

interface ButtonProps {
  children: ReactNode;
  busyLabel: string;
  busy: boolean;
  /** Sem ele, o botão envia o formulário. */
  onClick?: () => void;
  variant?: keyof typeof VARIANTS;
}

const VARIANTS = {
  primary:
    'w-full bg-action px-6 py-3 text-on-action hover:bg-action-hover active:bg-action-pressed sm:w-56',
  secondary: 'border border-control-border bg-surface px-4 py-2 text-title hover:bg-selected',
};

/** Ocupado, mantém o foco e a largura e ignora novos cliques. */
export function Button({ children, busyLabel, busy, onClick, variant = 'primary' }: ButtonProps) {
  return (
    <button
      type={onClick ? 'button' : 'submit'}
      aria-disabled={busy}
      onClick={busy ? (event) => event.preventDefault() : onClick}
      className={`min-h-11 rounded-control text-control font-semibold transition-colors duration-150 aria-disabled:cursor-progress ${VARIANTS[variant]}`}
    >
      {busy ? busyLabel : children}
    </button>
  );
}
