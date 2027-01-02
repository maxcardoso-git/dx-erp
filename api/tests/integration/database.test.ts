import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPrismaClient, withTenant } from '../../src/shared/infrastructure/database.js';

const A = randomUUID();
const B = randomUUID();

/** Uma linha por empresa em cada tabela. Tabela nova sem linha aqui falha no teste de isolamento. */
const SEED: Record<string, string> = {
  empresa: `INSERT INTO empresa (id, razao_social, cnpj, regime_tributario)
    VALUES ($1::uuid, 'Empresa Fictícia', left(md5($1::uuid::text), 14), 'LUCRO_PRESUMIDO')`,
  periodo_contabil: `INSERT INTO periodo_contabil (empresa_id, competencia) VALUES ($1, '2026-01')`,
  audit_log: `INSERT INTO audit_log (id, empresa_id, action, entity)
    VALUES (gen_random_uuid(), $1, 'CRIAR', 'empresa')`,
  outbox_event: `INSERT INTO outbox_event (id, empresa_id, type, aggregate_id, payload, occurred_at)
    VALUES (gen_random_uuid(), $1, 'Teste', gen_random_uuid(), '{}', now())`,
  processed_event: `INSERT INTO processed_event (event_id, consumer, empresa_id)
    VALUES (gen_random_uuid(), 'teste', $1)`,
  idempotency_record: `INSERT INTO idempotency_record
    (empresa_id, key, user_id, request_hash, response_code, response_body)
    VALUES ($1, 'chave', gen_random_uuid(), repeat('0', 64), 200, '{}')`,
  job: `INSERT INTO job (id, empresa_id, type, payload) VALUES (gen_random_uuid(), $1, 'teste', '{}')`,
  usuario: `INSERT INTO usuario (id, empresa_id, nome, email)
    VALUES ($1::uuid, $1::uuid, 'Pessoa Fictícia', $1::uuid::text || '@exemplo.test')`,
  perfil: `INSERT INTO perfil (id, empresa_id, nome, exige_totp) VALUES ($1::uuid, $1::uuid, 'Teste', false)`,
  perfil_permissao: `INSERT INTO perfil_permissao (empresa_id, perfil_id, permissao)
    VALUES ($1::uuid, $1::uuid, 'teste')`,
  usuario_perfil: `INSERT INTO usuario_perfil (empresa_id, usuario_id, perfil_id)
    VALUES ($1::uuid, $1::uuid, $1::uuid)`,
  sessao: `INSERT INTO sessao (id, empresa_id, usuario_id, familia, refresh_hash, expira_em)
    VALUES (gen_random_uuid(), $1::uuid, $1::uuid, gen_random_uuid(), repeat(md5($1::uuid::text), 2), now())`,
  convite: `INSERT INTO convite (id, empresa_id, usuario_id, expira_em)
    VALUES (gen_random_uuid(), $1::uuid, $1::uuid, now())`,
  codigo_recuperacao: `INSERT INTO codigo_recuperacao (id, empresa_id, usuario_id, hash)
    VALUES (gen_random_uuid(), $1::uuid, $1::uuid, repeat('0', 64))`,
  parceiro: `INSERT INTO parceiro (id, empresa_id, papeis, razao_social, documento, updated_at)
    VALUES ($1::uuid, $1::uuid, '{CLIENTE}', 'Cliente Fictício', '00000000000000', now())`,
  plano_conta: `INSERT INTO plano_conta (id, empresa_id, codigo, nome, tipo, linha_dre)
    VALUES ($1::uuid, $1::uuid, '1', 'Receitas', 'SINTETICA', 'RECEITA_BRUTA')`,
  centro_custo: `INSERT INTO centro_custo (id, empresa_id, codigo, nome)
    VALUES ($1::uuid, $1::uuid, 'ADM', 'Administração')`,
  parametro_fiscal: `INSERT INTO parametro_fiscal (id, empresa_id, tributo, aliquota, vigencia_inicio)
    VALUES ($1::uuid, $1::uuid, 'ISS', 0.05, '2026-01-01')`,
  regra_alcada: `INSERT INTO regra_alcada (id, empresa_id, tipo_documento, faixa_min, niveis)
    VALUES ($1::uuid, $1::uuid, 'COMPRA', 0, '[]')`,
  solicitacao_aprovacao: `INSERT INTO solicitacao_aprovacao (id, empresa_id, tipo_documento, documento_id,
      valor, conteudo_hash, autor_id, solicitante_id, niveis, prazo_horas, expira_em)
    VALUES ($1::uuid, $1::uuid, 'COMPRA', $1::uuid, 1, repeat('0', 64), $1::uuid, $1::uuid, '[]', 48, now())`,
  numerador: `INSERT INTO numerador (empresa_id, serie, ultimo) VALUES ($1, 'CT-2026', 1)`,
  contrato: `INSERT INTO contrato (id, empresa_id, numero, cliente_id, nome, tipo, centro_custo_id, gestor_id,
      assinatura, inicio_vigencia, inicio_faturamento, fim_vigencia, valor_total, condicao_pgto_dias,
      forma_pagamento, criado_por, updated_at)
    VALUES ($1::uuid, $1::uuid, 'CT-2026-0001', $1::uuid, 'Contrato Fictício', 'PROJETO', $1::uuid, $1::uuid,
      '2026-01-01', '2026-01-01', '2026-01-01', '2026-12-31', 1, 30, 'PIX', $1::uuid, now())`,
  aditivo: `INSERT INTO aditivo (id, empresa_id, contrato_id, numero, descricao, vigente_desde, status, criado_por)
    VALUES ($1::uuid, $1::uuid, $1::uuid, 1, 'Teste', '2026-02-01', 'RECUSADO', $1::uuid)`,
  cronograma_receita: `INSERT INTO cronograma_receita (id, empresa_id, contrato_id, versao, tipo,
      competencia_referencia, valor_total, fim_vigencia)
    VALUES ($1::uuid, $1::uuid, $1::uuid, 1, 'BASELINE', '2026-01', 1, '2026-12-31')`,
  condicao_comercial: `INSERT INTO condicao_comercial (id, empresa_id, cronograma_id, ordem, tipo, valor,
      competencia_inicio, competencia_fim)
    VALUES ($1::uuid, $1::uuid, $1::uuid, 0, 'ENTRADA', 1, '2026-01', '2026-01')`,
  linha_receita: `INSERT INTO linha_receita (id, empresa_id, cronograma_id, competencia, valor, condicao)
    VALUES ($1::uuid, $1::uuid, $1::uuid, '2026-01', 1, 0)`,
  item_custo: `INSERT INTO item_custo (id, empresa_id, contrato_id, tipo, descricao)
    VALUES ($1::uuid, $1::uuid, $1::uuid, 'OUTRO', 'Teste')`,
  plano_custo: `INSERT INTO plano_custo (id, empresa_id, contrato_id, versao, tipo, competencia_referencia)
    VALUES ($1::uuid, $1::uuid, $1::uuid, 1, 'BASELINE', '2026-01')`,
  linha_custo: `INSERT INTO linha_custo (empresa_id, contrato_id, plano_id, item_id, competencia, ordem, valor)
    VALUES ($1::uuid, $1::uuid, $1::uuid, $1::uuid, '2026-01', 0, 1)`,
  previsao: `INSERT INTO previsao (id, empresa_id, contrato_id, cronograma_id, competencia_referencia, ajustes,
      realizado, variacao_pontos, status, criado_por, criado_em)
    VALUES ($1::uuid, $1::uuid, $1::uuid, $1::uuid, '2026-01', '[]', '[]', 0, 'EM_APROVACAO',
      gen_random_uuid(), now())`,
  margem_contrato: `INSERT INTO margem_contrato (empresa_id, contrato_id, cenario, competencia, receita_bruta,
      impostos, custos)
    VALUES ($1::uuid, $1::uuid, 'ATUAL', '2026-01', 1, 0, 1)`,
  arquivo: `INSERT INTO arquivo (id, empresa_id, nome, tipo, tamanho, sha256, enviado_por, enviado_em)
    VALUES ($1::uuid, $1::uuid, 'nota.xml', 'XML', 1, repeat('0', 64), gen_random_uuid(), now())`,
  arquivo_conteudo: `INSERT INTO arquivo_conteudo (arquivo_id, empresa_id, conteudo)
    VALUES ($1::uuid, $1::uuid, 'x')`,
  nota_fiscal: `INSERT INTO nota_fiscal (id, empresa_id, direcao, arquivo_id, parceiro_id, numero, emitente,
      emissao, competencia, valor_bruto, iss, retencoes, valor_liquido, status, enviado_por)
    VALUES ($1::uuid, $1::uuid, 'RECEBIDA', $1::uuid, $1::uuid, '1', '00000000000000', '2026-01-10', '2026-01',
      1, 0, 0, 1, 'SEM_PREVISTO', gen_random_uuid())`,
  titulo: `INSERT INTO titulo (id, empresa_id, natureza, nota_id, parceiro_id, plano_conta_id, competencia,
      valor_bruto, retencoes, valor_liquido, status, criado_por)
    VALUES ($1::uuid, $1::uuid, 'PAGAR', $1::uuid, $1::uuid, $1::uuid, '2026-01', 1, 0, 1, 'EM_APROVACAO',
      gen_random_uuid())`,
  parcela: `INSERT INTO parcela (empresa_id, titulo_id, numero, vencimento, valor)
    VALUES ($1::uuid, $1::uuid, 1, '2026-02-10', 1)`,
  rateio: `INSERT INTO rateio (empresa_id, titulo_id, centro_custo_id, percentual)
    VALUES ($1::uuid, $1::uuid, $1::uuid, 1)`,
  conta_bancaria: `INSERT INTO conta_bancaria (id, empresa_id, nome, banco, agencia, numero_cifrado, numero_final)
    VALUES ($1::uuid, $1::uuid, 'Conta fictícia', '001', '1', 'x', '00')`,
  lote_pagamento: `INSERT INTO lote_pagamento (id, empresa_id, conta_id, data_pagamento, total, criado_por, criado_em)
    VALUES ($1::uuid, $1::uuid, $1::uuid, '2026-02-10', 1, gen_random_uuid(), now())`,
  lote_item: `INSERT INTO lote_item (empresa_id, lote_id, titulo_id, parcela, parceiro_id, valor)
    VALUES ($1::uuid, $1::uuid, $1::uuid, 1, $1::uuid, 1)`,
  baixa: `INSERT INTO baixa (id, empresa_id, titulo_id, parcela, lote_id, data, competencia, valor)
    VALUES ($1::uuid, $1::uuid, $1::uuid, 1, $1::uuid, '2026-02-10', '2026-02', 1)`,
  lancamento_teste: `INSERT INTO lancamento_teste (id, empresa_id, competencia)
    VALUES (gen_random_uuid(), $1, '2026-01')`,
};

