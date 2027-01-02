-- Contas da empresa, lotes de pagamento e baixas

-- AlterEnum
ALTER TYPE "StatusTitulo" ADD VALUE 'PARCIAL';
ALTER TYPE "StatusTitulo" ADD VALUE 'PAGO';

-- CreateEnum
CREATE TYPE "StatusLote" AS ENUM ('RASCUNHO', 'EM_APROVACAO', 'APROVADO', 'ENVIADO', 'PROCESSADO', 'COM_ERRO', 'CANCELADO');
CREATE TYPE "StatusItemLote" AS ENUM ('INCLUIDO', 'PAGO', 'RECUSADO', 'RETIRADO');

-- CreateTable
CREATE TABLE "conta_bancaria" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "banco" CHAR(3) NOT NULL,
    "agencia" TEXT NOT NULL,
    "numero_cifrado" TEXT NOT NULL,
    "numero_final" VARCHAR(4) NOT NULL,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "conta_bancaria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lote_pagamento" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "conta_id" UUID NOT NULL,
    "data_pagamento" DATE NOT NULL,
    "total" DECIMAL(15,2) NOT NULL,
    "status" "StatusLote" NOT NULL DEFAULT 'RASCUNHO',
    "remessa" INTEGER,
    "remessa_cifrada" TEXT,
    "criado_por" UUID NOT NULL,
    "criado_em" TIMESTAMPTZ NOT NULL,
    "enviado_por" UUID,
    "enviado_em" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "lote_pagamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lote_item" (
    "empresa_id" UUID NOT NULL,
    "lote_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "parcela" INTEGER NOT NULL,
    "parceiro_id" UUID NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,
    "status" "StatusItemLote" NOT NULL DEFAULT 'INCLUIDO',
    "motivo" TEXT,

    CONSTRAINT "lote_item_pkey" PRIMARY KEY ("lote_id", "titulo_id", "parcela")
);

-- CreateTable
CREATE TABLE "baixa" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "titulo_id" UUID NOT NULL,
    "parcela" INTEGER NOT NULL,
    "lote_id" UUID,
    "data" DATE NOT NULL,
    "competencia" CHAR(7) NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "baixa_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "conta_bancaria_empresa_id_id_key" ON "conta_bancaria"("empresa_id", "id");
CREATE UNIQUE INDEX "lote_pagamento_empresa_id_id_key" ON "lote_pagamento"("empresa_id", "id");
CREATE UNIQUE INDEX "lote_pagamento_empresa_id_remessa_key" ON "lote_pagamento"("empresa_id", "remessa");
CREATE INDEX "lote_item_empresa_id_titulo_id_idx" ON "lote_item"("empresa_id", "titulo_id");
-- Uma parcela só é paga uma vez, venha de onde vier a baixa.
CREATE UNIQUE INDEX "baixa_empresa_id_titulo_id_parcela_key" ON "baixa"("empresa_id", "titulo_id", "parcela");

-- AddForeignKey
ALTER TABLE "lote_pagamento" ADD CONSTRAINT "lote_pagamento_empresa_id_conta_id_fkey" FOREIGN KEY ("empresa_id", "conta_id") REFERENCES "conta_bancaria"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "lote_item" ADD CONSTRAINT "lote_item_empresa_id_lote_id_fkey" FOREIGN KEY ("empresa_id", "lote_id") REFERENCES "lote_pagamento"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ligações com tabelas de outros módulos

ALTER TABLE lote_item
    ADD CONSTRAINT fk_lote_item_titulo FOREIGN KEY (empresa_id, titulo_id) REFERENCES titulo (empresa_id, id),
    ADD CONSTRAINT fk_lote_item_parcela FOREIGN KEY (titulo_id, parcela) REFERENCES parcela (titulo_id, numero),
    ADD CONSTRAINT fk_lote_item_parceiro FOREIGN KEY (empresa_id, parceiro_id) REFERENCES parceiro (empresa_id, id);
ALTER TABLE baixa
    ADD CONSTRAINT fk_baixa_titulo FOREIGN KEY (empresa_id, titulo_id) REFERENCES titulo (empresa_id, id),
    ADD CONSTRAINT fk_baixa_parcela FOREIGN KEY (titulo_id, parcela) REFERENCES parcela (titulo_id, numero),
    ADD CONSTRAINT fk_baixa_lote FOREIGN KEY (empresa_id, lote_id) REFERENCES lote_pagamento (empresa_id, id);

-- A mesma parcela não fica em dois lotes ao mesmo tempo.
CREATE UNIQUE INDEX uq_lote_item_parcela ON lote_item (empresa_id, titulo_id, parcela) WHERE status = 'INCLUIDO';

ALTER TABLE lote_pagamento
    ADD CONSTRAINT ck_lote_total CHECK (total > 0),
    ADD CONSTRAINT ck_lote_remessa CHECK (
        (status IN ('ENVIADO', 'PROCESSADO', 'COM_ERRO')) = (remessa IS NOT NULL AND remessa_cifrada IS NOT NULL AND enviado_por IS NOT NULL)
    );
ALTER TABLE lote_item ADD CONSTRAINT ck_lote_item_valor CHECK (valor > 0);
ALTER TABLE baixa
    ADD CONSTRAINT ck_baixa_valor CHECK (valor > 0),
    ADD CONSTRAINT ck_baixa_competencia CHECK (competencia = to_char(data, 'YYYY-MM'));

CREATE TRIGGER baixa_periodo BEFORE INSERT OR UPDATE OR DELETE
    ON baixa FOR EACH ROW EXECUTE FUNCTION check_periodo_aberto();

-- Acesso e isolamento. Lote não se apaga, e baixa não muda.

GRANT SELECT, INSERT, UPDATE ON conta_bancaria, lote_pagamento, lote_item TO app_user;
GRANT SELECT, INSERT ON baixa TO app_user;
-- O valor e o número da parcela não mudam depois de criados.
GRANT UPDATE (vencimento) ON parcela TO app_user;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['conta_bancaria', 'lote_pagamento', 'lote_item', 'baixa'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;
