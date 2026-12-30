-- Tabelas (iguais ao schema.prisma)

CREATE TYPE "RegimeTributario" AS ENUM ('SIMPLES_NACIONAL', 'LUCRO_PRESUMIDO', 'LUCRO_REAL', 'MEI', 'NAO_SE_APLICA');
CREATE TYPE "StatusPeriodo" AS ENUM ('ABERTO', 'FECHADO');
CREATE TYPE "StatusJob" AS ENUM ('PENDENTE', 'EXECUTANDO', 'CONCLUIDO', 'FALHOU');

CREATE TABLE "empresa" (
    "id" UUID NOT NULL,
    "razao_social" TEXT NOT NULL,
    "cnpj" CHAR(14) NOT NULL,
    "regime_tributario" "RegimeTributario" NOT NULL,
    "municipio_ibge" CHAR(7),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "empresa_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "empresa_cnpj_key" ON "empresa"("cnpj");

CREATE TABLE "periodo_contabil" (
    "empresa_id" UUID NOT NULL,
    "competencia" CHAR(7) NOT NULL,
    "status" "StatusPeriodo" NOT NULL DEFAULT 'ABERTO',
    "fechado_por" UUID,
    "fechado_em" TIMESTAMPTZ,

    CONSTRAINT "periodo_contabil_pkey" PRIMARY KEY ("empresa_id", "competencia")
);

CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "seq" BIGINT NOT NULL DEFAULT 0,
    "occurred_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" UUID,
    "ip" TEXT,
    "user_agent" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" UUID,
    "before" JSONB,
    "after" JSONB,
    "request_id" TEXT,
    "prev_hash" CHAR(64) NOT NULL DEFAULT '',
    "hash" CHAR(64) NOT NULL DEFAULT '',

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "audit_log_empresa_id_seq_key" ON "audit_log"("empresa_id", "seq");
CREATE INDEX "audit_log_empresa_id_entity_entity_id_idx" ON "audit_log"("empresa_id", "entity", "entity_id");
CREATE INDEX "audit_log_empresa_id_occurred_at_idx" ON "audit_log"("empresa_id", "occurred_at");

CREATE TABLE "outbox_event" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ NOT NULL,
    "published_at" TIMESTAMPTZ,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "outbox_event_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "outbox_event_published_at_occurred_at_idx" ON "outbox_event"("published_at", "occurred_at");

CREATE TABLE "processed_event" (
    "event_id" UUID NOT NULL,
    "consumer" TEXT NOT NULL,
    "empresa_id" UUID NOT NULL,
    "processed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_event_pkey" PRIMARY KEY ("event_id", "consumer")
);

CREATE TABLE "idempotency_record" (
    "empresa_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "response_code" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_record_pkey" PRIMARY KEY ("empresa_id", "key")
);

CREATE TABLE "job" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "StatusJob" NOT NULL DEFAULT 'PENDENTE',
    "run_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "job_empresa_id_status_run_at_idx" ON "job"("empresa_id", "status", "run_at");

ALTER TABLE periodo_contabil ADD CONSTRAINT ck_periodo_contabil_competencia
    CHECK (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- Papel da aplicação: não é dono das tabelas, não ignora RLS e não altera a estrutura.
-- A senha é definida fora daqui, por quem instala.

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
        CREATE ROLE app_user NOLOGIN;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, UPDATE ON empresa TO app_user;
GRANT SELECT, INSERT, UPDATE ON periodo_contabil TO app_user;
GRANT SELECT, INSERT ON audit_log TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON outbox_event, processed_event, idempotency_record, job TO app_user;

-- Isolamento por empresa. Sem app.empresa_id na transação, a consulta falha.

ALTER TABLE empresa ENABLE ROW LEVEL SECURITY;
ALTER TABLE empresa FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON empresa
    USING (id = current_setting('app.empresa_id')::uuid)
    WITH CHECK (id = current_setting('app.empresa_id')::uuid);

DO $$ DECLARE t text; BEGIN
    FOR t IN SELECT table_name FROM information_schema.columns
             WHERE column_name = 'empresa_id' AND table_schema = 'public' LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
            USING (empresa_id = current_setting('app.empresa_id')::uuid)
            WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid)$p$, t);
    END LOOP;
END $$;

-- Auditoria: só inclusão, com cada registro encadeado ao anterior da mesma empresa.

CREATE FUNCTION audit_log_hash(r audit_log) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT encode(sha256(convert_to(jsonb_build_array(
        r.seq, r.prev_hash, r.id, r.empresa_id,
        to_char(r.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
        r.user_id, r.ip, r.user_agent, r.action, r.entity, r.entity_id,
        r."before", r."after", r.request_id
    )::text, 'UTF8')), 'hex')
$$;

CREATE FUNCTION audit_log_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_seq bigint;
    v_hash text;
BEGIN
    -- Uma inclusão por vez em cada empresa, até o fim da transação: a cadeia não bifurca.
    PERFORM pg_advisory_xact_lock(hashtextextended('audit_log:' || NEW.empresa_id::text, 0));
    SELECT a.seq, a.hash INTO v_seq, v_hash
      FROM audit_log a WHERE a.empresa_id = NEW.empresa_id
      ORDER BY a.seq DESC LIMIT 1;
    NEW.seq := coalesce(v_seq, 0) + 1;
    NEW.prev_hash := coalesce(v_hash, repeat('0', 64));
    NEW.occurred_at := clock_timestamp();
    NEW.hash := audit_log_hash(NEW);
    RETURN NEW;
END $$;
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_chain();

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'append-only table'; END $$;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

-- Período fechado. Toda tabela de lançamento, com empresa_id e competencia, deve ter:
--   CREATE TRIGGER x_periodo BEFORE INSERT OR UPDATE OR DELETE ON x
--       FOR EACH ROW EXECUTE FUNCTION check_periodo_aberto();

CREATE FUNCTION exigir_periodo_aberto(p_empresa_id uuid, p_competencia text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_status text;
BEGIN
    -- A linha precisa existir para que lançamento e fechamento disputem a mesma trava.
    INSERT INTO periodo_contabil (empresa_id, competencia) VALUES (p_empresa_id, p_competencia)
        ON CONFLICT DO NOTHING;
    SELECT p.status INTO v_status FROM periodo_contabil p
        WHERE p.empresa_id = p_empresa_id AND p.competencia = p_competencia::char(7)
        FOR SHARE;
    IF v_status IS DISTINCT FROM 'ABERTO' THEN
        RAISE EXCEPTION 'PERIODO_FECHADO';
    END IF;
END $$;

CREATE FUNCTION check_periodo_aberto() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        PERFORM exigir_periodo_aberto(OLD.empresa_id, OLD.competencia);
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    PERFORM exigir_periodo_aberto(NEW.empresa_id, NEW.competencia);
    RETURN NEW;
END $$;