const tenantColumn = (table: string): string => (table === 'empresa' ? 'id' : 'empresa_id');

let admin: pg.Client;
let prisma: PrismaClient;

async function connectApp(empresaId?: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: inject('appUrl') });
  await client.connect();
  if (empresaId) await client.query(`SELECT set_config('app.empresa_id', $1, false)`, [empresaId]);
  return client;
}

async function withApp<T>(empresaId: string | undefined, work: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = await connectApp(empresaId);
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  // Representa as tabelas de lançamento que os módulos vão criar.
  await admin.query(`
    CREATE TABLE lancamento_teste (id uuid PRIMARY KEY, empresa_id uuid NOT NULL, competencia char(7) NOT NULL);
    ALTER TABLE lancamento_teste ENABLE ROW LEVEL SECURITY;
    ALTER TABLE lancamento_teste FORCE ROW LEVEL SECURITY;
    CREATE POLICY tenant_isolation ON lancamento_teste
      USING (empresa_id = current_setting('app.empresa_id')::uuid)
      WITH CHECK (empresa_id = current_setting('app.empresa_id')::uuid);
    CREATE TRIGGER lancamento_teste_periodo BEFORE INSERT OR UPDATE OR DELETE ON lancamento_teste
      FOR EACH ROW EXECUTE FUNCTION check_periodo_aberto();
    GRANT SELECT, INSERT, UPDATE, DELETE ON lancamento_teste TO app_user;`);
  for (const sql of Object.values(SEED)) {
    await admin.query(sql, [A]);
    await admin.query(sql, [B]);
  }
  // Uma só conexão, para provar que ela pode ser reutilizada entre empresas.
  prisma = createPrismaClient(inject('appUrl'), 1);
});

