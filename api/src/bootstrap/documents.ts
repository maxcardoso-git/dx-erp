import { createFileStore, createScanJob, SCAN_JOB } from '../modules/documents/adapters/outbound/prisma-file-store.js';
import { FileStorage } from '../modules/documents/application/file-storage.js';
import type { VirusScanner } from '../modules/documents/application/ports/documents.js';
import type { createPrismaClient } from '../shared/infrastructure/database.js';
import type { JobHandler } from '../shared/infrastructure/queue.js';
import { createSigner } from '../shared/infrastructure/secrets.js';
import type { DocumentServices } from './app.js';

export interface DocumentOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  masterKey: Buffer;
  scan: VirusScanner;
  now?: () => Date;
}

export function composeDocuments({ prisma, masterKey, scan, now = () => new Date() }: DocumentOptions): {
  services: DocumentServices;
  jobs: Record<string, JobHandler>;
} {
  return {
    services: { files: new FileStorage(createFileStore(prisma), createSigner(masterKey, 'arquivo'), now) },
    jobs: { [SCAN_JOB]: createScanJob(prisma, scan) },
  };
}
