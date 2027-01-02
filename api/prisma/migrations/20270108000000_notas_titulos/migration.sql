-- Tabelas (iguais ao schema.prisma)

CREATE TYPE "DirecaoNota" AS ENUM ('EMITIDA', 'RECEBIDA');
CREATE TYPE "StatusNota" AS ENUM ('CONFERIDA', 'DIVERGENTE', 'SEM_PREVISTO', 'CONFIRMADA');
CREATE TYPE "MotivoDivergencia" AS ENUM ('GLOSA', 'DESCONTO', 'ERRO_EMISSAO');
CREATE TYPE "NaturezaTitulo" AS ENUM ('RECEBER', 'PAGAR');
CREATE TYPE "StatusTitulo" AS ENUM ('EM_APROVACAO', 'RECUSADO', 'ABERTO');

CREATE TABLE "nota_fiscal" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "direcao" "DirecaoNota" NOT NULL,
    "arquivo_id" UUID NOT NULL,
    "parceiro_id" UUID NOT NULL,
    "contrato_id" UUID,
    "numero" VARCHAR(20) NOT NULL,
    "emitente" VARCHAR(14) NOT NULL,
    "emissao" DATE NOT NULL,
    "competencia" CHAR(7) NOT NULL,
    "valor_bruto" DECIMAL(15,2) NOT NULL,
    "iss" DECIMAL(15,2) NOT NULL,
    "retencoes" DECIMAL(15,2) NOT NULL,
    "valor_liquido" DECIMAL(15,2) NOT NULL,
    "esperado" DECIMAL(15,2),
    "diferenca" DECIMAL(15,2),
    "motivo" "MotivoDivergencia",
    "status" "StatusNota" NOT NULL,
    "enviado_por" UUID NOT NULL,
    "confirmado_por" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "nota_fiscal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "nota_fiscal_empresa_id_id_key" ON "nota_fiscal"("empresa_id", "id");
-- A mesma nota não entra duas vezes, nem por outro arquivo.
CREATE UNIQUE INDEX "nota_fiscal_empresa_id_emitente_numero_key" ON "nota_fiscal"("empresa_id", "emitente", "numero");
CREATE INDEX "nota_fiscal_empresa_id_contrato_id_competencia_idx" ON "nota_fiscal"("empresa_id", "contrato_id", "competencia");

CREATE TABLE "titulo" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "natureza" "NaturezaTitulo" NOT NULL,
    "nota_id" UUID NOT NULL,
    "parceiro_id" UUID NOT NULL,
    "contrato_id" UUID,
    "item_custo_id" UUID,
    "plano_conta_id" UUID NOT NULL,
    "competencia" CHAR(7) NOT NULL,
    "valor_bruto" DECIMAL(15,2) NOT NULL,
    "retencoes" DECIMAL(15,2) NOT NULL,
    "valor_liquido" DECIMAL(15,2) NOT NULL,
    "status" "StatusTitulo" NOT NULL,
    "criado_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "titulo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "titulo_empresa_id_id_key" ON "titulo"("empresa_id", "id");
-- Uma nota gera um só título.
CREATE UNIQUE INDEX "titulo_empresa_id_nota_id_key" ON "titulo"("empresa_id", "nota_id");
CREATE INDEX "titulo_empresa_id_contrato_id_competencia_idx" ON "titulo"("empresa_id", "contrato_id", "competencia");

CREATE TABLE "parcela" (
    "empresa_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "vencimento" DATE NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,

    CONSTRAINT "parcela_pkey" PRIMARY KEY ("titulo_id", "numero")
);
CREATE INDEX "parcela_empresa_id_vencimento_idx" ON "parcela"("empresa_id", "vencimento");

CREATE TABLE "rateio" (
    "empresa_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "centro_custo_id" UUID NOT NULL,
    "percentual" DECIMAL(9,6) NOT NULL,

    CONSTRAINT "rateio_pkey" PRIMARY KEY ("titulo_id", "centro_custo_id")
);