afterAll(async () => {
  await prisma?.$disconnect();
  await admin?.end();
});

describe('isolamento por empresa', () => {
  it('toda tabela tem RLS forçado, política e linha de teste', async () => {
    const { rows } = await admin.query<{ name: string; protected: boolean }>(`
      SELECT c.relname AS name,
             c.relrowsecurity AND c.relforcerowsecurity
               AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS protected
        FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
         AND c.relname <> '_prisma_migrations'`);
    expect(rows.filter((row) => !row.protected)).toEqual([]);
    expect(rows.map((row) => row.name).sort()).toEqual(Object.keys(SEED).sort());
  });

  it('não há view materializada, que ignoraria o RLS', async () => {
    const { rows } = await admin.query(`SELECT 1 FROM pg_matviews WHERE schemaname = 'public'`);
    expect(rows).toEqual([]);
  });

  it('o papel da aplicação não ignora RLS nem é dono de tabela', async () => {
    const { rows } = await admin.query(`
      SELECT r.rolsuper OR r.rolbypassrls AS bypass,
             EXISTS (SELECT 1 FROM pg_class c WHERE c.relowner = r.oid) AS owner
        FROM pg_roles r WHERE r.rolname = 'app_user'`);
    expect(rows).toEqual([{ bypass: false, owner: false }]);
  });

  it.each(Object.keys(SEED))('%s: sem empresa a consulta falha', async (table) => {
    await withApp(undefined, async (client) => {
      await expect(client.query(`SELECT * FROM ${table}`)).rejects.toThrow('app.empresa_id');
    });
  });

  it.each(Object.keys(SEED))('%s: A só vê o que é seu', async (table) => {
    const { rows } = await withApp(A, (client) =>
      client.query(`SELECT DISTINCT ${tenantColumn(table)} AS empresa FROM ${table}`),
    );
    expect(rows).toEqual([{ empresa: A }]);
  });

  it('A não grava, altera nem apaga dados de B', async () => {
    await withApp(A, async (client) => {
      await expect(client.query(SEED['job'] ?? '', [B])).rejects.toThrow('row-level security');
      const update = await client.query(`UPDATE job SET attempts = 9 WHERE empresa_id = $1`, [B]);
      expect(update.rowCount).toBe(0);
      const remove = await client.query(`DELETE FROM job WHERE empresa_id = $1`, [B]);
      expect(remove.rowCount).toBe(0);
    });
  });

  it('a conexão reutilizada não leva a empresa anterior', async () => {
    const list = (empresaId: string) =>
      withTenant(prisma, { empresaId }, (tx) => tx.job.findMany({ select: { empresaId: true } }));

    expect(await list(A)).toEqual([{ empresaId: A }]);
    await expect(prisma.job.findMany()).rejects.toThrow();
    expect(await list(B)).toEqual([{ empresaId: B }]);
  });

  it('falha no meio desfaz a mudança, o evento e a auditoria juntos', async () => {
    const id = randomUUID();
    await expect(
      withTenant(prisma, { empresaId: A }, async (tx) => {
        await tx.outboxEvent.create({
          data: { id, empresaId: A, type: 'Teste', aggregateId: id, payload: {}, occurredAt: new Date() },
        });
        await tx.auditLog.create({ data: { id, empresaId: A, action: 'CRIAR', entity: 'teste' } });
        throw new Error('queda');
      }),
    ).rejects.toThrow('queda');
    const { rows } = await admin.query(
      `SELECT id FROM outbox_event WHERE id = $1 UNION ALL SELECT id FROM audit_log WHERE id = $1`,
      [id],
    );
    expect(rows).toEqual([]);
  });
});

