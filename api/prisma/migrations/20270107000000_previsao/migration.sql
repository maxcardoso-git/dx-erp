-- Tabela (igual ao schema.prisma)

CREATE TABLE "previsao" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "contrato_id" UUID NOT NULL,
    "cronograma_id" UUID NOT NULL,
    "plano_id" UUID,
    "competencia_referencia" CHAR(7) NOT NULL,
    "ajustes" JSONB NOT NULL,
    "realizado" JSONB NOT NULL,
    "margem_anterior" DECIMAL(19,4),
    "margem_nova" DECIMAL(19,4),
    "variacao_pontos" DECIMAL(15,2) NOT NULL,
    "status" "StatusAprovavel" NOT NULL,
    "criado_por" UUID NOT NULL,
    "criado_em" TIMESTAMPTZ NOT NULL,
    "aprovado_em" TIMESTAMPTZ,

    CONSTRAINT "previsao_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "previsao_empresa_id_contrato_id_idx" ON "previsao"("empresa_id", "contrato_id");

ALTER TABLE "previsao" ADD CONSTRAINT "previsao_empresa_id_contrato_id_fkey" FOREIGN KEY ("empresa_id", "contrato_id") REFERENCES "contrato"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "previsao" ADD CONSTRAINT "previsao_empresa_id_cronograma_id_fkey" FOREIGN KEY ("empresa_id", "cronograma_id") REFERENCES "cronograma_receita"("empresa_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "previsao" ADD CONSTRAINT "previsao_empresa_id_contrato_id_plano_id_fkey" FOREIGN KEY ("empresa_id", "contrato_id", "plano_id") REFERENCES "plano_custo"("empresa_id", "contrato_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE previsao ADD CONSTRAINT ck_previsao_variacao CHECK (variacao_pontos >= 0);

-- Uma revisão por vez em cada contrato.
CREATE UNIQUE INDEX uq_previsao_em_aprovacao ON previsao (empresa_id, contrato_id) WHERE status = 'EM_APROVACAO';

-- Versão aprovada não muda (04 domínio, I6), nem por erro do sistema.
CREATE FUNCTION bloqueia_previsao_aprovada() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'APROVADO' THEN
        RAISE EXCEPTION 'previsão aprovada não pode mudar' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER tg_previsao_aprovada BEFORE UPDATE ON previsao
    FOR EACH ROW EXECUTE FUNCTION bloqueia_previsao_aprovada();

-- Acesso e isolamento

GRANT SELECT, INSERT, UPDATE ON previsao TO app_user;

ALTER TABLE previsao ENABLE ROW LEVEL SECURITY;
ALTER TABLE previsao FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON previsao
    USING (empresa_id = current_setting('app.empresa_id')::uuid)
    WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid);
