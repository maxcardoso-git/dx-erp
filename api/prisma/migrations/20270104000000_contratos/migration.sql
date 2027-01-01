-- Tabelas (iguais ao schema.prisma)

CREATE TYPE "TipoContrato" AS ENUM ('PROJETO', 'ALOCACAO', 'SAAS');
CREATE TYPE "StatusContrato" AS ENUM ('RASCUNHO', 'EM_APROVACAO', 'ATIVO', 'SUSPENSO', 'ENCERRADO', 'CANCELADO');
CREATE TYPE "TipoCondicao" AS ENUM ('ENTRADA', 'MENSALIDADE', 'ESCALONAMENTO', 'MARCO', 'ACEITE_FINAL', 'USO', 'MEDICAO_HORAS', 'DESCONTO', 'CARENCIA', 'REAJUSTE');
CREATE TYPE "StatusAprovavel" AS ENUM ('RASCUNHO', 'EM_APROVACAO', 'APROVADO', 'RECUSADO');
CREATE TYPE "TipoVersaoPlano" AS ENUM ('BASELINE', 'FORECAST');

CREATE TABLE "numerador" (
    "empresa_id" UUID NOT NULL,
    "serie" TEXT NOT NULL,
    "ultimo" INTEGER NOT NULL,

    CONSTRAINT "numerador_pkey" PRIMARY KEY ("empresa_id", "serie")
);

CREATE TABLE "contrato" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "numero" TEXT NOT NULL,
    "cliente_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "tipo" "TipoContrato" NOT NULL,
    "centro_custo_id" UUID NOT NULL,
    "gestor_id" UUID NOT NULL,
    "assinatura" DATE NOT NULL,
    "inicio_vigencia" DATE NOT NULL,
    "inicio_faturamento" DATE NOT NULL,
    "fim_vigencia" DATE NOT NULL,
    "valor_total" DECIMAL(15,2) NOT NULL,
    "condicao_pgto_dias" INTEGER NOT NULL,
    "forma_pagamento" "FormaPagamento" NOT NULL,
    "status" "StatusContrato" NOT NULL DEFAULT 'RASCUNHO',
    "criado_por" UUID NOT NULL,
    "alterado_por" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "contrato_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "contrato_empresa_id_id_key" ON "contrato"("empresa_id", "id");
CREATE UNIQUE INDEX "contrato_empresa_id_numero_key" ON "contrato"("empresa_id", "numero");
CREATE INDEX "contrato_empresa_id_cliente_id_idx" ON "contrato"("empresa_id", "cliente_id");
CREATE INDEX "contrato_empresa_id_gestor_id_idx" ON "contrato"("empresa_id", "gestor_id");

CREATE TABLE "aditivo" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "contrato_id" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "descricao" TEXT NOT NULL,
    "vigente_desde" DATE NOT NULL,
    "status" "StatusAprovavel" NOT NULL,
    "criado_por" UUID NOT NULL,

    CONSTRAINT "aditivo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "aditivo_empresa_id_contrato_id_numero_key" ON "aditivo"("empresa_id", "contrato_id", "numero");

CREATE TABLE "cronograma_receita" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "contrato_id" UUID NOT NULL,
    "aditivo_id" UUID,
    "versao" INTEGER NOT NULL,
    "tipo" "TipoVersaoPlano" NOT NULL,
    "competencia_referencia" CHAR(7) NOT NULL,
    "valor_total" DECIMAL(15,2) NOT NULL,
    "fim_vigencia" DATE NOT NULL,
    "status" "StatusAprovavel" NOT NULL DEFAULT 'RASCUNHO',
    "aprovado_em" TIMESTAMPTZ,

    CONSTRAINT "cronograma_receita_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "cronograma_receita_empresa_id_id_key" ON "cronograma_receita"("empresa_id", "id");
CREATE UNIQUE INDEX "cronograma_receita_empresa_id_contrato_id_versao_key" ON "cronograma_receita"("empresa_id", "contrato_id", "versao");

