# Web: desenvolvimento

1. `npm install` e guarde o `package-lock.json` gerado no repositório.
2. `npm run dev` abre a tela e repassa `/api` e `/readyz` ao Backend em `BACKEND_URL` (padrão `http://localhost:3000`).
3. `npm run check` confere tipos e roda os testes. É o comando para o CI.

O ambiente completo sobe pelo `compose.yaml` do Backend.

## Telas

- Siga o documento DESIGN UI-UX. As cores ficam em `src/app/tokens.css`; as telas usam só as classes ligadas a elas em `src/app/styles.css`.
- `src/features/*` importa de `src/shared` e `src/api`, nunca de outra feature.
- Falta o arquivo original do logotipo. Até ele chegar, o cabeçalho mostra o nome escrito.
