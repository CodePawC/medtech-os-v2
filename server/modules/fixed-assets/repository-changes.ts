/**
 * fixed-assets 数据访问层（固定资产变更申请 finance_fixed_asset_changes）。SQL 仅出现在 repository*.ts。
 */
import type pg from 'pg';
import type { Db } from './repository-cards.js';

export interface ChangeRow {
  id: string;
  asset_id: string;
  asset_card_no?: string | null;
  asset_name?: string | null;
  target_asset_id: string | null;
  target_card_no?: string | null;
  target_name?: string | null;
  change_type: string;
  from_department: string;
  to_department: string;
  from_person: string;
  to_person: string;
  amount: string;
  allocated_amount: string;
  allocation_ratio: string;
  reason: string;
  status: string;
  requested_by: string;
  requested_by_name?: string;
  decided_by: string | null;
  decided_by_name?: string | null;
  decided_at: Date | null;
  decision_comment: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const CHANGE_SELECT = `
  SELECT c.id, c.asset_id, a.card_no AS asset_card_no, a.name AS asset_name, c.target_asset_id,
         t.card_no AS target_card_no, t.name AS target_name, c.change_type, c.from_department, c.to_department,
         c.from_person, c.to_person, c.amount::text AS amount, c.allocated_amount::text AS allocated_amount,
         c.allocation_ratio::text AS allocation_ratio, c.reason, c.status, c.requested_by,
         ru.display_name AS requested_by_name, c.decided_by, du.display_name AS decided_by_name, c.decided_at,
         c.decision_comment, c.version, c.created_at, c.updated_at
    FROM finance_fixed_asset_changes c
    JOIN finance_fixed_assets a ON a.id = c.asset_id
    LEFT JOIN finance_fixed_assets t ON t.id = c.target_asset_id
    JOIN users ru ON ru.id = c.requested_by
    LEFT JOIN users du ON du.id = c.decided_by`;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

function whereBuilder(): { where: string[]; params: unknown[]; add: (sql: string, value: unknown) => void; like: (sql: string, q: string) => void } {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  const like = (sql: string, q: string): void => {
    params.push(`%${escapeLike(q)}%`);
    const idx = params.length;
    where.push(sql.replace(/\?/g, `$${idx}`));
  };
  return { where, params, add, like };
}

export interface ListChangesFilter {
  readonly q?: string;
  readonly assetId?: string;
  readonly changeType?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listChanges(db: Db, f: ListChangesFilter): Promise<{ rows: ChangeRow[]; total: number }> {
  const b = whereBuilder();
  if (f.assetId !== undefined) b.add('c.asset_id = ?', f.assetId);
  if (f.changeType !== undefined) b.add('c.change_type = ?', f.changeType);
  if (f.status !== undefined) b.add('c.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(a.card_no ILIKE ? OR a.name ILIKE ? OR c.reason ILIKE ? OR c.to_department ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_asset_changes c JOIN finance_fixed_assets a ON a.id = c.asset_id ${clause}`, b.params);
  const res = await db.query<ChangeRow>(
    `${CHANGE_SELECT} ${clause} ORDER BY c.created_at DESC, c.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findChangeById(db: Db, id: string): Promise<ChangeRow | undefined> {
  const res = await db.query<ChangeRow>(`${CHANGE_SELECT} WHERE c.id = $1`, [id]);
  return res.rows[0];
}

export async function listChangesByAsset(db: Db, assetId: string, limit = 50): Promise<ChangeRow[]> {
  const res = await db.query<ChangeRow>(`${CHANGE_SELECT} WHERE c.asset_id = $1 ORDER BY c.created_at DESC, c.id DESC LIMIT $2`, [assetId, limit]);
  return res.rows;
}

export interface InsertChangeInput {
  readonly id: string;
  readonly assetId: string;
  readonly targetAssetId: string | null;
  readonly changeType: string;
  readonly fromDepartment: string;
  readonly toDepartment: string;
  readonly fromPerson: string;
  readonly toPerson: string;
  readonly amount: string;
  readonly allocatedAmount?: string;
  readonly allocationRatio?: string;
  readonly reason: string;
  readonly requestedBy: string;
}

export async function insertChange(client: pg.PoolClient, i: InsertChangeInput): Promise<ChangeRow> {
  const res = await client.query<ChangeRow>(
    `INSERT INTO finance_fixed_asset_changes
       (id, asset_id, target_asset_id, change_type, from_department, to_department, from_person, to_person, amount,
        allocated_amount, allocation_ratio, reason, status, requested_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::numeric, $10::numeric, $11::numeric, $12, 'pending', $13, 1)
     RETURNING id, asset_id, target_asset_id, change_type, from_department, to_department, from_person, to_person,
               amount::text AS amount, allocated_amount::text AS allocated_amount, allocation_ratio::text AS allocation_ratio,
               reason, status, requested_by, decided_by, decided_at, decision_comment, version, created_at, updated_at`,
    [i.id, i.assetId, i.targetAssetId, i.changeType, i.fromDepartment, i.toDepartment, i.fromPerson, i.toPerson, i.amount,
      i.allocatedAmount ?? '0.00', i.allocationRatio ?? '0.00', i.reason, i.requestedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertChange returned no row');
  return row;
}

/** 拆分自动生成子卡后回写变更申请的目标资产（target_asset_id 可空 FK）。 */
export async function setChangeTargetAssetId(client: pg.PoolClient, changeId: string, targetAssetId: string): Promise<void> {
  await client.query('UPDATE finance_fixed_asset_changes SET target_asset_id = $2, updated_at = now() WHERE id = $1', [changeId, targetAssetId]);
}

export function changeDecisionFieldsSet(status: string, decidedBy: string, decisionComment: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = $${s}, decided_by = $${s + 1}, decided_at = now(), decision_comment = $${s + 2}`,
    params: [status, decidedBy, decisionComment],
  };
}

export function changeCancelFieldsSet(decisionComment: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'cancelled', decision_comment = $${startIndex}`, params: [decisionComment] };
}

/** 已批准拆分变更的金额合计（审批时校验累计拆分额 ≤ 资产原值）。 */
export async function sumApprovedSplitAmount(db: Db, assetId: string, excludeChangeId?: string): Promise<string> {
  const res = excludeChangeId
    ? await db.query<{ total: string }>(
        `SELECT COALESCE(sum(amount), 0)::text AS total FROM finance_fixed_asset_changes
          WHERE asset_id = $1 AND change_type = 'split' AND status = 'approved' AND id <> $2`,
        [assetId, excludeChangeId],
      )
    : await db.query<{ total: string }>(
        `SELECT COALESCE(sum(amount), 0)::text AS total FROM finance_fixed_asset_changes
          WHERE asset_id = $1 AND change_type = 'split' AND status = 'approved'`,
        [assetId],
      );
  return res.rows[0]?.total ?? '0';
}
