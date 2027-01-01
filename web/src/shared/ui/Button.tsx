import type { ReactNode } from 'react';

interface ButtonProps {
  children: ReactNode;
  /** Ação que demora: diz que está em andamento e o texto enquanto isso. */
  busy?: boolean;
  busyLabel?: string;
  /** Nome completo, quando o texto visível se repete na tela. Começa com o texto visível. */
  label?: string;
  /** Sem ele, o botão envia o formulário. */
  onClick?: () => void;
  variant?: keyof typeof VARIANTS;
}

const VARIANTS = {
  primary:
    'w-full bg-action px-6 py-3 text-on-action hover:bg-action-hover active:bg-action-pressed sm:w-56',
  secondary: 'border border-control-border bg-surface px-4 py-2 text-title hover:bg-selected',
  danger: 'bg-danger px-4 py-2 text-on-danger',
};

const BASE = 'min-h-11 rounded-control text-control font-semibold transition-colors duration-150';

/** Aparência de botão para um link que leva à ação principal da tela. */
export const buttonLink = `inline-flex items-center justify-center ${BASE} ${VARIANTS.primary}`;

/** Ocupado, mantém o foco e a largura e ignora novos cliques. */
export function Button({
  children,
  busy = false,
  busyLabel,
  label,
  onClick,
  variant = 'primary',
}: ButtonProps) {
  return (
    <button
      type={onClick ? 'button' : 'submit'}
      aria-disabled={busy}
      aria-label={label}
      onClick={busy ? (event) => event.preventDefault() : onClick}
      className={`${BASE} aria-disabled:cursor-progress ${VARIANTS[variant]}`}
    >
      {busy ? busyLabel : children}
    </button>
  );
}
