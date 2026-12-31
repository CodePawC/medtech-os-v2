/**
 * negotiation repository writes (runCommand tx.client + webhook callback).
 * All SQL for the negotiation module lives in repository.ts and this file.
 */
import type pg from 'pg';
import type { RoundRow } from './types.js';
import { mapRound } from './repository-mappers.js';
type Raw = Record<string, unknown>;
export interface InsertNegotiationInput {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly hostId: string;
  readonly hostName: string;
}

export async function insertNegotiation(client: pg.PoolClient, i: InsertNegotiationInput): Promise<void> {
  await client.query(
    `INSERT INTO negotiations (id, title, description, status, host_id, host_name, round_open, current_round_no, version)
     VALUES ($1, $2, $3, 'draft', $4, $5, false, 0, 1)`,
    [i.id, i.title, i.description, i.hostId, i.hostName],
  );
}

export function negotiationFieldsSet(f: { title: string; description: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `title = $${s}, description = $${s + 1}`, params: [f.title, f.description] };
}

export function statusFieldsSet(f: { status: string; roundOpen: boolean; currentRoundNo?: number; pausedAt?: string | null; endedAt?: string | null; archivedAt?: string | null }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  const parts = [`status = $${s}`, `round_open = $${s + 1}::boolean`];
  const params: unknown[] = [f.status, f.roundOpen];
  if (f.currentRoundNo !== undefined) { parts.push(`current_round_no = $${s + params.length}::integer`); params.push(f.currentRoundNo); }
  if (f.pausedAt !== undefined) { parts.push(`paused_at = $${s + params.length}::timestamptz`); params.push(f.pausedAt); }
  if (f.endedAt !== undefined) { parts.push(`ended_at = $${s + params.length}::timestamptz`); params.push(f.endedAt); }
  if (f.archivedAt !== undefined) { parts.push(`archived_at = $${s + params.length}::timestamptz`); params.push(f.archivedAt); }
  return { setSql: parts.join(', '), params };
}

