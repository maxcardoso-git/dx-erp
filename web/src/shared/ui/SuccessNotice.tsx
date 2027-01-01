import { useEffect, useRef } from 'react';

/** Confirma o que foi feito. Recebe o foco, porque o botão usado costuma sair da tela. */
export function SuccessNotice({ message }: { message: string | null }) {
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message) notice.current?.focus();
  }, [message]);
  return (
    <p
      ref={notice}
      role="status"
      tabIndex={-1}
      className={message ? 'mt-4 font-semibold text-success' : 'sr-only'}
    >
      {message}
    </p>
  );
}