ALTER TABLE "titulo" ADD CONSTRAINT "titulo_empresa_id_nota_id_fkey" FOREIGN KEY ("empresa_id", "nota_id") REFERENCES "nota_fiscal"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "parcela" ADD CONSTRAINT "parcela_empresa_id_titulo_id_fkey" FOREIGN KEY ("empresa_id", "titulo_id") REFERENCES "titulo"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rateio" ADD CONSTRAINT "rateio_empresa_id_titulo_id_fkey" FOREIGN KEY ("empresa_id", "titulo_id") REFERENCES "titulo"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ligações com tabelas de outros módulos

ALTER TABLE nota_fiscal
    ADD CONSTRAINT fk_nota_arquivo FOREIGN KEY (empresa_id, arquivo_id) REFERENCES arquivo (empresa_id, id),
    ADD CONSTRAINT fk_nota_parceiro FOREIGN KEY (empresa_id, parceiro_id) REFERENCES parceiro (empresa_id, id),
    ADD CONSTRAINT fk_nota_contrato FOREIGN KEY (empresa_id, contrato_id) REFERENCES contrato (empresa_id, id);
ALTER TABLE titulo
    ADD CONSTRAINT fk_titulo_parceiro FOREIGN KEY (empresa_id, parceiro_id) REFERENCES parceiro (empresa_id, id),
    ADD CONSTRAINT fk_titulo_contrato FOREIGN KEY (empresa_id, contrato_id) REFERENCES contrato (empresa_id, id),
    -- O contrato faz parte da chave: o banco recusa item de outro contrato.
    ADD CONSTRAINT fk_titulo_item FOREIGN KEY (empresa_id, contrato_id, item_custo_id)
        REFERENCES item_custo (empresa_id, contrato_id, id),
    ADD CONSTRAINT fk_titulo_conta FOREIGN KEY (empresa_id, plano_conta_id) REFERENCES plano_conta (empresa_id, id);
ALTER TABLE rateio
    ADD CONSTRAINT fk_rateio_centro FOREIGN KEY (empresa_id, centro_custo_id) REFERENCES centro_custo (empresa_id, id);

ALTER TABLE nota_fiscal
    ADD CONSTRAINT ck_nota_valores CHECK (valor_liquido >= 0 AND valor_liquido <= valor_bruto AND valor_bruto > 0),
    ADD CONSTRAINT ck_nota_contrato CHECK (direcao = 'RECEBIDA' OR contrato_id IS NOT NULL);
ALTER TABLE titulo
    ADD CONSTRAINT ck_titulo_receber CHECK (natureza = 'PAGAR' OR contrato_id IS NOT NULL),
    ADD CONSTRAINT ck_titulo_item CHECK (item_custo_id IS NULL OR contrato_id IS NOT NULL);
ALTER TABLE parcela ADD CONSTRAINT ck_parcela_valor CHECK (valor >= 0);
ALTER TABLE rateio ADD CONSTRAINT ck_rateio_percentual CHECK (percentual > 0 AND percentual <= 1);

-- Mês fechado não recebe título nem muda de valor. Aprovar também conta: é aí que a despesa entra no resultado.
-- Pagar depois do fechamento continua possível.
CREATE TRIGGER titulo_periodo BEFORE INSERT OR DELETE
    OR UPDATE OF natureza, contrato_id, item_custo_id, plano_conta_id, competencia, valor_bruto, retencoes, valor_liquido
    ON titulo FOR EACH ROW EXECUTE FUNCTION check_periodo_aberto();
CREATE TRIGGER titulo_periodo_aprovacao BEFORE UPDATE OF status ON titulo
    FOR EACH ROW WHEN (OLD.status = 'EM_APROVACAO' AND NEW.status = 'ABERTO')
    EXECUTE FUNCTION check_periodo_aberto();

-- Acesso e isolamento. A nota só é apagada antes de confirmada: o título aponta para ela.

GRANT SELECT, INSERT, UPDATE, DELETE ON nota_fiscal TO app_user;
GRANT SELECT, INSERT, UPDATE ON titulo TO app_user;
GRANT SELECT, INSERT ON parcela, rateio TO app_user;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['nota_fiscal', 'titulo', 'parcela', 'rateio'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;