export async function insertRound(client: pg.PoolClient, i: { negotiationId: string; roundNo: number; openedBy: string }): Promise<RoundRow> {
  const res = await client.query<Raw>(
    `INSERT INTO negotiation_rounds (negotiation_id, round_no, status, opened_by)
     VALUES ($1, $2, 'open', $3)
     RETURNING *`,
    [i.negotiationId, i.roundNo, i.openedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertRound returned no row');
  return mapRound(row);
}

export function closeRoundSet(f: { closedBy: string; closedAt: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `status = 'closed', closed_by = $${s}, closed_at = $${s + 1}::timestamptz`, params: [f.closedBy, f.closedAt] };
}

export async function closeRoundById(client: pg.PoolClient, roundId: number, closedBy: string, closedAt: string): Promise<void> {
  await client.query(
    `UPDATE negotiation_rounds SET status = 'closed', closed_by = $2, closed_at = $3::timestamptz, updated_at = now()
      WHERE id = $1 AND status = 'open'`,
    [roundId, closedBy, closedAt],
  );
}

export interface InsertQuoteInput {
  readonly id: string;
  readonly negotiationId: string;
  readonly roundId: number;
  readonly supplierId: string;
  readonly amount: string;
  readonly note: string;
  readonly submittedBy: string;
}

export async function insertQuote(client: pg.PoolClient, i: InsertQuoteInput): Promise<void> {
  await client.query(
    `INSERT INTO negotiation_quotes (id, negotiation_id, round_id, supplier_id, amount, note, status, submitted_by, version)
     VALUES ($1, $2, $3, $4, $5::numeric, $6, 'submitted', $7, 1)`,
    [i.id, i.negotiationId, i.roundId, i.supplierId, i.amount, i.note, i.submittedBy],
  );
}

export function returnQuoteFieldsSet(f: { returnedBy: string; returnedReason: string; returnedAt: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'returned', returned_by = $${s}, returned_reason = $${s + 1}, returned_at = $${s + 2}::timestamptz`,
    params: [f.returnedBy, f.returnedReason, f.returnedAt],
  };
}

export async function insertLog(client: pg.PoolClient, i: { negotiationId: string; visibility: string; action: string; actorId: string; actorName: string; message: string }): Promise<void> {
  await client.query(
    `INSERT INTO negotiation_logs (negotiation_id, visibility, action, actor_id, actor_name, message)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [i.negotiationId, i.visibility, i.action, i.actorId, i.actorName, i.message],
  );
}

export async function insertSignoff(client: pg.PoolClient, i: { negotiationId: string; signerId: string; signerName: string; decision: string; comment: string }): Promise<void> {
  await client.query(
    `INSERT INTO negotiation_signoffs (negotiation_id, signer_id, signer_name, decision, comment)
     VALUES ($1, $2, $3, $4, $5)`,
    [i.negotiationId, i.signerId, i.signerName, i.decision, i.comment],
  );
}

export async function updateSignoff(client: pg.PoolClient, negotiationId: string, signerId: string, decision: string, comment: string): Promise<void> {
  await client.query(
    `UPDATE negotiation_signoffs SET decision = $3, comment = $4, updated_at = now()
      WHERE negotiation_id = $1 AND signer_id = $2`,
    [negotiationId, signerId, decision, comment],
  );
}

export interface InsertParticipantInput {
  readonly negotiationId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly role: string;
  readonly supplierId: string | null;
  readonly status: string;
  /** 准入人（status='admitted' 时写入；满足 admitted_consistency 与 admitted_by 外键）。 */
  readonly admittedBy?: string | null;
  /** 准入时间（status='admitted' 时必须非空，否则违反 negotiation_participants_admitted_consistency）。 */
  readonly admittedAt?: string | null;
}

export async function insertParticipant(client: pg.PoolClient, i: InsertParticipantInput): Promise<void> {
  // 兜底：admitted 行必须有 admitted_at（CHECK negotiation_participants_admitted_consistency），调用方未显式传入时以当前时间补齐。
  const admittedAt = i.admittedAt ?? (i.status === 'admitted' ? new Date().toISOString() : null);
  await client.query(
    `INSERT INTO negotiation_participants (negotiation_id, user_id, display_name, role, supplier_id, status, admitted_by, admitted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)`,
    [i.negotiationId, i.userId, i.displayName, i.role, i.supplierId, i.status, i.admittedBy ?? null, admittedAt],
  );
}

export function participantFieldsSet(f: { status?: string; micMuted?: boolean; cameraEnabled?: boolean; admittedBy?: string | null; admittedAt?: string | null }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  const parts: string[] = [];
  const params: unknown[] = [];
  if (f.status !== undefined) { parts.push(`status = $${s + params.length}`); params.push(f.status); }
  if (f.micMuted !== undefined) { parts.push(`mic_muted = $${s + params.length}::boolean`); params.push(f.micMuted); }
  if (f.cameraEnabled !== undefined) { parts.push(`camera_enabled = $${s + params.length}::boolean`); params.push(f.cameraEnabled); }
  if (f.admittedBy !== undefined) { parts.push(`admitted_by = $${s + params.length}`); params.push(f.admittedBy); }
  if (f.admittedAt !== undefined) { parts.push(`admitted_at = $${s + params.length}::timestamptz`); params.push(f.admittedAt); }
  if (parts.length === 0) parts.push(`status = $${s}`);
  return { setSql: parts.join(', '), params };
}

export async function insertRecording(client: pg.PoolClient, i: { id: string; negotiationId: string; egressId: string; status: string; startedBy: string }): Promise<void> {
  await client.query(
    `INSERT INTO negotiation_recordings (id, negotiation_id, egress_id, status, started_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [i.id, i.negotiationId, i.egressId, i.status, i.startedBy],
  );
}

export function recordingFieldsSet(f: { status: string; egressId?: string; endedAt?: string | null; errorMessage?: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  const parts = [`status = $${s}`];
  const params: unknown[] = [f.status];
  if (f.egressId !== undefined) { parts.push(`egress_id = $${s + params.length}`); params.push(f.egressId); }
  if (f.endedAt !== undefined) { parts.push(`ended_at = $${s + params.length}::timestamptz`); params.push(f.endedAt); }
  if (f.errorMessage !== undefined) { parts.push(`error_message = $${s + params.length}`); params.push(f.errorMessage); }
  return { setSql: parts.join(', '), params };
}

export async function updateRecordingByEgressId(client: pg.PoolClient, egressId: string, f: { status: string; endedAt?: string | null; errorMessage?: string }): Promise<void> {
  await client.query(
    `UPDATE negotiation_recordings
        SET status = $2,
            ended_at = COALESCE($3::timestamptz, ended_at),
            error_message = COALESCE($4, error_message),
            updated_at = now(),
            version = version + 1
      WHERE egress_id = $1`,
    [egressId, f.status, f.endedAt ?? null, f.errorMessage ?? null],
  );
}

