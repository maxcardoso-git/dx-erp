import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    adminUrl: string;
    appUrl: string;
  }
}

const DATABASE = 'supply_test';
// Papel só dos testes, com as permissões de app_user: a senha do ambiente local não muda.
const LOGIN = 'app_user_test';

/** Cria um banco vazio, aplica as migrações e entrega um acesso com o papel da aplicação. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const serverUrl = process.env['TEST_DATABASE_ADMIN_URL'];
  if (!serverUrl) {
    throw new Error('Defina TEST_DATABASE_ADMIN_URL com um PostgreSQL 18 de teste');
  }
  const password = randomUUID();

  const drop = async (server: pg.Client): Promise<void> => {
    await server.query(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
    await server.query(`DROP ROLE IF EXISTS ${LOGIN}`);
  };

  const server = new pg.Client({ connectionString: serverUrl });
  await server.connect();
  await drop(server);
  await server.query(`CREATE DATABASE ${DATABASE}`);

  const adminUrl = new URL(serverUrl);
  adminUrl.pathname = `/${DATABASE}`;
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_MIGRATION_URL: adminUrl.href },
    stdio: 'inherit',
  });

  await server.query(`CREATE ROLE ${LOGIN} LOGIN PASSWORD '${password}' IN ROLE app_user`);
  const appUrl = new URL(adminUrl);
  appUrl.username = LOGIN;
  appUrl.password = password;

  project.provide('adminUrl', adminUrl.href);
  project.provide('appUrl', appUrl.href);

  return async () => {
    await drop(server);
    await server.end();
  };
}
