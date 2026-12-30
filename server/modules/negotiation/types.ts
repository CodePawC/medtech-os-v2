/**
 * negotiation 模块内部共享类型（打破 service ↔ commands ↔ routes 循环依赖；不含运行期逻辑）。
 */
import type pg from 'pg';
import type { NegotiationStatus, RoundStatus, QuoteStatus, LogVisibility, SignOffDecision, ParticipantRole, ParticipantStatus, RecordingStatus } from './constants.js';

export type BroadcastFn = (event: { entity: string; id: string; version: number; type: string }) => void;

export interface CommandDeps {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface RequestCtx {
  readonly ip?: string;
  readonly requestId?: string;
  readonly idempotencyKey?: string;
  readonly actorUserId: string;
  readonly actorName: string;
  readonly actorRole: string;
  readonly actorSupplierId?: string | null;
  readonly actorPermissions: readonly string[];
}

export interface CommandResultRef {
  readonly id: string;
  readonly replayed: boolean;
}

export interface NegotiationRow {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: NegotiationStatus;
  readonly hostId: string;
  readonly hostName: string;
  readonly roundOpen: boolean;
  readonly currentRoundNo: number;
  readonly pausedAt: string | null;
  readonly endedAt: string | null;
  readonly archivedAt: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RoundRow {
  readonly id: number;
  readonly negotiationId: string;
  readonly roundNo: number;
  readonly status: RoundStatus;
  readonly openedBy: string | null;
  readonly openedByName: string | null;
  readonly closedBy: string | null;
  readonly closedByName: string | null;
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QuoteRow {
  readonly id: string;
  readonly negotiationId: string;
  readonly roundId: number;
  readonly roundNo: number;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly amount: string;
  readonly note: string;
  readonly status: QuoteStatus;
  readonly submittedBy: string;
  readonly submittedByName: string | null;
  readonly returnedBy: string | null;
  readonly returnedByName: string | null;
  readonly returnedReason: string | null;
  readonly returnedAt: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LogRow {
  readonly id: number;
  readonly negotiationId: string;
  readonly visibility: LogVisibility;
  readonly action: string;
  readonly actorId: string | null;
  readonly actorName: string;
  readonly message: string;
  readonly createdAt: string;
}

export interface SignoffRow {
  readonly id: number;
  readonly negotiationId: string;
  readonly signerId: string;
  readonly signerName: string;
  readonly decision: SignOffDecision;
  readonly comment: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ParticipantRow {
  readonly id: number;
  readonly negotiationId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly role: ParticipantRole;
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly status: ParticipantStatus;
  readonly micMuted: boolean;
  readonly cameraEnabled: boolean;
  readonly admittedBy: string | null;
  readonly checkedInAt: string;
  readonly admittedAt: string | null;
  readonly version: number;
}

export interface RecordingRow {
  readonly id: string;
  readonly negotiationId: string;
  readonly egressId: string;
  readonly status: RecordingStatus;
  readonly startedBy: string;
  readonly startedByName: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly errorMessage: string | null;
  readonly version: number;
}

export interface SupplierOptionRow {
  readonly id: string;
  readonly name: string;
  readonly code: string;
}

export interface NegotiationListFilter {
  readonly q?: string;
  readonly status?: NegotiationStatus;
  readonly page: number;
  readonly pageSize: number;
}

export interface NegotiationListResult {
  readonly items: readonly NegotiationRow[];
  readonly total: number;
}

/** tx.lockById 返回的原始行（snake_case，供写命令使用）。 */
export interface QuoteRaw {
  id: string;
  negotiation_id: string;
  status: string;
  version: number;
  [key: string]: unknown;
}
export interface RecordingRaw {
  id: string;
  negotiation_id: string;
  egress_id: string;
  status: string;
  version: number;
  [key: string]: unknown;
}
export interface ParticipantRaw {
  id: string;
  negotiation_id: string;
  user_id: string;
  status: string;
  version: number;
  [key: string]: unknown;
}

export type Db = import('pg').Pool | import('pg').PoolClient;

export interface NegotiationDetailAggregate {
  readonly negotiation: NegotiationRow;
  readonly rounds: readonly RoundRow[];
  readonly quotes: readonly QuoteRow[];
  readonly logs: readonly LogRow[];
  readonly signoffs: readonly SignoffRow[];
  readonly participants: readonly ParticipantRow[];
  readonly recordings: readonly RecordingRow[];
}
