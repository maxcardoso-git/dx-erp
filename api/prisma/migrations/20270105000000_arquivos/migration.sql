-- Arquivos enviados. O conteúdo fica à parte, para a consulta do registro não o carregar.

CREATE TYPE "TipoArquivo" AS ENUM ('PDF', 'XML', 'PNG', 'JPEG', 'OFX');
CREATE TYPE "StatusAntivirus" AS ENUM ('PENDENTE', 'LIMPO', 'INFECTADO');

CREATE TABLE "arquivo" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "tipo" "TipoArquivo" NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "antivirus" "StatusAntivirus" NOT NULL DEFAULT 'PENDENTE',
    "enviado_por" UUID NOT NULL,
    "enviado_em" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "arquivo_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "arquivo_conteudo" (
    "arquivo_id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "conteudo" BYTEA NOT NULL,

    CONSTRAINT "arquivo_conteudo_pkey" PRIMARY KEY ("arquivo_id")
);

CREATE UNIQUE INDEX "arquivo_empresa_id_id_key" ON "arquivo"("empresa_id", "id");
CREATE UNIQUE INDEX "arquivo_conteudo_empresa_id_arquivo_id_key" ON "arquivo_conteudo"("empresa_id", "arquivo_id");

ALTER TABLE "arquivo_conteudo" ADD CONSTRAINT "arquivo_conteudo_empresa_id_arquivo_id_fkey" FOREIGN KEY ("empresa_id", "arquivo_id") REFERENCES "arquivo"("empresa_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- PDF e imagem já vêm comprimidos: tentar de novo só gasta processador.
ALTER TABLE arquivo_conteudo ALTER COLUMN conteudo SET STORAGE EXTERNAL;
ALTER TABLE arquivo ADD CONSTRAINT ck_arquivo_tamanho CHECK (tamanho BETWEEN 1 AND 20971520);

-- Depois de enviado, só o resultado do antivírus muda. O conteúdo verificado é sempre o que se lê.
GRANT SELECT, INSERT ON arquivo TO app_user;
GRANT UPDATE (antivirus) ON arquivo TO app_user;
GRANT SELECT, INSERT, DELETE ON arquivo_conteudo TO app_user;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['arquivo', 'arquivo_conteudo'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;
