#!/bin/sh
# Roda uma vez, quando o banco local nasce: cria o papel da aplicação com a senha do .env.
# Sem "set": a imagem do PostgreSQL pode carregar este arquivo dentro do próprio script dela.
: "${APP_DB_PASSWORD:?defina no .env}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v password="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE app_user LOGIN PASSWORD :'password';
SQL
