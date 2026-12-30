/**
 * incentive 数据访问层（积分规则 / 积分账户）。
 */
import type pg from 'pg';
import { ACCOUNT_SELECT, RULE_SELECT, whereBuilder, type AccountRow, type Db, type RuleRow } from './repository-types.js';

// ---- 积分规则 ----

export interface ListRulesFilter {
  readonly q?: string;
  readonly category?: string;
  readonly active?: boolean;
  readonly limit: number;
  readonly offset: number;
}

export async function listRules(db: Db, f: ListRulesFilter): Promise<{ rows: RuleRow[]; total: number }> {
  const b = whereBuilder();
  if (f.category !== undefined) b.add('r.category = ?', f.category);
  if (f.active !== undefined) b.add('r.is_active = ?', f.active);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(r.code ILIKE ? OR r.name ILIKE ? OR r.description ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_point_rules r ${clause}`, b.params);
  const res = await db.query<RuleRow>(
    `${RULE_SELECT} ${clause} ORDER BY r.is_active DESC, r.points DESC, r.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function listActiveRules(db: Db): Promise<RuleRow[]> {
  const res = await db.query<RuleRow>(`${RULE_SELECT} WHERE r.is_active = true ORDER BY r.points DESC, r.id DESC LIMIT 200`);
  return res.rows;
}

export async function findRuleById(db: Db, id: string): Promise<RuleRow | undefined> {
  const res = await db.query<RuleRow>(`${RULE_SELECT} WHERE r.id = $1`, [id]);
  return res.rows[0];
}

export async function countRulesByCode(db: Db, code: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_point_rules WHERE code = $1 AND id <> $2`, [code, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_point_rules WHERE code = $1`, [code]);
  return Number(res.rows[0]?.c ?? 0);
}

export interface InsertRuleInput {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly points: number;
  readonly maxPerMonth: number | null;
  readonly description: string;
  readonly isActive: boolean;
  readonly createdBy: string;
}

export async function insertRule(client: pg.PoolClient, i: InsertRuleInput): Promise<RuleRow> {
  const res = await client.query<RuleRow>(
    `INSERT INTO incentive_point_rules (id, code, name, category, points, max_per_month, description, is_active, created_by, updated_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, 1)
     RETURNING id, code, name, category, points, max_per_month, description, is_active, created_by, updated_by, version, created_at, updated_at`,
    [i.id, i.code, i.name, i.category, i.points, i.maxPerMonth, i.description, i.isActive, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertRule returned no row');
  return row;
}

export interface RuleFieldsInput {
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly points: number;
  readonly maxPerMonth: number | null;
  readonly description: string;
}

/** 规则字段 UPDATE 片段（$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function ruleFieldsSet(f: RuleFieldsInput, updatedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `code = $${s}, name = $${s + 1}, category = $${s + 2}, points = $${s + 3}, max_per_month = $${s + 4},
      description = $${s + 5}, updated_by = $${s + 6}`,
    params: [f.code, f.name, f.category, f.points, f.maxPerMonth, f.description, updatedBy],
  };
}

export function ruleActiveFieldsSet(isActive: boolean, updatedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `is_active = $${s}, updated_by = $${s + 1}`, params: [isActive, updatedBy] };
}

// ---- 积分账户 ----

export async function listAccounts(db: Db, f: { q?: string; departmentId?: string; limit: number; offset: number }): Promise<{ rows: AccountRow[]; total: number }> {
  const b = whereBuilder();
  if (f.departmentId !== undefined) b.add('a.department_id = ?', f.departmentId);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(u.username ILIKE ? OR u.display_name ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_accounts a JOIN users u ON u.id = a.user_id ${clause}`, b.params);
  const res = await db.query<AccountRow>(
    `${ACCOUNT_SELECT} ${clause} ORDER BY a.total_earned DESC, a.user_id ASC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findAccountByUserId(db: Db, userId: string): Promise<AccountRow | undefined> {
  const res = await db.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.user_id = $1`, [userId]);
  return res.rows[0];
}

export async function findAccountById(db: Db, id: string): Promise<AccountRow | undefined> {
  const res = await db.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1`, [id]);
  return res.rows[0];
}

export async function listAccountOptions(db: Db): Promise<{ id: string; userId: string; username: string; displayName: string }[]> {
  const res = await db.query<{ id: string; user_id: string; username: string; display_name: string }>(
    `SELECT a.id, a.user_id, u.username, u.display_name FROM incentive_accounts a JOIN users u ON u.id = a.user_id ORDER BY u.display_name, a.id LIMIT 200`,
  );
  return res.rows.map((r) => ({ id: r.id, userId: r.user_id, username: r.username, displayName: r.display_name }));
}

export interface InsertAccountInput {
  readonly id: string;
  readonly userId: string;
  readonly departmentId: string | null;
  readonly balance: number;
  readonly totalEarned: number;
  readonly totalSpent: number;
}

export async function insertAccount(client: pg.PoolClient, i: InsertAccountInput): Promise<AccountRow> {
  const res = await client.query<AccountRow>(
    `INSERT INTO incentive_accounts (id, user_id, department_id, balance, total_earned, total_spent, version)
     VALUES ($1, $2, $3, $4, $5, $6, 1)
     RETURNING id, user_id, department_id, balance, total_earned, total_spent, version, created_at, updated_at`,
    [i.id, i.userId, i.departmentId, i.balance, i.totalEarned, i.totalSpent],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertAccount returned no row');
  return row;
}

/** 账户余额字段 UPDATE 片段（$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function accountFieldsSet(f: { balance: number; totalEarned: number; totalSpent: number; departmentId?: string | null }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  if (f.departmentId !== undefined) {
    return {
      setSql: `balance = $${s}, total_earned = $${s + 1}, total_spent = $${s + 2}, department_id = $${s + 3}`,
      params: [f.balance, f.totalEarned, f.totalSpent, f.departmentId],
    };
  }
  return {
    setSql: `balance = $${s}, total_earned = $${s + 1}, total_spent = $${s + 2}`,
    params: [f.balance, f.totalEarned, f.totalSpent],
  };
}
