import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Gerar o cliente não precisa de banco; migrar sem o endereço falha no próprio Prisma.
  datasource: { url: process.env['DATABASE_MIGRATION_URL'] ?? '' },
});
