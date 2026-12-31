import {
  createPasswordHasher,
  createTokenIssuer,
  totp,
} from '../modules/identity/adapters/outbound/credentials.js';
import { createInviteJob } from '../modules/identity/adapters/outbound/invite-job.js';
import { createAuditReader } from '../modules/identity/adapters/outbound/prisma-audit-reader.js';
import { createIdentityStore, INVITE_JOB } from '../modules/identity/adapters/outbound/prisma-identity-store.js';
import { AuditTrail } from '../modules/identity/application/audit-trail.js';
import { Authentication } from '../modules/identity/application/authentication.js';
import { UserAdministration } from '../modules/identity/application/user-administration.js';
import type { createPrismaClient } from '../shared/infrastructure/database.js';
import type { Mailer } from '../shared/infrastructure/mailer.js';
import type { JobHandler } from '../shared/infrastructure/queue.js';
import { createSecrets } from '../shared/infrastructure/secrets.js';
import type { IdentityServices } from './app.js';

export interface IdentityOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  mailer: Mailer;
  masterKey: Buffer;
  appUrl: string;
  now?: () => Date;
}

export function composeIdentity({
  prisma,
  mailer,
  masterKey,
  appUrl,
  now = () => new Date(),
}: IdentityOptions): IdentityServices & { jobs: Record<string, JobHandler> } {
  const store = createIdentityStore(prisma);
  const secrets = createSecrets(masterKey);
  return {
    authentication: new Authentication({
      store,
      passwords: createPasswordHasher(),
      tokens: createTokenIssuer(masterKey),
      totp,
      secrets,
      now,
    }),
    administration: new UserAdministration(store, now),
    audit: new AuditTrail(createAuditReader(prisma)),
    jobs: { [INVITE_JOB]: createInviteJob({ prisma, mailer, secrets, appUrl }) },
  };
}
