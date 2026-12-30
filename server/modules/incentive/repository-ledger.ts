/**
 * incentive 数据访问层（积分流水只追加 + 用户/科室选项 + 统计面板）。
 */
import type pg from 'pg';
import { LEDGER_SELECT, whereBuilder, type Db, type LedgerRow } from './repository-types.js';

// ---- 积分流水（只追加：无 UPDATE/DELETE） ----

export interface ListLedgerFilter {
  readonly q?: string;
  readonly userId?: string;
  readonly entryType?: string;
  readonly from?: string;
  readonly to?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listLedger(db: Db, f: ListLedgerFilter): Promise<{ rows: LedgerRow[]; total: number }> {
  const b = whereBuilder();
  if (f.userId !== undefined) b.add('l.user_id = ?', f.userId);
  if (f.entryType !== undefined) b.add('l.entry_type = ?', f.entryType);
  if (f.from !== undefined) b.add('l.occurred_on >= ?::date', f.from);
  if (f.to !== undefined) b.add('l.occurred_on <= ?::date', f.to);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(l.note ILIKE ? OR l.source_id ILIKE ? OR u.display_name ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_ledger l JOIN users u ON u.id = l.user_id ${clause}`, b.params);
  const res = await db.query<LedgerRow>(
    `${LEDGER_SELECT} ${clause} ORDER BY l.occurred_on DESC, l.created_at DESC, l.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findLedgerById(db: Db, id: string): Promise<LedgerRow | undefined> {
  const res = await db.query<LedgerRow>(`${LEDGER_SELECT} WHERE l.id = $1`, [id]);
  return res.rows[0];
}

export async function listLedgerByUser(db: Db, userId: string, limit = 50): Promise<LedgerRow[]> {
  const res = await db.query<LedgerRow>(`${LEDGER_SELECT} WHERE l.user_id = $1 ORDER BY l.occurred_on DESC, l.created_at DESC, l.id DESC LIMIT $2`, [userId, limit]);
  return res.rows;
}

export async function listLedgerByRedemption(db: Db, redemptionId: string): Promise<LedgerRow[]> {
  const res = await db.query<LedgerRow>(`${LEDGER_SELECT} WHERE l.redemption_id = $1 ORDER BY l.created_at ASC, l.id ASC`, [redemptionId]);
  return res.rows;
}

export interface InsertLedgerInput {
  readonly id: string;
  readonly accountId: string;
  readonly userId: string;
  readonly departmentId: string | null;
  readonly entryType: string;
  readonly points: number;
  readonly balanceAfter: number;
  readonly sourceType: string;
  readonly sourceId: string;
  readonly ruleId: string | null;
  readonly redemptionId: string | null;
  readonly operatorId: string;
  readonly occurredOn: string;
  readonly note: string;
}

export async function insertLedger(client: pg.PoolClient, i: InsertLedgerInput): Promise<LedgerRow> {
  const res = await client.query<LedgerRow>(
    `INSERT INTO incentive_ledger
       (id, account_id, user_id, department_id, entry_type, points, balance_after, source_type, source_id, rule_id, redemption_id, operator_id, occurred_on, note, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $14, 1)
     RETURNING id, account_id, user_id, department_id, entry_type, points, balance_after, source_type, source_id, rule_id, redemption_id, operator_id,
               to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on, note, version, created_at, updated_at`,
    [i.id, i.accountId, i.userId, i.departmentId, i.entryType, i.points, i.balanceAfter, i.sourceType, i.sourceId, i.ruleId, i.redemptionId, i.operatorId, i.occurredOn, i.note],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertLedger returned no row');
  return row;
}

/** 某用户某月已发放积分合计（earn 流水，occurred_on 落在 [monthStart, nextMonthStart)）。 */
export async function sumEarnedInMonth(db: Db, userId: string, monthStart: string, nextMonthStart: string): Promise<number> {
  const res = await db.query<{ s: string }>(
    `SELECT COALESCE(sum(points), 0)::text AS s FROM incentive_ledger
      WHERE user_id = $1 AND entry_type = 'earn' AND occurred_on >= $2::date AND occurred_on < $3::date`,
    [userId, monthStart, nextMonthStart],
  );
  return Number(res.rows[0]?.s ?? 0);
}

export async function findLedgerBySource(db: Db, sourceType: string, sourceId: string, entryType: string): Promise<LedgerRow | undefined> {
  const res = await db.query<LedgerRow>(`${LEDGER_SELECT} WHERE l.source_type = $1 AND l.source_id = $2 AND l.entry_type = $3`, [sourceType, sourceId, entryType]);
  return res.rows[0];
}

/** 最近一条某来源的流水（用于 duplicateAward 错误详情）。 */
export async function findAnyLedgerBySource(db: Db, sourceType: string, sourceId: string, entryType: string): Promise<{ id: string; user_id: string } | undefined> {
  const res = await db.query<{ id: string; user_id: string }>(
    `SELECT id, user_id FROM incentive_ledger WHERE source_type = $1 AND source_id = $2 AND entry_type = $3 LIMIT 1`,
    [sourceType, sourceId, entryType],
  );
  return res.rows[0];
}

// ---- 公共辅助：用户 / 科室 ----

export async function userExists(db: Db, id: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(`SELECT id FROM users WHERE id = $1 AND is_active = true`, [id]);
  return res.rows.length > 0;
}

/** 用户所属科室：按 users.username 匹配 staff.employee_no / staff.email 取在职科室（无匹配返回 null）。 */
export async function findUserDepartment(db: Db, userId: string): Promise<string | null> {
  const res = await db.query<{ department_id: string | null }>(
    `SELECT s.department_id FROM users u
       JOIN staff s ON (s.employee_no = u.username OR s.email = u.username)
      WHERE u.id = $1 AND s.is_active = true AND s.department_id IS NOT NULL
      ORDER BY s.id LIMIT 1`,
    [userId],
  );
  return res.rows[0]?.department_id ?? null;
}

export async function listDepartmentOptions(db: Db): Promise<{ id: string; code: string; name: string }[]> {
  const res = await db.query<{ id: string; code: string; name: string }>(`SELECT id, code, name FROM departments WHERE is_active = true ORDER BY sort_order, id LIMIT 200`);
  return res.rows;
}

export async function listUserOptions(db: Db): Promise<{ id: string; username: string; displayName: string }[]> {
  const res = await db.query<{ id: string; username: string; display_name: string }>(
    `SELECT id, username, display_name FROM users WHERE is_active = true ORDER BY display_name, id LIMIT 200`,
  );
  return res.rows.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name }));
}

/** 统计面板：规则数 / 账户数 / 流水数 / 商品数 / 待审核兑换数 / 总余额。 */
export async function dashboardCounts(db: Db): Promise<{
  rules: number;
  activeRules: number;
  accounts: number;
  ledger: number;
  rewards: number;
  activeRewards: number;
  pendingRedemptions: number;
  totalBalance: number;
  totalEarned: number;
}> {
  const res = await db.query<{
    rules: number;
    active_rules: number;
    accounts: number;
    ledger: number;
    rewards: number;
    active_rewards: number;
    pending_redemptions: number;
    total_balance: string;
    total_earned: string;
  }>(
    `SELECT (SELECT count(*)::int FROM incentive_point_rules) AS rules,
            (SELECT count(*)::int FROM incentive_point_rules WHERE is_active) AS active_rules,
            (SELECT count(*)::int FROM incentive_accounts) AS accounts,
            (SELECT count(*)::int FROM incentive_ledger) AS ledger,
            (SELECT count(*)::int FROM incentive_rewards) AS rewards,
            (SELECT count(*)::int FROM incentive_rewards WHERE is_active) AS active_rewards,
            (SELECT count(*)::int FROM incentive_redemptions WHERE status = 'pending_review') AS pending_redemptions,
            (SELECT COALESCE(sum(balance), 0)::text FROM incentive_accounts) AS total_balance,
            (SELECT COALESCE(sum(total_earned), 0)::text FROM incentive_accounts) AS total_earned`,
  );
  const r = res.rows[0];
  return {
    rules: r?.rules ?? 0,
    activeRules: r?.active_rules ?? 0,
    accounts: r?.accounts ?? 0,
    ledger: r?.ledger ?? 0,
    rewards: r?.rewards ?? 0,
    activeRewards: r?.active_rewards ?? 0,
    pendingRedemptions: r?.pending_redemptions ?? 0,
    totalBalance: Number(r?.total_balance ?? 0),
    totalEarned: Number(r?.total_earned ?? 0),
  };
}
