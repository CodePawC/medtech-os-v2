/**
 * incentive 数据访问层公共类型与 SQL 片段（积分规则/账户/流水行类型与 where 构造）。
 * SQL 仅出现在 repository*.ts；DATE 列统一 to_char 为 YYYY-MM-DD 文本。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface RuleRow {
  id: string;
  code: string;
  name: string;
  category: string;
  points: number;
  max_per_month: number | null;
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

export interface AccountRow {
  id: string;
  user_id: string;
  username?: string;
  display_name?: string;
  department_id: string | null;
  department_name?: string | null;
  balance: number;
  total_earned: number;
  total_spent: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface LedgerRow {
  id: string;
  account_id: string;
  user_id: string;
  user_name?: string;
  department_id: string | null;
  department_name?: string | null;
  entry_type: string;
  points: number;
  balance_after: number;
  source_type: string;
  source_id: string;
  rule_id: string | null;
  rule_name?: string | null;
  redemption_id: string | null;
  operator_id: string;
  operator_name?: string;
  occurred_on: string;
  note: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export const RULE_SELECT = `
  SELECT r.id, r.code, r.name, r.category, r.points, r.max_per_month, r.description, r.is_active,
         r.created_by, cu.display_name AS created_by_name, r.updated_by, uu.display_name AS updated_by_name,
         r.version, r.created_at, r.updated_at
    FROM incentive_point_rules r
    JOIN users cu ON cu.id = r.created_by
    JOIN users uu ON uu.id = r.updated_by`;

export const ACCOUNT_SELECT = `
  SELECT a.id, a.user_id, u.username, u.display_name, a.department_id, d.name AS department_name,
         a.balance, a.total_earned, a.total_spent, a.version, a.created_at, a.updated_at
    FROM incentive_accounts a
    JOIN users u ON u.id = a.user_id
    LEFT JOIN departments d ON d.id = a.department_id`;

export const LEDGER_SELECT = `
  SELECT l.id, l.account_id, l.user_id, u.display_name AS user_name, l.department_id, d.name AS department_name,
         l.entry_type, l.points, l.balance_after, l.source_type, l.source_id, l.rule_id, r.name AS rule_name,
         l.redemption_id, l.operator_id, o.display_name AS operator_name, to_char(l.occurred_on, 'YYYY-MM-DD') AS occurred_on,
         l.note, l.version, l.created_at, l.updated_at
    FROM incentive_ledger l
    JOIN users u ON u.id = l.user_id
    JOIN users o ON o.id = l.operator_id
    LEFT JOIN departments d ON d.id = l.department_id
    LEFT JOIN incentive_point_rules r ON r.id = l.rule_id`;

export function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

/** 动态 WHERE 构造：? 占位依次替换为 $n（like 多处 ? 共用同一 $n）。 */
export function whereBuilder(): { where: string[]; params: unknown[]; add: (sql: string, value: unknown) => void; like: (sql: string, q: string) => void } {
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
