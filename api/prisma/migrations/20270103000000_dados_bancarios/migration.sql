-- Dados bancários de clientes, fornecedores e PJs. O texto cifrado leva a identificação da chave.

ALTER TABLE "parceiro"
    ADD COLUMN "banco_dados_enc" TEXT,
    ADD COLUMN "banco_alterado_em" TIMESTAMPTZ,
    ADD COLUMN "banco_alterado_por" UUID,
    ADD COLUMN "banco_confirmado_em" TIMESTAMPTZ,
    ADD COLUMN "banco_confirmado_por" UUID,
    ADD CONSTRAINT "parceiro_banco_autoria" CHECK (
        num_nulls("banco_dados_enc", "banco_alterado_em", "banco_alterado_por") IN (0, 3)
    ),
    -- Vale também para quem errar no código: ninguém confirma a própria mudança.
    ADD CONSTRAINT "parceiro_banco_segregacao" CHECK (
        num_nulls("banco_confirmado_em", "banco_confirmado_por") IN (0, 2)
        AND ("banco_confirmado_por" IS NULL OR "banco_dados_enc" IS NOT NULL)
        AND "banco_confirmado_por" IS DISTINCT FROM coalesce("banco_alterado_por", '00000000-0000-0000-0000-000000000000')
    );
