-- Tabelas (iguais ao schema.prisma)

CREATE TYPE "StatusUsuario" AS ENUM ('CONVIDADO', 'ATIVO', 'BLOQUEADO');
CREATE TYPE "EscopoTipo" AS ENUM ('EMPRESA', 'CENTRO_CUSTO', 'CONTRATO', 'PROPRIO');

CREATE TABLE "usuario" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "senha_hash" TEXT,
    "totp_segredo" TEXT,
    "totp_ativo" BOOLEAN NOT NULL DEFAULT false,
    "totp_ultimo_passo" INTEGER,
    "status" "StatusUsuario" NOT NULL DEFAULT 'CONVIDADO',
    "falhas_login" INTEGER NOT NULL DEFAULT 0,
    "bloqueado_ate" TIMESTAMPTZ,
    "perms_version" INTEGER NOT NULL DEFAULT 1,
    "ultimo_acesso_em" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usuario_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "usuario_email_key" ON "usuario"("email");
CREATE UNIQUE INDEX "usuario_empresa_id_id_key" ON "usuario"("empresa_id", "id");

CREATE TABLE "perfil" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "chave" TEXT,
    "exige_totp" BOOLEAN NOT NULL,

    CONSTRAINT "perfil_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "perfil_empresa_id_id_key" ON "perfil"("empresa_id", "id");
CREATE UNIQUE INDEX "perfil_empresa_id_nome_key" ON "perfil"("empresa_id", "nome");
CREATE UNIQUE INDEX "perfil_empresa_id_chave_key" ON "perfil"("empresa_id", "chave");

CREATE TABLE "perfil_permissao" (
    "empresa_id" UUID NOT NULL,
    "perfil_id" UUID NOT NULL,
    "permissao" TEXT NOT NULL,

    CONSTRAINT "perfil_permissao_pkey" PRIMARY KEY ("perfil_id", "permissao")
);

CREATE TABLE "usuario_perfil" (
    "empresa_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "perfil_id" UUID NOT NULL,
    "escopo_tipo" "EscopoTipo" NOT NULL DEFAULT 'EMPRESA',
    "escopo_ids" UUID[],

    CONSTRAINT "usuario_perfil_pkey" PRIMARY KEY ("usuario_id", "perfil_id")
);

CREATE TABLE "sessao" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "familia" UUID NOT NULL,
    "refresh_hash" CHAR(64) NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "expira_em" TIMESTAMPTZ NOT NULL,
    "revogada_em" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessao_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sessao_refresh_hash_key" ON "sessao"("refresh_hash");
CREATE INDEX "sessao_usuario_id_idx" ON "sessao"("usuario_id");
CREATE INDEX "sessao_familia_idx" ON "sessao"("familia");

CREATE TABLE "convite" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "expira_em" TIMESTAMPTZ NOT NULL,
    "usado_em" TIMESTAMPTZ,

    CONSTRAINT "convite_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "convite_usuario_id_idx" ON "convite"("usuario_id");

CREATE TABLE "codigo_recuperacao" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "hash" CHAR(64) NOT NULL,
    "usado_em" TIMESTAMPTZ,

    CONSTRAINT "codigo_recuperacao_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "codigo_recuperacao_usuario_id_idx" ON "codigo_recuperacao"("usuario_id");

-- A chave estrangeira ignora o RLS. Com empresa_id nela, uma empresa não aponta para dado de outra.

ALTER TABLE "perfil_permissao" ADD CONSTRAINT "perfil_permissao_empresa_id_perfil_id_fkey"
    FOREIGN KEY ("empresa_id", "perfil_id") REFERENCES "perfil"("empresa_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "usuario_perfil" ADD CONSTRAINT "usuario_perfil_empresa_id_usuario_id_fkey"
    FOREIGN KEY ("empresa_id", "usuario_id") REFERENCES "usuario"("empresa_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "usuario_perfil" ADD CONSTRAINT "usuario_perfil_empresa_id_perfil_id_fkey"
    FOREIGN KEY ("empresa_id", "perfil_id") REFERENCES "perfil"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sessao" ADD CONSTRAINT "sessao_empresa_id_usuario_id_fkey"
    FOREIGN KEY ("empresa_id", "usuario_id") REFERENCES "usuario"("empresa_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "convite" ADD CONSTRAINT "convite_empresa_id_usuario_id_fkey"
    FOREIGN KEY ("empresa_id", "usuario_id") REFERENCES "usuario"("empresa_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "codigo_recuperacao" ADD CONSTRAINT "codigo_recuperacao_empresa_id_usuario_id_fkey"
    FOREIGN KEY ("empresa_id", "usuario_id") REFERENCES "usuario"("empresa_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE usuario ADD CONSTRAINT ck_usuario_email CHECK (email = lower(email));

-- Acesso e isolamento

GRANT SELECT, INSERT, UPDATE ON usuario, perfil, sessao, convite, codigo_recuperacao TO app_user;
GRANT SELECT, INSERT, DELETE ON perfil_permissao, usuario_perfil TO app_user;
GRANT DELETE ON codigo_recuperacao, sessao TO app_user;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['usuario', 'perfil', 'perfil_permissao', 'usuario_perfil',
                             'sessao', 'convite', 'codigo_recuperacao'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;

-- Antes da entrada a empresa é desconhecida. Estas funções são o único desvio do RLS e devolvem
-- só identificadores. Rodam como quem migra, que precisa ser superusuário ou ter BYPASSRLS.

CREATE FUNCTION listar_empresas() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT id FROM public.empresa ORDER BY id
$$;

CREATE FUNCTION localizar_conta(p_email text) RETURNS TABLE (id uuid, empresa_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.id, u.empresa_id FROM public.usuario u WHERE u.email = p_email
$$;

CREATE FUNCTION localizar_sessao(p_refresh_hash text) RETURNS TABLE (id uuid, empresa_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT s.id, s.empresa_id FROM public.sessao s WHERE s.refresh_hash = p_refresh_hash
$$;

CREATE FUNCTION localizar_convite(p_id uuid) RETURNS TABLE (id uuid, empresa_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT c.id, c.empresa_id FROM public.convite c WHERE c.id = p_id
$$;

REVOKE ALL ON FUNCTION listar_empresas(), localizar_conta(text), localizar_sessao(text),
    localizar_convite(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION listar_empresas(), localizar_conta(text), localizar_sessao(text),
    localizar_convite(uuid) TO app_user;
