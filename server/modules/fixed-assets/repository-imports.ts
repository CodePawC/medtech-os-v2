/**
 * fixed-assets 数据访问层（固定资产导入批次 finance_fixed_asset_import_batches + 导入明细 finance_fixed_asset_import_rows）。
 */
import type pg from 'pg';
import type { Db } from './repository-cards.js';

export interface ImportBatchRow {
  id: string;
  batch_no: string;
  source_filename: string;
  import_mode: string;
  total_rows: number;
  matched_count: number;
  created_count: number;
  error_count: number;
  status: string;
  remark: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface ImportRowRow {
  id: number;
  batch_id: string;
  row_no: number;
  card_no: string;
  asset_name: string;
  category: string | null;
  original_value: string | null;
  residual_rate: string | null;
  useful_life_years: number | null;
  depreciation_method: string | null;
  start_date: string | null;
  using_department: string;
  responsible_person: string;
  status: string;
  match_type: string;
  matched_asset_id: string | null;
  matched_asset_card_no?: string | null;
  created_asset_id: string | null;
  created_asset_card_no?: string | null;
  error_message: string;
  created_at: Date;
  updated_at: Date;
}

const BATCH_SELECT = `
  SELECT b.id, b.batch_no, b.source_filename, b.import_mode, b.total_rows, b.matched_count, b.created_count, b.error_count, b.status,
         b.remark, b.created_by, u.display_name AS created_by_name, b.version, b.created_at, b.updated_at
    FROM finance_fixed_asset_import_batches b
    JOIN users u ON u.id = b.created_by`;

const ROW_SELECT = `
  SELECT r.id::int AS id, r.batch_id, r.row_no, r.card_no, r.asset_name, r.category, r.original_value::text AS original_value,
         r.residual_rate::text AS residual_rate, r.useful_life_years, r.depreciation_method,
         to_char(r.start_date, 'YYYY-MM-DD') AS start_date, r.using_department, r.responsible_person, r.status, r.match_type,
         r.matched_asset_id, ma.card_no AS matched_asset_card_no, r.created_asset_id, ca.card_no AS created_asset_card_no,
         r.error_message, r.created_at, r.updated_at
    FROM finance_fixed_asset_import_rows r
    LEFT JOIN finance_fixed_assets ma ON ma.id = r.matched_asset_id
    LEFT JOIN finance_fixed_assets ca ON ca.id = r.created_asset_id`;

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

export interface ListImportBatchesFilter {
  readonly q?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listImportBatches(db: Db, f: ListImportBatchesFilter): Promise<{ rows: ImportBatchRow[]; total: number }> {
  const b = whereBuilder();
  if (f.status !== undefined) b.add('b.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(b.batch_no ILIKE ? OR b.source_filename ILIKE ? OR b.remark ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_asset_import_batches b ${clause}`, b.params);
  const res = await db.query<ImportBatchRow>(
    `${BATCH_SELECT} ${clause} ORDER BY b.created_at DESC, b.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findImportBatchById(db: Db, id: string): Promise<ImportBatchRow | undefined> {
  const res = await db.query<ImportBatchRow>(`${BATCH_SELECT} WHERE b.id = $1`, [id]);
  return res.rows[0];
}

export async function countImportBatchesByBatchNo(db: Db, batchNo: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_asset_import_batches WHERE batch_no = $1 AND id <> $2`, [batchNo, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_asset_import_batches WHERE batch_no = $1`, [batchNo]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function listImportRows(db: Db, batchId: string): Promise<ImportRowRow[]> {
  const res = await db.query<ImportRowRow>(`${ROW_SELECT} WHERE r.batch_id = $1 ORDER BY r.row_no ASC, r.id ASC`, [batchId]);
  return res.rows;
}

export interface InsertImportBatchInput {
  readonly id: string;
  readonly batchNo: string;
  readonly sourceFilename: string;
  readonly totalRows: number;
  readonly remark: string;
  readonly createdBy: string;
}

export async function insertImportBatch(client: pg.PoolClient, i: InsertImportBatchInput): Promise<ImportBatchRow> {
  const res = await client.query<ImportBatchRow>(
    `INSERT INTO finance_fixed_asset_import_batches
       (id, batch_no, source_filename, total_rows, matched_count, created_count, error_count, status, remark, created_by, version, import_mode)
     VALUES ($1, $2, $3, $4, 0, 0, 0, 'draft', $5, $6, 1, 'merge_by_card_no')
     RETURNING id, batch_no, source_filename, import_mode, total_rows, matched_count, created_count, error_count, status, remark,
               created_by, version, created_at, updated_at`,
    [i.id, i.batchNo, i.sourceFilename, i.totalRows, i.remark, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertImportBatch returned no row');
  return row;
}

export interface InsertImportRowInput {
  readonly batchId: string;
  readonly rowNo: number;
  readonly cardNo: string;
  readonly assetName: string;
  readonly category: string | null;
  readonly originalValue: string | null;
  readonly residualRate: string | null;
  readonly usefulLifeYears: number | null;
  readonly depreciationMethod: string | null;
  readonly startDate: string | null;
  readonly usingDepartment: string;
  readonly responsiblePerson: string;
}

export async function insertImportRow(client: pg.PoolClient, i: InsertImportRowInput): Promise<ImportRowRow> {
  const res = await client.query<ImportRowRow>(
    `INSERT INTO finance_fixed_asset_import_rows
       (batch_id, row_no, card_no, asset_name, category, original_value, residual_rate, useful_life_years, depreciation_method,
        start_date, using_department, responsible_person, status, match_type)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8, $9, $10::date, $11, $12, 'pending', 'none')
     RETURNING id::int AS id, batch_id, row_no, card_no, asset_name, category, original_value::text AS original_value,
               residual_rate::text AS residual_rate, useful_life_years, depreciation_method,
               to_char(start_date, 'YYYY-MM-DD') AS start_date, using_department, responsible_person, status, match_type,
               matched_asset_id, created_asset_id, error_message, created_at, updated_at`,
    [i.batchId, i.rowNo, i.cardNo, i.assetName, i.category, i.originalValue, i.residualRate, i.usefulLifeYears, i.depreciationMethod,
      i.startDate, i.usingDepartment, i.responsiblePerson],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertImportRow returned no row');
  return row;
}

export interface ImportRowUpdateInput {
  readonly status: string;
  readonly matchType: string;
  readonly matchedAssetId: string | null;
  readonly createdAssetId: string | null;
  readonly errorMessage: string;
}

export async function updateImportRowResult(
  client: pg.PoolClient,
  rowId: number,
  i: ImportRowUpdateInput,
): Promise<void> {
  await client.query(
    `UPDATE finance_fixed_asset_import_rows
        SET status = $2, match_type = $3, matched_asset_id = $4, created_asset_id = $5, error_message = $6, updated_at = now()
      WHERE id = $1`,
    [rowId, i.status, i.matchType, i.matchedAssetId, i.createdAssetId, i.errorMessage],
  );
}

export async function updateImportBatchStatus(
  client: pg.PoolClient,
  id: string,
  status: string,
  counts?: { matched: number; created: number; error: number },
): Promise<number> {
  const res = counts
    ? await client.query<{ version: number }>(
        `UPDATE finance_fixed_asset_import_batches
            SET status = $2, matched_count = $3, created_count = $4, error_count = $5, version = version + 1, updated_at = now()
          WHERE id = $1 RETURNING version`,
        [id, status, counts.matched, counts.created, counts.error],
      )
    : await client.query<{ version: number }>(
        `UPDATE finance_fixed_asset_import_batches SET status = $2, version = version + 1, updated_at = now() WHERE id = $1 RETURNING version`,
        [id, status],
      );
  return res.rows[0]?.version ?? 0;
}
