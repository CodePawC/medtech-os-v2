/**
 * negotiation 行映射（snake_case 原始行 → camelCase 领域行）。
 * 独立文件避免 repository.ts ↔ repository-write.ts 循环依赖（depcruise no-circular）。
 */
import type {
  LogRow,
  NegotiationRow,
  ParticipantRow,
  QuoteRow,
  RecordingRow,
  RoundRow,
  SignoffRow,
} from './types.js';

type Raw = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ''));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const num = (v: unknown): number => Number(v ?? 0);

export function mapNegotiation(r: Raw): NegotiationRow {
  return {
    id: String(r.id),
    title: String(r.title),
    description: String(r.description),
    status: r.status as NegotiationRow['status'],
    hostId: String(r.host_id),
    hostName: String(r.host_name),
    roundOpen: Boolean(r.round_open),
    currentRoundNo: num(r.current_round_no),
    pausedAt: isoOrNull(r.paused_at),
    endedAt: isoOrNull(r.ended_at),
    archivedAt: isoOrNull(r.archived_at),
    version: num(r.version),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapRound(r: Raw): RoundRow {
  return {
    id: num(r.id),
    negotiationId: String(r.negotiation_id),
    roundNo: num(r.round_no),
    status: r.status as RoundRow['status'],
    openedBy: r.opened_by ? String(r.opened_by) : null,
    openedByName: r.opened_by_name ? String(r.opened_by_name) : null,
    closedBy: r.closed_by ? String(r.closed_by) : null,
    closedByName: r.closed_by_name ? String(r.closed_by_name) : null,
    openedAt: iso(r.opened_at),
    closedAt: isoOrNull(r.closed_at),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapQuote(r: Raw): QuoteRow {
  return {
    id: String(r.id),
    negotiationId: String(r.negotiation_id),
    roundId: num(r.round_id),
    roundNo: num(r.round_no),
    supplierId: String(r.supplier_id),
    supplierName: String(r.supplier_name ?? ''),
    amount: String(r.amount),
    note: String(r.note),
    status: r.status as QuoteRow['status'],
    submittedBy: String(r.submitted_by),
    submittedByName: r.submitted_by_name ? String(r.submitted_by_name) : null,
    returnedBy: r.returned_by ? String(r.returned_by) : null,
    returnedByName: r.returned_by_name ? String(r.returned_by_name) : null,
    returnedReason: r.returned_reason ? String(r.returned_reason) : null,
    returnedAt: isoOrNull(r.returned_at),
    version: num(r.version),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapLog(r: Raw): LogRow {
  return {
    id: num(r.id),
    negotiationId: String(r.negotiation_id),
    visibility: r.visibility as LogRow['visibility'],
    action: String(r.action),
    actorId: r.actor_id ? String(r.actor_id) : null,
    actorName: String(r.actor_name),
    message: String(r.message),
    createdAt: iso(r.created_at),
  };
}

export function mapSignoff(r: Raw): SignoffRow {
  return {
    id: num(r.id),
    negotiationId: String(r.negotiation_id),
    signerId: String(r.signer_id),
    signerName: String(r.signer_name),
    decision: r.decision as SignoffRow['decision'],
    comment: String(r.comment),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapParticipant(r: Raw): ParticipantRow {
  return {
    id: num(r.id),
    negotiationId: String(r.negotiation_id),
    userId: String(r.user_id),
    displayName: String(r.display_name),
    role: r.role as ParticipantRow['role'],
    supplierId: r.supplier_id ? String(r.supplier_id) : null,
    supplierName: r.supplier_name ? String(r.supplier_name) : null,
    status: r.status as ParticipantRow['status'],
    micMuted: Boolean(r.mic_muted),
    cameraEnabled: Boolean(r.camera_enabled),
    admittedBy: r.admitted_by ? String(r.admitted_by) : null,
    checkedInAt: iso(r.checked_in_at),
    admittedAt: isoOrNull(r.admitted_at),
    version: num(r.version),
  };
}

export function mapRecording(r: Raw): RecordingRow {
  return {
    id: String(r.id),
    negotiationId: String(r.negotiation_id),
    egressId: String(r.egress_id ?? ''),
    status: r.status as RecordingRow['status'],
    startedBy: String(r.started_by),
    startedByName: r.started_by_name ? String(r.started_by_name) : null,
    startedAt: iso(r.started_at),
    endedAt: isoOrNull(r.ended_at),
    errorMessage: r.error_message ? String(r.error_message) : null,
    version: num(r.version),
  };
}

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

// ---- 读 ----

export interface ListNegotiationFilter {
  readonly q?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}
