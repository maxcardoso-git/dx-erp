-- Tabelas (iguais ao schema.prisma)

CREATE TYPE "TipoItemCusto" AS ENUM ('MAO_DE_OBRA', 'LICENCA_SW', 'EQUIPAMENTO', 'OUTRO');
CREATE TYPE "CenarioMargem" AS ENUM ('ORIGINAL', 'ATUAL', 'REALIZADO');

ALTER TABLE "contrato" ADD COLUMN "margem_minima" DECIMAL(9,6);

CREATE TABLE "item_custo" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "contrato_id" UUID NOT NULL,
    "tipo" "TipoItemCusto" NOT NULL,
    "descricao" TEXT NOT NULL,

    CONSTRAINT "item_custo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "item_custo_empresa_id_contrato_id_id_key" ON "item_custo"("empresa_id", "contrato_id", "id");

CREATE TABLE "plano_custo" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "contrato_id" UUID NOT NULL,
    "aditivo_id" UUID,
    "versao" INTEGER NOT NULL,
    "tipo" "TipoVersaoPlano" NOT NULL,
    "competencia_referencia" CHAR(7) NOT NULL,
    "status" "StatusAprovavel" NOT NULL DEFAULT 'RASCUNHO',
    "aprovado_em" TIMESTAMPTZ,

    CONSTRAINT "plano_custo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "plano_custo_empresa_id_contrato_id_id_key" ON "plano_custo"("empresa_id", "contrato_id", "id");
CREATE UNIQUE INDEX "plano_custo_empresa_id_contrato_id_versao_key" ON "plano_custo"("empresa_id", "contrato_id", "versao");

-- Uma linha por item e mês. `ordem` mantém os itens como a pessoa os digitou.
CREATE TABLE "linha_custo" (
    "empresa_id" UUID NOT NULL,
    "contrato_id" UUID NOT NULL,
    "plano_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "competencia" CHAR(7) NOT NULL,
    "ordem" INTEGER NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,

    CONSTRAINT "linha_custo_pkey" PRIMARY KEY ("plano_id", "item_id", "competencia")
);
CREATE INDEX "linha_custo_empresa_id_contrato_id_item_id_idx" ON "linha_custo"("empresa_id", "contrato_id", "item_id");

CREATE TABLE "margem_contrato" (
    "empresa_id" UUID NOT NULL,
    "contrato_id" UUID NOT NULL,
    "cenario" "CenarioMargem" NOT NULL,
    "competencia" CHAR(7) NOT NULL,
    "receita_bruta" DECIMAL(15,2) NOT NULL,
    "impostos" DECIMAL(15,2) NOT NULL,
    "custos" DECIMAL(15,2) NOT NULL,

    CONSTRAINT "margem_contrato_pkey" PRIMARY KEY ("contrato_id", "cenario", "competencia")
);
CREATE INDEX "margem_contrato_empresa_id_competencia_idx" ON "margem_contrato"("empresa_id", "competencia");

ALTER TABLE "item_custo" ADD CONSTRAINT "item_custo_empresa_id_contrato_id_fkey" FOREIGN KEY ("empresa_id", "contrato_id") REFERENCES "contrato"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "plano_custo" ADD CONSTRAINT "plano_custo_empresa_id_contrato_id_fkey" FOREIGN KEY ("empresa_id", "contrato_id") REFERENCES "contrato"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- O contrato faz parte das duas chaves: o banco recusa item de um contrato em plano de outro.
ALTER TABLE "linha_custo" ADD CONSTRAINT "linha_custo_empresa_id_contrato_id_plano_id_fkey" FOREIGN KEY ("empresa_id", "contrato_id", "plano_id") REFERENCES "plano_custo"("empresa_id", "contrato_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "linha_custo" ADD CONSTRAINT "linha_custo_empresa_id_contrato_id_item_id_fkey" FOREIGN KEY ("empresa_id", "contrato_id", "item_id") REFERENCES "item_custo"("empresa_id", "contrato_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "margem_contrato" ADD CONSTRAINT "margem_contrato_empresa_id_contrato_id_fkey" FOREIGN KEY ("empresa_id", "contrato_id") REFERENCES "contrato"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE contrato ADD CONSTRAINT ck_contrato_margem_minima CHECK (margem_minima > 0 AND margem_minima <= 1);
ALTER TABLE linha_custo ADD CONSTRAINT ck_linha_custo_valor CHECK (valor >= 0);

-- Versão aprovada não muda (04 domínio, I6), nem por erro do sistema.
CREATE FUNCTION bloqueia_plano_custo_aprovado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'APROVADO' THEN
        RAISE EXCEPTION 'plano de custos aprovado não pode mudar' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER tg_plano_custo_aprovado BEFORE UPDATE OR DELETE ON plano_custo
    FOR EACH ROW EXECUTE FUNCTION bloqueia_plano_custo_aprovado();

CREATE FUNCTION bloqueia_linha_custo_aprovada() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE alvo uuid;
BEGIN
    IF TG_OP = 'INSERT' THEN alvo := NEW.plano_id; ELSE alvo := OLD.plano_id; END IF;
    IF EXISTS (SELECT 1 FROM plano_custo WHERE id = alvo AND status = 'APROVADO') THEN
        RAISE EXCEPTION 'plano de custos aprovado não pode mudar' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER tg_linha_custo_aprovada BEFORE INSERT OR UPDATE OR DELETE ON linha_custo
    FOR EACH ROW EXECUTE FUNCTION bloqueia_linha_custo_aprovada();

-- Acesso e isolamento. Itens, linhas e margem são trocados por inteiro: não há UPDATE.

GRANT SELECT, INSERT, UPDATE, DELETE ON plano_custo TO app_user;
GRANT SELECT, INSERT, DELETE ON item_custo, linha_custo, margem_contrato TO app_user;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['item_custo', 'plano_custo', 'linha_custo', 'margem_contrato'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;