describe('arquivos', () => {
  it('o acesso da aplicação não troca o conteúdo nem o registro do que foi enviado', async () => {
    await withApp(A, async (client) => {
      await expect(client.query(`UPDATE arquivo_conteudo SET conteudo = 'y'`)).rejects.toThrow('permission denied');
      await expect(client.query(`UPDATE arquivo SET nome = 'outra.xml'`)).rejects.toThrow('permission denied');
    });
  });
});

describe('auditoria', () => {
  const BROKEN = `
    SELECT seq FROM (
      SELECT a.seq, a.hash, a.prev_hash, audit_log_hash(a) AS expected,
             lag(a.hash) OVER (ORDER BY a.seq) AS previous
        FROM audit_log a WHERE a.empresa_id = $1) c
     WHERE c.hash <> c.expected OR c.prev_hash <> coalesce(c.previous, repeat('0', 64))`;

  it('o acesso da aplicação não altera nem apaga registro', async () => {
    await withApp(A, async (client) => {
      await expect(client.query(`UPDATE audit_log SET action = 'X'`)).rejects.toThrow('permission denied');
      await expect(client.query(`DELETE FROM audit_log`)).rejects.toThrow('permission denied');
      await expect(client.query(`TRUNCATE audit_log`)).rejects.toThrow('permission denied');
    });
  });

  it('nem o dono do banco altera sem desligar o gatilho', async () => {
    await expect(admin.query(`UPDATE audit_log SET action = 'X'`)).rejects.toThrow('append-only');
    await expect(admin.query(`DELETE FROM audit_log`)).rejects.toThrow('append-only');
    await expect(admin.query(`TRUNCATE audit_log`)).rejects.toThrow('append-only');
  });

  it('inclusões simultâneas formam uma só cadeia', async () => {
    const insert = SEED['audit_log'] ?? '';
    await Promise.all(Array.from({ length: 5 }, () => withApp(A, (c) => c.query(insert, [A]))));
    const { rows } = await admin.query(`SELECT count(*)::int AS total FROM audit_log WHERE empresa_id = $1`, [A]);
    expect(rows).toEqual([{ total: 6 }]);
    expect((await admin.query(BROKEN, [A])).rows).toEqual([]);
  });

  it('registro adulterado deixa de bater com o próprio hash', async () => {
    await admin.query('BEGIN');
    try {
      await admin.query(`ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_change`);
      await admin.query(`UPDATE audit_log SET action = 'OUTRA' WHERE empresa_id = $1 AND seq = 1`, [B]);
      expect((await admin.query(BROKEN, [B])).rows).toEqual([{ seq: '1' }]);
    } finally {
      await admin.query('ROLLBACK');
    }
  });
});

