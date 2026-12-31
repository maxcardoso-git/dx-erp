interface StepsProps {
  labels: string[];
  /** Posição da etapa atual, a partir de zero. */
  current: number;
}

function Mark({ done, active }: { done: boolean; active: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`size-6 shrink-0 ${done || active ? 'text-action' : 'text-control-border'}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      {done && <path d="m8 12 3 3 5-6" />}
      {active && <circle cx="12" cy="12" r="4" className="fill-accent" stroke="none" />}
    </svg>
  );
}

/** Circuito de etapas do DESIGN, seção 2. Em tela estreita vira um resumo. */
export function Steps({ labels, current }: StepsProps) {
  return (
    <>
      <p className="text-control font-semibold sm:hidden">
        Etapa {current + 1} de {labels.length} · {labels[current]}
      </p>
      <ol className="hidden items-center gap-3 sm:flex">
        {labels.map((label, index) => (
          <li
            key={label}
            aria-current={index === current ? 'step' : undefined}
            className="flex items-center gap-3 text-control aria-[current=step]:font-semibold"
          >
            {index > 0 && <span aria-hidden="true" className="h-0.5 w-12 rounded-full bg-action" />}
            <Mark done={index < current} active={index === current} />
            {label}
            {index < current && <span className="sr-only">, concluída</span>}
          </li>
        ))}
      </ol>
    </>
  );
}
