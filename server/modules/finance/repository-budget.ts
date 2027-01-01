/**
 * finance 数据访问层（预算 / 固定资产 / 折旧计提明细）。SQL 仅出现在 repository*.ts。
 */
import type pg from 'pg';
import type { Db } from './repository.js';

export interface BudgetRow {
  id: string;
  code: string;
  name: string;
  year: number;
  department: string;
  project_id: string | null;
  project_name?: string | null;
  category: string;
  amount: string;
  executed_amount: string;
  status: string;
  remark: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface AssetRow {
  id: string;
  card_no: string;
  name: string;
  category: string;
  original_value: string;
  residual_rate: string;
  useful_life_years: number;
  depreciation_method: string;
  accumulated_depreciation: string;
  net_book_value: string;
  start_date: string | Date;
  using_department: string;
  responsible_person: string;
  equipment_id: string | null;
  equipment_name?: string | null;
  status: string;
  remark: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  entry_count?: number;
  last_period?: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface DepreciationRow {
  id: string;
  asset_id: string;
  asset_name?: string | null;
  asset_card_no?: string | null;
  period: string;
  method: string;
  amount: string;
  accumulated_after: string;
  net_value_after: string;
  note: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const BUDGET_SELECT = `
  SELECT b.id, b.code, b.name, b.year, b.department, b.project_id, p.name AS project_name, b.category,
         b.amount::text AS amount, b.executed_amount::text AS executed_amount, b.status, b.remark, b.created_by,
         u.display_name AS created_by_name, b.version, b.created_at, b.updated_at
    FROM finance_budgets b
    JOIN users u ON u.id = b.created_by
    LEFT JOIN projects p ON p.id = b.project_id`;

const ASSET_SELECT = `
  SELECT a.id, a.card_no, a.name, a.category, a.original_value::text AS original_value, a.residual_rate::text AS residual_rate,
         a.useful_life_years, a.depreciation_method, a.accumulated_depreciation::text AS accumulated_depreciation,
         a.net_book_value::text AS net_book_value, to_char(a.start_date, 'YYYY-MM-DD') AS start_date, a.using_department,
         a.responsible_person, a.equipment_id, e.name AS equipment_name, a.status, a.remark, a.created_by,
         u.display_name AS created_by_name, a.version, COALESCE(d.cnt, 0)::int AS entry_count, d.last_period,
         a.created_at, a.updated_at
    FROM finance_fixed_assets a
    JOIN users u ON u.id = a.created_by
    LEFT JOIN medical_equipment e ON e.id = a.equipment_id
    LEFT JOIN (
      SELECT asset_id, count(*)::int AS cnt, max(period) AS last_period FROM finance_depreciation_entries GROUP BY asset_id
    ) d ON d.asset_id = a.id`;

const DEPRECIATION_SELECT = `
  SELECT d.id, d.asset_id, a.name AS asset_name, a.card_no AS asset_card_no, d.period, d.method,
         d.amount::text AS amount, d.accumulated_after::text AS accumulated_after, d.net_value_after::text AS net_value_after,
         d.note, d.created_by, u.display_name AS created_by_name, d.version, d.created_at, d.updated_at
    FROM finance_depreciation_entries d
    JOIN finance_fixed_assets a ON a.id = d.asset_id
    JOIN users u ON u.id = d.created_by`;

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

// ---- 预算 ----

export interface ListBudgetsFilter {
  readonly q?: string;
  readonly year?: number;
  readonly category?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listBudgets(db: Db, f: ListBudgetsFilter): Promise<{ rows: BudgetRow[]; total: number }> {
  const b = whereBuilder();
  if (f.year !== undefined) b.add('b.year = ?', f.year);
  if (f.category !== undefined) b.add('b.category = ?', f.category);
  if (f.status !== undefined) b.add('b.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(b.code ILIKE ? OR b.name ILIKE ? OR b.department ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_budgets b ${clause}`, b.params);
  const res = await db.query<BudgetRow>(
    `${BUDGET_SELECT} ${clause} ORDER BY b.year DESC, b.updated_at DESC, b.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findBudgetById(db: Db, id: string): Promise<BudgetRow | undefined> {
  const res = await db.query<BudgetRow>(`${BUDGET_SELECT} WHERE b.id = $1`, [id]);
  return res.rows[0];
}

export async function countBudgetsByCode(db: Db, code: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_budgets WHERE code = $1 AND id <> $2`, [code, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_budgets WHERE code = $1`, [code]);
  return Number(res.rows[0]?.c ?? 0);
}

export interface InsertBudgetInput {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly year: number;
  readonly department: string;
  readonly projectId: string | null;
  readonly category: string;
  readonly amount: string;
  readonly status: string;
  readonly remark: string;
  readonly createdBy: string;
}

export async function insertBudget(client: pg.PoolClient, i: InsertBudgetInput): Promise<BudgetRow> {
  const res = await client.query<BudgetRow>(
    `INSERT INTO finance_budgets (id, code, name, year, department, project_id, category, amount, executed_amount, status, remark, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::numeric, 0, $9, $10, $11, 1)
     RETURNING id, code, name, year, department, project_id, category, amount::text AS amount, executed_amount::text AS executed_amount,
               status, remark, created_by, version, created_at, updated_at`,
    [i.id, i.code, i.name, i.year, i.department, i.projectId, i.category, i.amount, i.status, i.remark, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertBudget returned no row');
  return row;
}

export interface BudgetFieldsInput {
  readonly code: string;
  readonly name: string;
  readonly year: number;
  readonly department: string;
  readonly projectId: string | null;
  readonly category: string;
  readonly amount: string;
  readonly remark: string;
}

export function budgetFieldsSet(f: BudgetFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `code = $${s}, name = $${s + 1}, year = $${s + 2}, department = $${s + 3}, project_id = $${s + 4}, category = $${s + 5},
      amount = $${s + 6}::numeric, remark = $${s + 7}`,
    params: [f.code, f.name, f.year, f.department, f.projectId, f.category, f.amount, f.remark],
  };
}

export function budgetStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

export function budgetExecutionFieldsSet(executedAmount: string, status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `executed_amount = $${s}::numeric, status = $${s + 1}`, params: [executedAmount, status] };
}

// ---- 固定资产 ----

export interface ListAssetsFilter {
  readonly q?: string;
  readonly category?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listAssets(db: Db, f: ListAssetsFilter): Promise<{ rows: AssetRow[]; total: number }> {
  const b = whereBuilder();
  if (f.category !== undefined) b.add('a.category = ?', f.category);
  if (f.status !== undefined) b.add('a.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(a.card_no ILIKE ? OR a.name ILIKE ? OR a.using_department ILIKE ? OR a.responsible_person ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_assets a ${clause}`, b.params);
  const res = await db.query<AssetRow>(
    `${ASSET_SELECT} ${clause} ORDER BY a.updated_at DESC, a.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findAssetById(db: Db, id: string): Promise<AssetRow | undefined> {
  const res = await db.query<AssetRow>(`${ASSET_SELECT} WHERE a.id = $1`, [id]);
  return res.rows[0];
}

export async function countAssetsByCardNo(db: Db, cardNo: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_assets WHERE card_no = $1 AND id <> $2`, [cardNo, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_assets WHERE card_no = $1`, [cardNo]);
  return Number(res.rows[0]?.c ?? 0);
}

export interface InsertAssetInput {
  readonly id: string;
  readonly cardNo: string;
  readonly name: string;
  readonly category: string;
  readonly originalValue: string;
  readonly residualRate: string;
  readonly usefulLifeYears: number;
  readonly depreciationMethod: string;
  readonly startDate: string;
  readonly usingDepartment: string;
  readonly responsiblePerson: string;
  readonly equipmentId: string | null;
  readonly status: string;
  readonly remark: string;
  readonly createdBy: string;
}

export async function insertAsset(client: pg.PoolClient, i: InsertAssetInput): Promise<AssetRow> {
  const res = await client.query<AssetRow>(
    `INSERT INTO finance_fixed_assets
       (id, card_no, name, category, original_value, residual_rate, useful_life_years, depreciation_method,
        accumulated_depreciation, net_book_value, start_date, using_department, responsible_person, equipment_id, status, remark, created_by, version)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7, $8, 0, $5::numeric, $9::date, $10, $11, $12, $13, $14, $15, 1)
     RETURNING id, card_no, name, category, original_value::text AS original_value, residual_rate::text AS residual_rate,
               useful_life_years, depreciation_method, accumulated_depreciation::text AS accumulated_depreciation,
               net_book_value::text AS net_book_value, to_char(start_date, 'YYYY-MM-DD') AS start_date, using_department,
               responsible_person, equipment_id, status, remark, created_by, version, created_at, updated_at`,
    [i.id, i.cardNo, i.name, i.category, i.originalValue, i.residualRate, i.usefulLifeYears, i.depreciationMethod, i.startDate,
      i.usingDepartment, i.responsiblePerson, i.equipmentId, i.status, i.remark, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertAsset returned no row');
  return row;
}

export interface AssetFieldsInput {
  readonly cardNo: string;
  readonly name: string;
  readonly category: string;
  readonly originalValue: string;
  readonly residualRate: string;
  readonly usefulLifeYears: number;
  readonly depreciationMethod: string;
  readonly startDate: string;
  readonly usingDepartment: string;
  readonly responsiblePerson: string;
  readonly equipmentId: string | null;
  readonly status: string;
  readonly remark: string;
}

/** 资产字段 UPDATE 片段：原值变化时同步重算净值 = 原值 - 累计折旧（$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function assetFieldsSet(f: AssetFieldsInput, netBookValue: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `card_no = $${s}, name = $${s + 1}, category = $${s + 2}, original_value = $${s + 3}::numeric, residual_rate = $${s + 4}::numeric,
      useful_life_years = $${s + 5}, depreciation_method = $${s + 6}, net_book_value = $${s + 7}::numeric, start_date = $${s + 8}::date,
      using_department = $${s + 9}, responsible_person = $${s + 10}, equipment_id = $${s + 11}, status = $${s + 12}, remark = $${s + 13}`,
    params: [f.cardNo, f.name, f.category, f.originalValue, f.residualRate, f.usefulLifeYears, f.depreciationMethod, netBookValue, f.startDate,
      f.usingDepartment, f.responsiblePerson, f.equipmentId, f.status, f.remark],
  };
}

export function assetDepreciationFieldsSet(accumulated: string, netBookValue: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `accumulated_depreciation = $${s}::numeric, net_book_value = $${s + 1}::numeric`, params: [accumulated, netBookValue] };
}

// ---- 折旧计提明细 ----

export interface ListDepreciationFilter {
  readonly assetId?: string;
  readonly period?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listDepreciationEntries(db: Db, f: ListDepreciationFilter): Promise<{ rows: DepreciationRow[]; total: number }> {
  const b = whereBuilder();
  if (f.assetId !== undefined) b.add('d.asset_id = ?', f.assetId);
  if (f.period !== undefined) b.add('d.period = ?', f.period);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_depreciation_entries d ${clause}`, b.params);
  const res = await db.query<DepreciationRow>(
    `${DEPRECIATION_SELECT} ${clause} ORDER BY d.period DESC, d.created_at DESC, d.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function listDepreciationByAsset(db: Db, assetId: string, limit = 60): Promise<DepreciationRow[]> {
  const res = await db.query<DepreciationRow>(`${DEPRECIATION_SELECT} WHERE d.asset_id = $1 ORDER BY d.period DESC, d.id DESC LIMIT $2`, [assetId, limit]);
  return res.rows;
}

export async function findDepreciationById(db: Db, id: string): Promise<DepreciationRow | undefined> {
  const res = await db.query<DepreciationRow>(`${DEPRECIATION_SELECT} WHERE d.id = $1`, [id]);
  return res.rows[0];
}

export async function findDepreciationByAssetPeriod(db: Db, assetId: string, period: string): Promise<DepreciationRow | undefined> {
  const res = await db.query<DepreciationRow>(`${DEPRECIATION_SELECT} WHERE d.asset_id = $1 AND d.period = $2`, [assetId, period]);
  return res.rows[0];
}

export interface InsertDepreciationInput {
  readonly id: string;
  readonly assetId: string;
  readonly period: string;
  readonly method: string;
  readonly amount: string;
  readonly accumulatedAfter: string;
  readonly netValueAfter: string;
  readonly note: string;
  readonly createdBy: string;
}

export async function insertDepreciationEntry(client: pg.PoolClient, i: InsertDepreciationInput): Promise<DepreciationRow> {
  const res = await client.query<DepreciationRow>(
    `INSERT INTO finance_depreciation_entries (id, asset_id, period, method, amount, accumulated_after, net_value_after, note, created_by, version)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, $8, $9, 1)
     RETURNING id, asset_id, period, method, amount::text AS amount, accumulated_after::text AS accumulated_after,
               net_value_after::text AS net_value_after, note, created_by, version, created_at, updated_at`,
    [i.id, i.assetId, i.period, i.method, i.amount, i.accumulatedAfter, i.netValueAfter, i.note, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertDepreciationEntry returned no row');
  return row;
}

export async function listAssetOptions(db: Db): Promise<{ id: string; cardNo: string; name: string }[]> {
  const res = await db.query<{ id: string; card_no: string; name: string }>(
    `SELECT id, card_no, name FROM finance_fixed_assets WHERE status <> 'disposed' ORDER BY card_no, id LIMIT 200`,
  );
  return res.rows.map((r) => ({ id: r.id, cardNo: r.card_no, name: r.name }));
}

export async function equipmentExists(db: Db, id: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(`SELECT id FROM medical_equipment WHERE id = $1`, [id]);
  return res.rows.length > 0;
}

export async function listEquipmentOptions(db: Db): Promise<{ id: string; code: string; name: string }[]> {
  const res = await db.query<{ id: string; code: string; name: string }>(`SELECT id, asset_code AS code, name FROM medical_equipment ORDER BY name, id LIMIT 200`);
  return res.rows;
}
