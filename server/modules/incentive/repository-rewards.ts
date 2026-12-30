/**
 * incentive 数据访问层（兑换商品 / 兑换单 / 榜单聚合 SQL）。SQL 仅出现在 repository*.ts。
 * 榜单使用服务端聚合（GROUP BY + SUM + ORDER BY + LIMIT/OFFSET），仅输出展示所需字段（不返回敏感信息）。
 */
import type pg from 'pg';
import type { Db } from './repository-types.js';
import { whereBuilder } from './repository-types.js';

export interface RewardRow {
  id: string;
  code: string;
  name: string;
  category: string;
  points_cost: number;
  stock: number;
  redeemed_count: number;
  description: string;
  is_active: boolean;
  created_by: string;
  created_by_name?: string;
  updated_by: string;
  updated_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface RedemptionRow {
  id: string;
  reward_id: string;
  reward_name: string;
  account_id: string;
  user_id: string;
  user_name?: string;
  department_id: string | null;
  department_name?: string | null;
  points_cost: number;
  quantity: number;
  total_points: number;
  status: string;
  remark: string;
  review_note: string;
  reviewed_by: string | null;
  reviewed_by_name?: string | null;
  reviewed_at: Date | null;
  issued_by: string | null;
  issued_by_name?: string | null;
  issued_at: Date | null;
  verified_by: string | null;
  verified_by_name?: string | null;
  verified_at: Date | null;
  cancelled_by: string | null;
  cancelled_by_name?: string | null;
  cancelled_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const REWARD_SELECT = `
  SELECT w.id, w.code, w.name, w.category, w.points_cost, w.stock, w.redeemed_count, w.description, w.is_active,
         w.created_by, cu.display_name AS created_by_name, w.updated_by, uu.display_name AS updated_by_name,
         w.version, w.created_at, w.updated_at
    FROM incentive_rewards w
    JOIN users cu ON cu.id = w.created_by
    JOIN users uu ON uu.id = w.updated_by`;

const REDEMPTION_SELECT = `
  SELECT r.id, r.reward_id, r.reward_name, r.account_id, r.user_id, u.display_name AS user_name, r.department_id,
         d.name AS department_name, r.points_cost, r.quantity, r.total_points, r.status, r.remark, r.review_note,
         r.reviewed_by, rv.display_name AS reviewed_by_name, r.reviewed_at,
         r.issued_by, isu.display_name AS issued_by_name, r.issued_at,
         r.verified_by, vf.display_name AS verified_by_name, r.verified_at,
         r.cancelled_by, cn.display_name AS cancelled_by_name, r.cancelled_at,
         r.version, r.created_at, r.updated_at
    FROM incentive_redemptions r
    JOIN users u ON u.id = r.user_id
    LEFT JOIN users rv ON rv.id = r.reviewed_by
    LEFT JOIN users isu ON isu.id = r.issued_by
    LEFT JOIN users vf ON vf.id = r.verified_by
    LEFT JOIN users cn ON cn.id = r.cancelled_by
    LEFT JOIN departments d ON d.id = r.department_id`;

// ---- 兑换商品 ----

export interface ListRewardsFilter {
  readonly q?: string;
  readonly category?: string;
  readonly active?: boolean;
  readonly limit: number;
  readonly offset: number;
}

export async function listRewards(db: Db, f: ListRewardsFilter): Promise<{ rows: RewardRow[]; total: number }> {
  const b = whereBuilder();
  if (f.category !== undefined) b.add('w.category = ?', f.category);
  if (f.active !== undefined) b.add('w.is_active = ?', f.active);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(w.code ILIKE ? OR w.name ILIKE ? OR w.description ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_rewards w ${clause}`, b.params);
  const res = await db.query<RewardRow>(
    `${REWARD_SELECT} ${clause} ORDER BY w.is_active DESC, w.points_cost ASC, w.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function listActiveRewards(db: Db): Promise<RewardRow[]> {
  const res = await db.query<RewardRow>(`${REWARD_SELECT} WHERE w.is_active = true ORDER BY w.points_cost ASC, w.id DESC LIMIT 200`);
  return res.rows;
}

export async function findRewardById(db: Db, id: string): Promise<RewardRow | undefined> {
  const res = await db.query<RewardRow>(`${REWARD_SELECT} WHERE w.id = $1`, [id]);
  return res.rows[0];
}

export async function countRewardsByCode(db: Db, code: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_rewards WHERE code = $1 AND id <> $2`, [code, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_rewards WHERE code = $1`, [code]);
  return Number(res.rows[0]?.c ?? 0);
}

export interface InsertRewardInput {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly pointsCost: number;
  readonly stock: number;
  readonly description: string;
  readonly isActive: boolean;
  readonly createdBy: string;
}

export async function insertReward(client: pg.PoolClient, i: InsertRewardInput): Promise<RewardRow> {
  const res = await client.query<RewardRow>(
    `INSERT INTO incentive_rewards (id, code, name, category, points_cost, stock, redeemed_count, description, is_active, created_by, updated_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, $9, $9, 1)
     RETURNING id, code, name, category, points_cost, stock, redeemed_count, description, is_active, created_by, updated_by, version, created_at, updated_at`,
    [i.id, i.code, i.name, i.category, i.pointsCost, i.stock, i.description, i.isActive, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertReward returned no row');
  return row;
}

export interface RewardFieldsInput {
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly pointsCost: number;
  readonly stock: number;
  readonly description: string;
}

/** 商品字段 UPDATE 片段（$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function rewardFieldsSet(f: RewardFieldsInput, updatedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `code = $${s}, name = $${s + 1}, category = $${s + 2}, points_cost = $${s + 3}, stock = $${s + 4},
      description = $${s + 5}, updated_by = $${s + 6}`,
    params: [f.code, f.name, f.category, f.pointsCost, f.stock, f.description, updatedBy],
  };
}

export function rewardActiveFieldsSet(isActive: boolean, updatedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `is_active = $${s}, updated_by = $${s + 1}`, params: [isActive, updatedBy] };
}

/** 商品库存/已兑换数 UPDATE 片段（兑换提交：stock 减、redeemed_count 加；驳回/取消退回：反向）。 */
export function rewardStockFieldsSet(stock: number, redeemedCount: number, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `stock = $${s}, redeemed_count = $${s + 1}`, params: [stock, redeemedCount] };
}

// ---- 兑换单 ----

export interface ListRedemptionsFilter {
  readonly q?: string;
  readonly status?: string;
  readonly rewardId?: string;
  readonly userId?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listRedemptions(db: Db, f: ListRedemptionsFilter): Promise<{ rows: RedemptionRow[]; total: number }> {
  const b = whereBuilder();
  if (f.status !== undefined) b.add('r.status = ?', f.status);
  if (f.rewardId !== undefined) b.add('r.reward_id = ?', f.rewardId);
  if (f.userId !== undefined) b.add('r.user_id = ?', f.userId);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(r.reward_name ILIKE ? OR u.display_name ILIKE ? OR r.remark ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_redemptions r JOIN users u ON u.id = r.user_id ${clause}`, b.params);
  const res = await db.query<RedemptionRow>(
    `${REDEMPTION_SELECT} ${clause} ORDER BY r.created_at DESC, r.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findRedemptionById(db: Db, id: string): Promise<RedemptionRow | undefined> {
  const res = await db.query<RedemptionRow>(`${REDEMPTION_SELECT} WHERE r.id = $1`, [id]);
  return res.rows[0];
}

export interface InsertRedemptionInput {
  readonly id: string;
  readonly rewardId: string;
  readonly rewardName: string;
  readonly accountId: string;
  readonly userId: string;
  readonly departmentId: string | null;
  readonly pointsCost: number;
  readonly quantity: number;
  readonly totalPoints: number;
  readonly remark: string;
}

export async function insertRedemption(client: pg.PoolClient, i: InsertRedemptionInput): Promise<RedemptionRow> {
  const res = await client.query<RedemptionRow>(
    `INSERT INTO incentive_redemptions
       (id, reward_id, reward_name, account_id, user_id, department_id, points_cost, quantity, total_points, status, remark, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending_review', $10, 1)
     RETURNING id, reward_id, reward_name, account_id, user_id, department_id, points_cost, quantity, total_points, status, remark, review_note,
               reviewed_by, reviewed_at, issued_by, issued_at, verified_by, verified_at, cancelled_by, cancelled_at, version, created_at, updated_at`,
    [i.id, i.rewardId, i.rewardName, i.accountId, i.userId, i.departmentId, i.pointsCost, i.quantity, i.totalPoints, i.remark],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertRedemption returned no row');
  return row;
}

/** 审核动作（approve/reject）：写 status + review_note + reviewed_by/at。 */
export function redemptionReviewFieldsSet(status: string, reviewNote: string, reviewedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = $${s}, review_note = $${s + 1}, reviewed_by = $${s + 2}, reviewed_at = now()`,
    params: [status, reviewNote, reviewedBy],
  };
}

export function redemptionIssueFieldsSet(status: string, issuedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `status = $${s}, issued_by = $${s + 1}, issued_at = now()`, params: [status, issuedBy] };
}

export function redemptionVerifyFieldsSet(status: string, verifiedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `status = $${s}, verified_by = $${s + 1}, verified_at = now()`, params: [status, verifiedBy] };
}

export function redemptionCancelFieldsSet(status: string, cancelledBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `status = $${s}, cancelled_by = $${s + 1}, cancelled_at = now()`, params: [status, cancelledBy] };
}

// ---- 榜单（服务端聚合 SQL） ----

export interface LeaderboardRow {
  subject_id: string;
  subject_name: string;
  department_id: string | null;
  department_name: string | null;
  total_points: number;
  entry_count: number;
}

/** 个人榜：按用户聚合周期内 earn 流水积分；仅返回展示字段（不含手机号/邮箱等敏感信息）。 */
export async function leaderboardPersonal(db: Db, from: string, to: string, limit: number, offset: number): Promise<{ rows: LeaderboardRow[]; total: number }> {
  const total = await db.query<{ c: string }>(
    `SELECT count(DISTINCT l.user_id)::text AS c FROM incentive_ledger l
      WHERE l.entry_type = 'earn' AND l.occurred_on >= $1::date AND l.occurred_on < $2::date`,
    [from, to],
  );
  const res = await db.query<LeaderboardRow>(
    `SELECT l.user_id AS subject_id, u.display_name AS subject_name, a.department_id, d.name AS department_name,
            COALESCE(sum(l.points), 0)::int AS total_points, count(*)::int AS entry_count
       FROM incentive_ledger l
       JOIN users u ON u.id = l.user_id
       LEFT JOIN incentive_accounts a ON a.user_id = l.user_id
       LEFT JOIN departments d ON d.id = a.department_id
      WHERE l.entry_type = 'earn' AND l.occurred_on >= $1::date AND l.occurred_on < $2::date
      GROUP BY l.user_id, u.display_name, a.department_id, d.name
      ORDER BY total_points DESC, entry_count DESC, l.user_id ASC
      LIMIT $3 OFFSET $4`,
    [from, to, limit, offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

/** 科室榜：按流水 department_id 聚合周期内 earn 流水积分；department_id 为空的归入「未分配科室」。 */
export async function leaderboardDepartment(db: Db, from: string, to: string, limit: number, offset: number): Promise<{ rows: LeaderboardRow[]; total: number }> {
  const total = await db.query<{ c: string }>(
    `SELECT count(DISTINCT COALESCE(l.department_id, ''))::text AS c FROM incentive_ledger l
      WHERE l.entry_type = 'earn' AND l.occurred_on >= $1::date AND l.occurred_on < $2::date`,
    [from, to],
  );
  const res = await db.query<LeaderboardRow>(
    `SELECT COALESCE(l.department_id, '') AS subject_id, COALESCE(d.name, '未分配科室') AS subject_name,
            l.department_id, d.name AS department_name, COALESCE(sum(l.points), 0)::int AS total_points, count(*)::int AS entry_count
       FROM incentive_ledger l
       LEFT JOIN departments d ON d.id = l.department_id
      WHERE l.entry_type = 'earn' AND l.occurred_on >= $1::date AND l.occurred_on < $2::date
      GROUP BY COALESCE(l.department_id, ''), d.name, l.department_id
      ORDER BY total_points DESC, entry_count DESC, subject_id ASC
      LIMIT $3 OFFSET $4`,
    [from, to, limit, offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

/** 当前用户在个人榜的累计获得积分（首页个人概览用，不含敏感信息）。 */
export async function myEarnedTotal(db: Db, userId: string): Promise<number> {
  const res = await db.query<{ s: string }>(
    `SELECT COALESCE(sum(points), 0)::text AS s FROM incentive_ledger WHERE user_id = $1 AND entry_type = 'earn'`,
    [userId],
  );
  return Number(res.rows[0]?.s ?? 0);
}
