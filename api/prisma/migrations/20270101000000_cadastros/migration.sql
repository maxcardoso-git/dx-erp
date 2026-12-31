-- Tabelas (iguais ao schema.prisma)

CREATE TYPE "PapelParceiro" AS ENUM ('CLIENTE', 'FORNECEDOR', 'PJ');
CREATE TYPE "FormaPagamento" AS ENUM ('BOLETO', 'PIX', 'TRANSFERENCIA', 'CARTAO');
CREATE TYPE "StatusParceiro" AS ENUM ('ATIVO', 'INATIVO', 'BLOQUEADO');
CREATE TYPE "TipoConta" AS ENUM ('SINTETICA', 'ANALITICA');
CREATE TYPE "LinhaDre" AS ENUM ('RECEITA_BRUTA', 'DEDUCOES', 'CUSTO_DIRETO', 'DESPESA_GA', 'DESPESA_COMERCIAL',
    'PESSOAL_NAO_ALOCADO', 'DEPRECIACAO', 'RESULTADO_FINANCEIRO', 'IRPJ_CSLL', 'NAO_DRE');
CREATE TYPE "Tributo" AS ENUM ('ISS', 'PIS', 'COFINS', 'CSLL', 'IRPJ', 'CBS', 'IBS', 'IRRF_RETIDO', 'PCC_RETIDO',
    'INSS_RETIDO', 'DAS');

CREATE TABLE "parceiro" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "papeis" "PapelParceiro"[],
    "razao_social" TEXT NOT NULL,
    "nome_fantasia" TEXT,
    "documento" VARCHAR(14) NOT NULL,
    "inscricao_municipal" TEXT,
    "regime_tributario" "RegimeTributario",
    "email_cobranca" TEXT,
    "condicao_pgto_dias" INTEGER,
    "forma_pagamento" "FormaPagamento",
    "status" "StatusParceiro" NOT NULL DEFAULT 'ATIVO',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "parceiro_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "parceiro_empresa_id_id_key" ON "parceiro"("empresa_id", "id");
CREATE UNIQUE INDEX "parceiro_empresa_id_documento_key" ON "parceiro"("empresa_id", "documento");

CREATE TABLE "plano_conta" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "pai_id" UUID,
    "tipo" "TipoConta" NOT NULL,
    "linha_dre" "LinhaDre" NOT NULL,
    "exige_contrato" BOOLEAN NOT NULL DEFAULT false,
    "ativa" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "plano_conta_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "plano_conta_empresa_id_id_key" ON "plano_conta"("empresa_id", "id");
CREATE UNIQUE INDEX "plano_conta_empresa_id_codigo_key" ON "plano_conta"("empresa_id", "codigo");

CREATE TABLE "centro_custo" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "centro_custo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "centro_custo_empresa_id_id_key" ON "centro_custo"("empresa_id", "id");
CREATE UNIQUE INDEX "centro_custo_empresa_id_codigo_key" ON "centro_custo"("empresa_id", "codigo");

CREATE TABLE "parametro_fiscal" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "tributo" "Tributo" NOT NULL,
    "aliquota" DECIMAL(9,6) NOT NULL,
    "vigencia_inicio" DATE NOT NULL,
    "vigencia_fim" DATE,
    "municipio_ibge" CHAR(7),
    "servico_codigo" TEXT,

    CONSTRAINT "parametro_fiscal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "parametro_fiscal_empresa_id_tributo_vigencia_inicio_idx"
    ON "parametro_fiscal"("empresa_id", "tributo", "vigencia_inicio");

-- NO ACTION, como as que vierem dos lançamentos: conta em uso não é excluída, só inativada.
ALTER TABLE "plano_conta" ADD CONSTRAINT "plano_conta_empresa_id_pai_id_fkey"
    FOREIGN KEY ("empresa_id", "pai_id") REFERENCES "plano_conta"("empresa_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE parametro_fiscal ADD CONSTRAINT ck_parametro_fiscal_aliquota CHECK (aliquota BETWEEN 0 AND 1);
ALTER TABLE parametro_fiscal ADD CONSTRAINT ck_parametro_fiscal_vigencia
    CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio);

-- Acesso e isolamento

GRANT SELECT, INSERT, UPDATE ON parceiro, plano_conta, centro_custo, parametro_fiscal TO app_user;
GRANT DELETE ON plano_conta TO app_user;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['parceiro', 'plano_conta', 'centro_custo', 'parametro_fiscal'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;
