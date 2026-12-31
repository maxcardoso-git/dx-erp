-- Tabelas (iguais ao schema.prisma)

CREATE TYPE "TipoDocumento" AS ENUM ('CONTRATO', 'ADITIVO', 'PREVISAO', 'TITULO', 'LOTE_PAGAMENTO', 'COMPRA');
CREATE TYPE "StatusSolicitacao" AS ENUM ('PENDENTE', 'APROVADA', 'RECUSADA', 'DEVOLVIDA', 'ANULADA');

CREATE TABLE "regra_alcada" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "tipo_documento" "TipoDocumento" NOT NULL,
    "faixa_min" DECIMAL(15,2) NOT NULL,
    "faixa_max" DECIMAL(15,2),
    "niveis" JSONB NOT NULL,
    "prazo_horas" INTEGER NOT NULL DEFAULT 48,

    CONSTRAINT "regra_alcada_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "regra_alcada_empresa_id_tipo_documento_idx" ON "regra_alcada"("empresa_id", "tipo_documento");

CREATE TABLE "solicitacao_aprovacao" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "tipo_documento" "TipoDocumento" NOT NULL,
    "documento_id" UUID NOT NULL,
    "contrato_id" UUID,
    "valor" DECIMAL(15,2) NOT NULL,
    "conteudo_hash" CHAR(64) NOT NULL,
    "autor_id" UUID NOT NULL,
    "solicitante_id" UUID NOT NULL,
    "niveis" JSONB NOT NULL,
    "prazo_horas" INTEGER NOT NULL,
    "nivel_atual" INTEGER NOT NULL DEFAULT 1,
    "status" "StatusSolicitacao" NOT NULL DEFAULT 'PENDENTE',
    "expira_em" TIMESTAMPTZ NOT NULL,
    "decisoes" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "solicitacao_aprovacao_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "solicitacao_aprovacao_empresa_id_status_idx" ON "solicitacao_aprovacao"("empresa_id", "status");

-- Um documento tem no máximo um pedido valendo, mesmo com dois envios juntos.
CREATE UNIQUE INDEX uq_solicitacao_aprovacao_vigente
    ON solicitacao_aprovacao (empresa_id, tipo_documento, documento_id)
    WHERE status IN ('PENDENTE', 'APROVADA');

ALTER TABLE regra_alcada ADD CONSTRAINT ck_regra_alcada_faixa
    CHECK (faixa_min >= 0 AND (faixa_max IS NULL OR faixa_max >= faixa_min));
ALTER TABLE regra_alcada ADD CONSTRAINT ck_regra_alcada_prazo CHECK (prazo_horas > 0);

-- Acesso e isolamento

GRANT SELECT, INSERT, UPDATE ON regra_alcada, solicitacao_aprovacao TO app_user;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['regra_alcada', 'solicitacao_aprovacao'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;
