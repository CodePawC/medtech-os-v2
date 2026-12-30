/**
 * negotiation 数据访问层：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 7 张表：negotiations / negotiation_rounds / negotiation_quotes / negotiation_logs /
 *   negotiation_signoffs / negotiation_participants / negotiation_recordings。
 * 只读函数接受 pg.Pool；事务内读写接受 pg.PoolClient（runCommand tx.client）。
 */
import type pg from 'pg';
import type {
  LogRow,
  NegotiationRow,
  ParticipantRow,
  QuoteRow,
  RecordingRow,
  RoundRow,
  SignoffRow,
  SupplierOptionRow,
} from './types.js';

export type Db = pg.Pool | pg.PoolClient;

import {
  mapLog,
  mapNegotiation,
  mapParticipant,
  mapQuote,
  mapRecording,
  mapRound,
  mapSignoff,
} from './repository-mappers.js';

export { mapRound } from './repository-mappers.js';

type Raw = Record<string, unknown>;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

export interface ListNegotiationFilter {
  readonly q?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listNegotiations(db: Db, f: ListNegotiationFilter): Promise<{ rows: NegotiationRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.status !== undefined) {
    params.push(f.status);
    where.push(`status = $${params.length}`);
  }
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(id ILIKE $${idx} OR title ILIKE $${idx} OR description ILIKE $${idx} OR host_name ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM negotiations ${clause}`, params);
  const res = await db.query<Raw>(
    `SELECT * FROM negotiations ${clause} ORDER BY updated_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows.map(mapNegotiation), total: Number(total.rows[0]?.c ?? 0) };
}

export async function findNegotiationById(db: Db, id: string): Promise<NegotiationRow | undefined> {
  const res = await db.query<Raw>('SELECT * FROM negotiations WHERE id = $1', [id]);
  return res.rows[0] ? mapNegotiation(res.rows[0]) : undefined;
}

export async function listRounds(db: Db, negotiationId: string): Promise<RoundRow[]> {
  const res = await db.query<Raw>(
    `SELECT r.*, ou.display_name AS opened_by_name, cu.display_name AS closed_by_name
       FROM negotiation_rounds r
       LEFT JOIN users ou ON ou.id = r.opened_by
       LEFT JOIN users cu ON cu.id = r.closed_by
      WHERE r.negotiation_id = $1 ORDER BY r.round_no ASC`,
    [negotiationId],
  );
  return res.rows.map(mapRound);
}

export async function findOpenRound(db: Db, negotiationId: string): Promise<RoundRow | undefined> {
  const res = await db.query<Raw>(
    `SELECT r.*, ou.display_name AS opened_by_name, cu.display_name AS closed_by_name
       FROM negotiation_rounds r
       LEFT JOIN users ou ON ou.id = r.opened_by
       LEFT JOIN users cu ON cu.id = r.closed_by
      WHERE r.negotiation_id = $1 AND r.status = 'open' ORDER BY r.round_no DESC LIMIT 1`,
    [negotiationId],
  );
  return res.rows[0] ? mapRound(res.rows[0]) : undefined;
}

export async function listQuotes(db: Db, negotiationId: string, supplierId?: string): Promise<QuoteRow[]> {
  const params: unknown[] = [negotiationId];
  let extra = '';
  if (supplierId !== undefined) {
    params.push(supplierId);
    extra = ' AND q.supplier_id = $2';
  }
  const res = await db.query<Raw>(
    `SELECT q.*, r.round_no, s.name AS supplier_name,
            su.display_name AS submitted_by_name, ru.display_name AS returned_by_name
       FROM negotiation_quotes q
       JOIN negotiation_rounds r ON r.id = q.round_id
       JOIN suppliers s ON s.id = q.supplier_id
       LEFT JOIN users su ON su.id = q.submitted_by
       LEFT JOIN users ru ON ru.id = q.returned_by
      WHERE q.negotiation_id = $1${extra}
      ORDER BY q.created_at DESC, q.id DESC`,
    params,
  );
  return res.rows.map(mapQuote);
}

