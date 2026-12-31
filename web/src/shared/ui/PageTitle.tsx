/** Título principal da tela e da aba do navegador. */
export function PageTitle({ children }: { children: string }) {
  return (
    <>
      <title>{`${children} · Supply`}</title>
      <h1 className="font-heading text-page-narrow font-semibold text-title sm:text-page">
        {children}
      </h1>
    </>
  );
}
