# Backend: desenvolvimento

## Primeira vez

1. `npm install` e guarde o `package-lock.json` gerado no repositório.
2. Crie um arquivo `.env`, que não vai para o repositório, com quatro variáveis:
   - `POSTGRES_PASSWORD`: senha do dono do banco local. Gere com `openssl rand -hex 24`.
   - `APP_DB_PASSWORD`: senha do papel `app_user`. Gere outra, do mesmo modo.
   - `MASTER_KEY`: chave dos dados cifrados, dos convites e das sessões. Gere com `openssl rand -base64 32`.
   - `WEB_CONTEXT`: pasta do código da Web. Sem ela, vale `../web`.
3. `docker compose up --build -d` sobe banco, migração, caixa de e-mail de teste, Backend e Web em http://localhost:8080.
4. Crie a empresa e o convite do primeiro administrador, que chega em http://localhost:8025:

```sh
docker compose run --rm \
  -e EMPRESA_RAZAO_SOCIAL='Empresa Fictícia' -e EMPRESA_CNPJ=99999999999999 -e EMPRESA_REGIME=LUCRO_PRESUMIDO \
  -e ADMIN_NOME='Administração Fictícia' -e ADMIN_EMAIL=admin@empresa.test \
  migrate node dist/bootstrap/create-company.js
```

Com `-e ALCADA_PROVISORIA=sim`, a empresa já nasce com a regra provisória de aprovação da homologação: até R$ 5.000,00 aprova o Financeiro; acima, o Financeiro e depois o Administrador, com 48 horas por nível. Na previsão do contrato, a faixa é em pontos de margem: até 2, um nível; acima, os dois. Sem ela, todo envio para aprovação é recusado até o Administrador cadastrar as alçadas.

## Verificações para o CI

| Comando | O que barra |
| --- | --- |
| `npm run check` | Importação proibida, ponto flutuante nas regras, erro de tipo e teste unitário |
| `npm run test:integration` | Falha de isolamento, auditoria, período, fila ou acesso; precisa de `TEST_DATABASE_ADMIN_URL` |
| `npm run check:openapi -- em-uso.json novo.json` | Mudança da API que quebra quem já a usa |
| `npm run scan:secrets` | Senha ou chave no código |
| `npm run scan:image -- supply-backend:local` | Falha crítica na imagem; vale também para `supply-web:local` |

`TEST_DATABASE_ADMIN_URL` aponta para um PostgreSQL 18 com um usuário administrador. O teste apaga e recria só o banco `supply_test` e o papel `app_user_test`. Com o ambiente local no ar:

`TEST_DATABASE_ADMIN_URL=postgresql://postgres:SENHA@localhost:5432/postgres npm run test:integration`

O teste com antivírus de verdade só roda com `TEST_CLAMAV_URL=tcp://localhost:3310`, e o CI deve sempre informá-la. Sem ela, os outros testes de arquivos usam um servidor que fala como o ClamAV.

Os dois arquivos do OpenAPI saem de `npm run --silent openapi > arquivo.json`, depois de `npm run build`: um no código em uso, outro no código novo.

## Pastas

- `prisma/`: modelo do banco e migrações, com RLS, auditoria e trava de período.
- `src/shared/`, `src/modules/` e `src/bootstrap/`: camadas de 02 arquitetura. `npm run rules` confere.

## Banco fora do ambiente local

A migração usa `DATABASE_MIGRATION_URL`, com o dono das tabelas. O Backend usa `DATABASE_URL`, com o papel `app_user`. A migração cria esse papel sem acesso; quem instala define a senha com `ALTER ROLE app_user LOGIN PASSWORD ...`. Quem migra precisa ser superusuário ou ter `BYPASSRLS`: sem isso, a entrada não encontra as contas.

## Medidas para o monitor

`GET /metrics`, no formato do Prometheus, só responde na rede interna: a Web devolve 404, e o Backend também, quando o pedido traz `X-Forwarded-For`. Não publique a porta do Backend. O que merece alerta:

| Medida | Quando avisar |
| --- | --- |
| `supply_http_duracao_segundos` | p95 acima de 0,8 ou `status` 5xx acima de 1% em 5 min |
| `supply_banco_disponivel` | 0: as medidas da fila e do WAL não puderam ser lidas |
| `supply_fila_atraso_segundos` | `evento` acima de 300, `tarefa` acima de 900 |
| `supply_wal_idade_segundos` | Acima de 600. Sem valor, nenhum WAL foi copiado ainda |
| `supply_falhas_total` com `tipo="documents.verificar_arquivo"` | Qualquer aumento: o antivírus não respondeu. São três tentativas; depois, peça outra verificação na tela ou em `/arquivos/{id}/verificar` |
| `supply_auditoria_integra` | 0: alguém mexeu na auditoria. Administradores e Auditores também recebem e-mail |

O monitor deve guardar `supply_auditoria_registros`: o valor é o número de registros, e `hash` é o do último. Para descobrir uma cadeia refeita por inteiro, abra `/api/admin/v1/auditoria/verificar-cadeia?ate_registro=N` com o número guardado e compare `ultimo_hash` com o `hash` guardado.

## Configuração do Backend

O Backend não inicia se faltar uma obrigatória.

| Variável | Valor |
| --- | --- |
| `AMBIENTE` | `local`, `homologacao` ou `producao` |
| `DATABASE_URL` | Acesso do papel `app_user` |
| `MASTER_KEY` | 32 bytes em base64, uma por ambiente. Guarde fora do banco e da cópia: sem ela, os dados cifrados se perdem |
| `APP_URL` | Endereço que as pessoas abrem. Fora do ambiente local, exige HTTPS |
| `SMTP_URL` | Em homologação, só a caixa de teste: `smtp://mailpit:1025` |
| `MAIL_FROM` | Remetente dos e-mails |
| `CLAMAV_URL` | O antivírus, como `tcp://clamav:3310`. Sem resposta dele, os arquivos enviados continuam bloqueados e o resto funciona |
| `TRUSTED_PROXIES` | Servidores na frente do Backend. O padrão é 1, a Web. Use 2 quando um servidor de entrada faz o HTTPS e escreve `X-Forwarded-For`. Um número maior que o real deixa forjar o endereço de quem chama |
| `PORT`, `LOG_LEVEL` | Opcionais: 3000 e `info` |
