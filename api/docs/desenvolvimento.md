# Backend: desenvolvimento

## Primeira vez

1. `npm install` e guarde o `package-lock.json` gerado no repositório.
2. Crie um arquivo `.env`, que não vai para o repositório, com três variáveis:
   - `POSTGRES_PASSWORD`: senha do dono do banco local. Gere com `openssl rand -hex 24`.
   - `APP_DB_PASSWORD`: senha do papel `app_user`. Gere outra, do mesmo modo.
   - `WEB_CONTEXT`: pasta do código da Web. Sem ela, vale `../web`.
3. `docker compose up --build -d` sobe banco, migração, Backend e Web em http://localhost:8080.

## Verificações para o CI

| Comando | O que barra |
| --- | --- |
| `npm run check` | Importação proibida, ponto flutuante nas regras, erro de tipo e teste unitário |
| `npm run test:integration` | Falha de isolamento, auditoria ou período; precisa de `TEST_DATABASE_ADMIN_URL` |
| `npm run scan:secrets` | Senha ou chave no código |
| `npm run scan:image -- supply-backend:local` | Falha crítica na imagem; vale também para `supply-web:local` |

`TEST_DATABASE_ADMIN_URL` aponta para um PostgreSQL 18 com um usuário administrador. O teste apaga e recria só o banco `supply_test` e o papel `app_user_test`. Com o ambiente local no ar:

`TEST_DATABASE_ADMIN_URL=postgresql://postgres:SENHA@localhost:5432/postgres npm run test:integration`

## Pastas

- `prisma/`: modelo do banco e migrações, com RLS, auditoria e trava de período.
- `src/shared/`, `src/modules/` e `src/bootstrap/`: camadas de 02 arquitetura. `npm run rules` confere.

## Banco fora do ambiente local

A migração usa `DATABASE_MIGRATION_URL`, com o dono das tabelas. O Backend usa `DATABASE_URL`, com o papel `app_user`. A migração cria esse papel sem acesso; quem instala define a senha com `ALTER ROLE app_user LOGIN PASSWORD ...`.
