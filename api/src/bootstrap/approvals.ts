import { createNoticeJob } from '../modules/approvals/adapters/outbound/notice-job.js';
import {
  createApprovalGate,
  createApprovalStore,
  DEADLINE_JOB,
  NOTICE_JOB,
  type DeadlinePayload,
} from '../modules/approvals/adapters/outbound/prisma-approval-store.js';
import { ApprovalRequests } from '../modules/approvals/application/approval-requests.js';
import { ApprovalRules } from '../modules/approvals/application/approval-rules.js';
import type { ApprovalGate } from '../modules/approvals/application/ports/approvals.js';
import { approverDirectory } from '../modules/identity/adapters/outbound/approver-directory.js';
import type { createPrismaClient, Transaction } from '../shared/infrastructure/database.js';
import type { Mailer } from '../shared/infrastructure/mailer.js';
import type { JobHandler } from '../shared/infrastructure/queue.js';
import type { ApprovalServices } from './app.js';

export interface ApprovalOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  mailer: Mailer;
  appUrl: string;
  now?: () => Date;
}

/** `gate` é para os módulos donos dos documentos: contratos, títulos, lotes e previsões. */
export function composeApprovals({ prisma, mailer, appUrl, now = () => new Date() }: ApprovalOptions): {
  services: ApprovalServices;
  gate: ApprovalGate<Transaction>;
  jobs: Record<string, JobHandler>;
} {
  const store = createApprovalStore(prisma, approverDirectory);
  const requests = new ApprovalRequests(store, now);
  return {
    services: { approvalRules: new ApprovalRules(store), approvalRequests: requests },
    gate: createApprovalGate(approverDirectory, now),
    jobs: {
      [DEADLINE_JOB]: async ({ empresaId, payload }) => {
        const { solicitacaoId, expiraEm } = payload as unknown as DeadlinePayload;
        await requests.checkDeadline(empresaId, solicitacaoId, expiraEm);
      },
      [NOTICE_JOB]: createNoticeJob({ prisma, mailer, directory: approverDirectory, appUrl }),
    },
  };
}