describe('período fechado', () => {
  const INSERT = `INSERT INTO lancamento_teste (id, empresa_id, competencia) VALUES ($1, $2, $3)`;
  const close = (client: pg.Client, competencia: string) =>
    client.query(`UPDATE periodo_contabil SET status = 'FECHADO' WHERE competencia = $1`, [competencia]);

  async function isPending(promise: Promise<unknown>): Promise<boolean> {
    return Promise.race([promise.then(() => false, () => false), sleep(300, true)]);
  }

  it('recusa incluir, mover e apagar lançamento', async () => {
    await withApp(A, async (client) => {
      const id = randomUUID();
      const other = randomUUID();
      await client.query(INSERT, [id, A, '2026-02']);
      await client.query(INSERT, [other, A, '2026-03']);
      await close(client, '2026-02');

      await expect(client.query(INSERT, [randomUUID(), A, '2026-02'])).rejects.toThrow('PERIODO_FECHADO');
      const move = `UPDATE lancamento_teste SET competencia = $2 WHERE id = $1`;
      await expect(client.query(move, [id, '2026-03'])).rejects.toThrow('PERIODO_FECHADO');
      await expect(client.query(move, [other, '2026-02'])).rejects.toThrow('PERIODO_FECHADO');
      await expect(client.query(`DELETE FROM lancamento_teste WHERE id = $1`, [id])).rejects.toThrow(
        'PERIODO_FECHADO',
      );
    });
  });

  it('lançamento feito durante o fechamento espera e é recusado', async () => {
    const closer = await connectApp(A);
    const writer = await connectApp(A);
    try {
      await closer.query(`INSERT INTO periodo_contabil (empresa_id, competencia) VALUES ($1, '2026-04')`, [A]);
      await closer.query('BEGIN');
      await close(closer, '2026-04');

      const insert = writer.query(INSERT, [randomUUID(), A, '2026-04']);
      expect(await isPending(insert)).toBe(true);
      await closer.query('COMMIT');
      await expect(insert).rejects.toThrow('PERIODO_FECHADO');
    } finally {
      await Promise.all([closer.end(), writer.end()]);
    }
  });

  it('o fechamento espera o lançamento que já começou', async () => {
    const closer = await connectApp(A);
    const writer = await connectApp(A);
    try {
      await writer.query('BEGIN');
      await writer.query(INSERT, [randomUUID(), A, '2026-05']);
      await writer.query('COMMIT');

      await writer.query('BEGIN');
      await writer.query(INSERT, [randomUUID(), A, '2026-05']);
      const closing = close(closer, '2026-05');
      expect(await isPending(closing)).toBe(true);
      await writer.query('COMMIT');
      expect((await closing).rowCount).toBe(1);
    } finally {
      await Promise.all([closer.end(), writer.end()]);
    }
  });
});
