/**
 * terminals 变动单数据访问：terminal_changes（TEC-）。
 * 写函数（insert/update 决定字段/设备变更/设备履历）首参为 pg.PoolClient；读函数接受 Pool | PoolClient。
 */
import type pg from 'pg';
import { escapeLike, type Db } from './repository-kit.js';

export interface TerminalChangeRow {
  id: string;
  device_id: string;
  device_asset_code?: string | null;
  device_name?: string | null;
  change_type: string;
  from_department_id: string | null;
  from_department_name?: string | null;
  to_department_id: string | null;
  to_department_name?: string | null;
  from_staff_id: string | null;
  from_staff_name?: string | null;
  to_staff_id: string | null;
  to_staff_name?: string | null;
  reason: string;
  status: string;
  requested_by: string;
  requested_by_name?: string | null;
  decided_by: string | null;
  decided_by_name?: string | null;
  decided_at: Date | null;
  decision_comment: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const CHANGE_SELECT = `
  SELECT ch.id, ch.device_id, t.asset_code AS device_asset_code, t.name AS device_name,
         ch.change_type, ch.from_department_id, fd.name AS from_department_name,
         ch.to_department_id, td.name AS to_department_name,
         ch.from_staff_id, fst.name AS from_staff_name, ch.to_staff_id, tst.name AS to_staff_name,
         ch.reason, ch.status, ch.requested_by, ru.display_name AS requested_by_name,
         ch.decided_by, du.display_name AS decided_by_name, ch.decided_at, ch.decision_comment,
         ch.version, ch.created_at, ch.updated_at
    FROM terminal_changes ch
    JOIN terminal_devices t ON t.id = ch.device_id
    LEFT JOIN departments fd ON fd.id = ch.from_department_id
    LEFT JOIN departments td ON td.id = ch.to_department_id
    LEFT JOIN staff fst ON fst.id = ch.from_staff_id
    LEFT JOIN staff tst ON tst.id = ch.to_staff_id
    LEFT JOIN users ru ON ru.id = ch.requested_by
    LEFT JOIN users du ON du.id = ch.decided_by`;

export interface ChangeListFilter {
  readonly q?: string;
  readonly changeType?: string;
  readonly status?: string;
  readonly deviceId?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listChanges(db: Db, f: ChangeListFilter): Promise<{ rows: TerminalChangeRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.changeType !== undefined) add('ch.change_type = ?', f.changeType);
  if (f.status !== undefined) add('ch.status = ?', f.status);
  if (f.deviceId !== undefined) add('ch.device_id = ?', f.deviceId);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(t.asset_code ILIKE $${idx} OR t.name ILIKE $${idx} OR ch.reason ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM terminal_changes ch JOIN terminal_devices t ON t.id = ch.device_id ${clause}`, params);
  const res = await db.query<TerminalChangeRow>(
    `${CHANGE_SELECT} ${clause} ORDER BY ch.created_at DESC, ch.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findChangeById(db: Db, id: string): Promise<TerminalChangeRow | undefined> {
  const res = await db.query<TerminalChangeRow>(`${CHANGE_SELECT} WHERE ch.id = $1`, [id]);
  return res.rows[0];
}

export interface InsertChangeInput {
  readonly id: string;
  readonly deviceId: string;
  readonly changeType: string;
  readonly fromDepartmentId: string | null;
  readonly toDepartmentId: string | null;
  readonly fromStaffId: string | null;
  readonly toStaffId: string | null;
  readonly reason: string;
  readonly requestedBy: string;
}

export async function insertChange(client: pg.PoolClient, i: InsertChangeInput): Promise<TerminalChangeRow> {
  const res = await client.query<TerminalChangeRow>(
    `INSERT INTO terminal_changes
       (id, device_id, change_type, from_department_id, to_department_id, from_staff_id, to_staff_id, reason, status, requested_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9, 1)
     RETURNING id, device_id, change_type, from_department_id, to_department_id, from_staff_id, to_staff_id,
               reason, status, requested_by, decided_by, decided_at, decision_comment, version, created_at, updated_at`,
    [i.id, i.deviceId, i.changeType, i.fromDepartmentId, i.toDepartmentId, i.fromStaffId, i.toStaffId, i.reason, i.requestedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertChange returned no row');
  return row;
}

/** 决定字段 UPDATE 片段（配合 tx.updateWithVersion；$3 起）：status/decided_by/decided_at/decision_comment。
 * decided_at 用数据库时间 GREATEST(now(), created_at) 以满足 CHECK decided_after_created（避免应用/数据库时钟偏差）。 */
export function changeDecisionSet(
  status: string,
  decidedBy: string | null,
  decisionComment: string,
  startIndex = 3,
): { setSql: string; params: unknown[] } {
  return {
    setSql: `status = $${startIndex}, decided_by = $${startIndex + 1}, decided_at = GREATEST(now(), created_at), decision_comment = $${startIndex + 2}`,
    params: [status, decidedBy, decisionComment],
  };
}

/** 变动单取消（不改 decided_by，仅置 status=cancelled 与 decision_comment；保留原 decided_at 为 NULL）。 */
export function changeCancelSet(decisionComment: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return {
    setSql: `status = 'cancelled', decision_comment = $${startIndex}`,
    params: [decisionComment],
  };
}
