// Cria uma empresa e convida o primeiro administrador. O e-mail sai pela fila do Backend.
import { z } from 'zod';
import { createPrismaClient } from '../shared/infrastructure/database.js';
import { createCompany, TAX_REGIMES } from './company.js';
import { readEnv } from './config.js';

const input = readEnv(
  z.object({
    DATABASE_MIGRATION_URL: z.string().min(1),
    EMPRESA_RAZAO_SOCIAL: z.string().trim().min(2),
    EMPRESA_CNPJ: z.string().regex(/^\d{14}$/),
    EMPRESA_REGIME: z.enum(TAX_REGIMES),
    ALCADA_PROVISORIA: z.enum(['sim', 'nao']).default('nao'),
    ADMIN_NOME: z.string().trim().min(2),
    ADMIN_EMAIL: z.email(),
  }),
  process.env,
);

const prisma = createPrismaClient(input.DATABASE_MIGRATION_URL, 1);
try {
  const empresaId = await createCompany(prisma, {
    razaoSocial: input.EMPRESA_RAZAO_SOCIAL,
    cnpj: input.EMPRESA_CNPJ,
    regimeTributario: input.EMPRESA_REGIME,
    alcadaProvisoria: input.ALCADA_PROVISORIA === 'sim',
    admin: { nome: input.ADMIN_NOME, email: input.ADMIN_EMAIL },
  });
  console.log(`Empresa ${empresaId} criada. O convite do administrador está na fila de envio.`);
} finally {
  await prisma.$disconnect();
}