CREATE TABLE "condicao_comercial" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "cronograma_id" UUID NOT NULL,
    "ordem" INTEGER NOT NULL,
    "tipo" "TipoCondicao" NOT NULL,
    "valor" DECIMAL(15,2),
    "percentual" DECIMAL(9,6),
    "competencia_inicio" CHAR(7) NOT NULL,
    "competencia_fim" CHAR(7) NOT NULL,
    "observacao" TEXT,

    CONSTRAINT "condicao_comercial_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "condicao_comercial_empresa_id_cronograma_id_ordem_key" ON "condicao_comercial"("empresa_id", "cronograma_id", "ordem");

CREATE TABLE "linha_receita" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "cronograma_id" UUID NOT NULL,
    "competencia" CHAR(7) NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,
    "condicao" INTEGER NOT NULL,

    CONSTRAINT "linha_receita_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "linha_receita_empresa_id_cronograma_id_competencia_idx" ON "linha_receita"("empresa_id", "cronograma_id", "competencia");

ALTER TABLE "aditivo" ADD CONSTRAINT "aditivo_empresa_id_contrato_id_fkey"
    FOREIGN KEY ("empresa_id", "contrato_id") REFERENCES "contrato"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cronograma_receita" ADD CONSTRAINT "cronograma_receita_empresa_id_contrato_id_fkey"
    FOREIGN KEY ("empresa_id", "contrato_id") REFERENCES "contrato"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "condicao_comercial" ADD CONSTRAINT "condicao_comercial_empresa_id_cronograma_id_fkey"
    FOREIGN KEY ("empresa_id", "cronograma_id") REFERENCES "cronograma_receita"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "linha_receita" ADD CONSTRAINT "linha_receita_empresa_id_cronograma_id_fkey"
    FOREIGN KEY ("empresa_id", "cronograma_id") REFERENCES "cronograma_receita"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Quem mais mexeu no documento e por isso não decide sobre ele.
ALTER TABLE "solicitacao_aprovacao" ADD COLUMN "coautor_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

ALTER TABLE contrato ADD CONSTRAINT ck_contrato_datas
    CHECK (assinatura <= inicio_vigencia AND inicio_vigencia <= inicio_faturamento AND inicio_faturamento <= fim_vigencia);
ALTER TABLE contrato ADD CONSTRAINT ck_contrato_valor CHECK (valor_total > 0);

-- Um aditivo por vez: o seguinte parte do que o anterior deixou.
CREATE UNIQUE INDEX uq_aditivo_em_aprovacao ON aditivo (empresa_id, contrato_id) WHERE status = 'EM_APROVACAO';

-- Versão aprovada não muda (04 domínio, I6), nem por erro do sistema.
CREATE FUNCTION bloqueia_cronograma_aprovado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'APROVADO' THEN
        RAISE EXCEPTION 'cronograma aprovado não pode mudar' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER tg_cronograma_aprovado BEFORE UPDATE ON cronograma_receita
    FOR EACH ROW EXECUTE FUNCTION bloqueia_cronograma_aprovado();

CREATE FUNCTION bloqueia_parte_de_cronograma_aprovado() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE alvo uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN alvo := OLD.cronograma_id; ELSE alvo := NEW.cronograma_id; END IF;
    IF EXISTS (SELECT 1 FROM cronograma_receita WHERE id = alvo AND status = 'APROVADO') THEN
        RAISE EXCEPTION 'cronograma aprovado não pode mudar' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER tg_condicao_aprovada BEFORE INSERT OR DELETE ON condicao_comercial
    FOR EACH ROW EXECUTE FUNCTION bloqueia_parte_de_cronograma_aprovado();
CREATE TRIGGER tg_linha_aprovada BEFORE INSERT OR DELETE ON linha_receita
    FOR EACH ROW EXECUTE FUNCTION bloqueia_parte_de_cronograma_aprovado();

-- Acesso e isolamento. Condições e linhas são trocadas por inteiro: não há UPDATE.

GRANT SELECT, INSERT, UPDATE ON numerador, contrato, aditivo, cronograma_receita TO app_user;
GRANT SELECT, INSERT, DELETE ON condicao_comercial, linha_receita TO app_user;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['numerador', 'contrato', 'aditivo', 'cronograma_receita', 'condicao_comercial', 'linha_receita'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;
