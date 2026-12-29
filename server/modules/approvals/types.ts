/** approvals 模块内部共享类型（打破 service ↔ commands 循环依赖；不含运行期逻辑）。 */
import type pg from 'pg';
import type { ApprovalAttachmentView, ApprovalView } from './schema.js';
import type { ApplicationRow, ApprovalAuditRow, AttachmentRow, DetailsRow } from './repository.js';

export type BroadcastFn = (event: { entity: string; id: string; version: number; type: string }) => void;

export interface CommandDeps {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface RequestCtx {
  readonly ip?: string;
  readonly requestId?: string;
  readonly idempotencyKey?: string;
}

export interface LoadedApproval {
  readonly app: ApplicationRow;
  readonly details: DetailsRow;
  readonly attachments: AttachmentRow[];
  readonly audits: ApprovalAuditRow[];
}

export interface CommandOutcome {
  readonly approval: ApprovalView;
  readonly replayed: boolean;
  readonly attachmentId?: string;
}

export interface AttachOutcome extends CommandOutcome {
  readonly attachment: ApprovalAttachmentView;
}

export interface CommandResultRef {
  readonly id: string;
  readonly replayed: boolean;
  readonly attachmentId?: string;
}
