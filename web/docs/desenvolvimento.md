# Web: desenvolvimento

1. `npm install` e guarde o `package-lock.json` gerado no repositório.
2. `npm run dev` abre a tela e repassa `/api` e `/readyz` ao Backend em `BACKEND_URL` (padrão `http://localhost:3000`).
3. `npm run check` confere tipos e roda os testes. É o comando para o CI.
4. `npx playwright install --with-deps chromium` e depois `npm run test:browser` abrem as telas em um navegador de verdade, no tamanho de computador e de celular, com o Backend simulado. Também é para o CI.

O ambiente completo sobe pelo `compose.yaml` do Backend.

## Cliente da API

`src/api/schema.d.ts` sai do documento OpenAPI do Backend. No Backend, `npm run build` e `npm run --silent openapi > openapi.json`. Aqui:

- `npm run api -- <caminho>/openapi.json` grava os tipos. Tela que usa outra rota a acrescenta em `scripts/api-types.ts`.
- `npm run api -- <caminho>/openapi.json --check` falha se os tipos gravados não batem com a API. É o comando para o CI.

Toda chamada passa por `unwrap`, que transforma falha em `ApiError`. Só consultas se repetem sozinhas, até 2 vezes; gravação espera a pessoa.

## Telas

- Siga o documento DESIGN UI-UX. As cores ficam em `src/app/tokens.css`; as telas usam só as classes ligadas a elas em `src/app/styles.css`.
- `src/features/*` importa de `src/shared` e `src/api`, nunca de outra feature.
- Falta o arquivo original do logotipo. Até ele chegar, o cabeçalho mostra o nome escrito.