export async function findQuoteById(db: Db, negotiationId: string, quoteId: string): Promise<QuoteRow | undefined> {
  const res = await db.query<Raw>(
    `SELECT q.*, r.round_no, s.name AS supplier_name,
            su.display_name AS submitted_by_name, ru.display_name AS returned_by_name
       FROM negotiation_quotes q
       JOIN negotiation_rounds r ON r.id = q.round_id
       JOIN suppliers s ON s.id = q.supplier_id
       LEFT JOIN users su ON su.id = q.submitted_by
       LEFT JOIN users ru ON ru.id = q.returned_by
      WHERE q.negotiation_id = $1 AND q.id = $2`,
    [negotiationId, quoteId],
  );
  return res.rows[0] ? mapQuote(res.rows[0]) : undefined;
}

export async function listLogs(db: Db, negotiationId: string, includeInternal: boolean): Promise<LogRow[]> {
  const extra = includeInternal ? '' : " AND visibility = 'public'";
  const res = await db.query<Raw>(
    `SELECT * FROM negotiation_logs WHERE negotiation_id = $1${extra} ORDER BY created_at ASC, id ASC`,
    [negotiationId],
  );
  return res.rows.map(mapLog);
}

export async function listSignoffs(db: Db, negotiationId: string): Promise<SignoffRow[]> {
  const res = await db.query<Raw>(
    'SELECT * FROM negotiation_signoffs WHERE negotiation_id = $1 ORDER BY created_at ASC, id ASC',
    [negotiationId],
  );
  return res.rows.map(mapSignoff);
}

export async function listParticipants(db: Db, negotiationId: string): Promise<ParticipantRow[]> {
  const res = await db.query<Raw>(
    `SELECT p.*, s.name AS supplier_name
       FROM negotiation_participants p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.negotiation_id = $1 ORDER BY p.id ASC`,
    [negotiationId],
  );
  return res.rows.map(mapParticipant);
}

export async function findParticipant(db: Db, negotiationId: string, userId: string): Promise<ParticipantRow | undefined> {
  const res = await db.query<Raw>(
    `SELECT p.*, s.name AS supplier_name
       FROM negotiation_participants p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.negotiation_id = $1 AND p.user_id = $2`,
    [negotiationId, userId],
  );
  return res.rows[0] ? mapParticipant(res.rows[0]) : undefined;
}

export async function listRecordings(db: Db, negotiationId: string): Promise<RecordingRow[]> {
  const res = await db.query<Raw>(
    `SELECT rec.*, u.display_name AS started_by_name
       FROM negotiation_recordings rec
       LEFT JOIN users u ON u.id = rec.started_by
      WHERE rec.negotiation_id = $1 ORDER BY rec.started_at DESC, rec.id DESC`,
    [negotiationId],
  );
  return res.rows.map(mapRecording);
}

export async function findRecordingById(db: Db, negotiationId: string, recordingId: string): Promise<RecordingRow | undefined> {
  const res = await db.query<Raw>(
    `SELECT rec.*, u.display_name AS started_by_name
       FROM negotiation_recordings rec
       LEFT JOIN users u ON u.id = rec.started_by
      WHERE rec.negotiation_id = $1 AND rec.id = $2`,
    [negotiationId, recordingId],
  );
  return res.rows[0] ? mapRecording(res.rows[0]) : undefined;
}

export async function listSupplierOptions(db: Db): Promise<SupplierOptionRow[]> {
  const res = await db.query<SupplierOptionRow>(
    'SELECT id, name, code FROM suppliers WHERE is_active = true ORDER BY name ASC, id ASC',
  );
  return res.rows;
}

export async function findSupplierById(db: Db, id: string): Promise<SupplierOptionRow | undefined> {
  const res = await db.query<SupplierOptionRow>(
    'SELECT id, name, code FROM suppliers WHERE id = $1 AND is_active = true',
    [id],
  );
  return res.rows[0];
}

/** 查询用户是否可绑定供应商身份（通过 user_roles 判断 admin/engineer 不自动绑定；仅由参与者登记显式指定）。 */
export async function findActiveUserById(db: Db, id: string): Promise<{ id: string; name: string } | undefined> {
  const res = await db.query<{ id: string; name: string }>(
    'SELECT id, display_name AS name FROM users WHERE id = $1 AND is_active = true',
    [id],
  );
  return res.rows[0];
}


export type { QuoteRaw, RecordingRaw, ParticipantRaw } from './types.js';
export * from './repository-write.js';
