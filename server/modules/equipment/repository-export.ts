/**
 * equipment 导出/合计数据访问层（P7-E，与 repository.ts 同 WHERE 口径）：
 * - equipmentSummary：按列表相同筛选统计条数、采购金额合计与各状态数量（单条 SQL，FILTER 聚合）；
 * - listEquipmentForExport：同筛选、按 updated_at DESC, id DESC 排序，最多 LIMIT 10000 行；total > 上限时 truncated=true。
 * 仅本文件与 repository.ts 出现 SQL；routes 不直接引用。
 */
import type { Db, EquipmentRow } from './repository.js';

export type ListFilterWithoutPaging = {
  readonly q?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
  readonly intakeBatchId?: string;
};

/** 导出上限：单次最多 10000 行（超出截断并在响应头 X-Export-Truncated: true 提示）。 */
export const EXPORT_ROW_LIMIT = 10000;

/** 列表筛选 WHERE 构造（与 listEquipment 完全一致：q 对资产编码/名称/型号/序列号/生产厂家 ILIKE，转义 \ % _）。 */
export function buildEquipmentWhere(f: ListFilterWithoutPaging): { clause: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.categoryId !== undefined) add('e.category_id = ?', f.categoryId);
  if (f.departmentId !== undefined) add('e.department_id = ?', f.departmentId);
  if (f.status !== undefined) add('e.status = ?', f.status);
  if (f.intakeBatchId !== undefined) add('e.intake_batch_id = ?', f.intakeBatchId);
  if (f.q !== undefined && f.q.trim() !== '') {
    const escaped = f.q.trim().replace(/[\\%_]/g, '\\$&');
    params.push(`%${escaped}%`);
    const idx = params.length;
    where.push(`(e.asset_code ILIKE $${idx} OR e.name ILIKE $${idx} OR e.model ILIKE $${idx} OR e.serial_no ILIKE $${idx} OR e.manufacturer ILIKE $${idx})`);
  }
  return { clause: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params };
}

export interface EquipmentSummaryRow {
  readonly totalCount: number;
  /** 采购金额合计（numeric 原样字符串，无记录为 '0'）。 */
  readonly totalAmount: string;
  readonly inStockCount: number;
  readonly inUseCount: number;
  readonly underRepairCount: number;
  readonly retiredCount: number;
  readonly borrowedCount: number;
}

interface SummaryQueryRow {
  c: string;
  total_amount: string;
  in_stock: string;
  in_use: string;
  under_repair: string;
  retired: string;
  borrowed: string;
}

/** 列表合计（条数 / 采购金额合计 / 各状态数量）：WHERE 与 listEquipment 一致，单条 SQL。 */
export async function equipmentSummary(db: Db, f: ListFilterWithoutPaging): Promise<EquipmentSummaryRow> {
  const { clause, params } = buildEquipmentWhere(f);
  const res = await db.query<SummaryQueryRow>(
    `SELECT count(*)::text AS c,
            COALESCE(sum(e.purchase_amount), 0)::text AS total_amount,
            count(*) FILTER (WHERE e.status = 'in_stock')::text AS in_stock,
            count(*) FILTER (WHERE e.status = 'in_use')::text AS in_use,
            count(*) FILTER (WHERE e.status = 'under_repair')::text AS under_repair,
            count(*) FILTER (WHERE e.status = 'retired')::text AS retired,
            count(*) FILTER (WHERE e.status = 'borrowed')::text AS borrowed
       FROM medical_equipment e ${clause}`,
    params,
  );
  const r = res.rows[0];
  return {
    totalCount: Number(r?.c ?? 0),
    totalAmount: r?.total_amount ?? '0',
    inStockCount: Number(r?.in_stock ?? 0),
    inUseCount: Number(r?.in_use ?? 0),
    underRepairCount: Number(r?.under_repair ?? 0),
    retiredCount: Number(r?.retired ?? 0),
    borrowedCount: Number(r?.borrowed ?? 0),
  };
}

const EXPORT_SELECT = `
  SELECT e.id, e.asset_code, e.name, e.category_id, c.name AS category_name,
         e.department_id, d.name AS department_name, e.supplier_id, s.name AS supplier_name,
         e.responsible_staff_id, st.name AS responsible_staff_name,
         e.model, e.serial_no, e.manufacturer, e.status, e.location,
         e.purchase_amount::text AS purchase_amount, e.purchased_at, e.warranty_until,
         e.intake_batch_id, b.batch_no AS intake_batch_no, e.remark,
         e.version, e.created_at, e.updated_at
    FROM medical_equipment e
    JOIN asset_categories c ON c.id = e.category_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN suppliers s ON s.id = e.supplier_id
    LEFT JOIN staff st ON st.id = e.responsible_staff_id
    LEFT JOIN medical_equipment_intake_batches b ON b.id = e.intake_batch_id`;

export interface ExportRowsResult {
  readonly rows: EquipmentRow[];
  readonly total: number;
  readonly truncated: boolean;
}

/** 导出用列表：同筛选、updated_at DESC, id DESC，最多 limit（默认 10000）行；total 为筛选命中总数（判断是否截断）。 */
export async function listEquipmentForExport(db: Db, f: ListFilterWithoutPaging, limit: number = EXPORT_ROW_LIMIT): Promise<ExportRowsResult> {
  const { clause, params } = buildEquipmentWhere(f);
  const countRes = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM medical_equipment e ${clause}`, params);
  const total = Number(countRes.rows[0]?.c ?? 0);
  const res = await db.query<EquipmentRow>(
    `${EXPORT_SELECT} ${clause} ORDER BY e.updated_at DESC, e.id DESC LIMIT $${params.length + 1}`,
    [...params, limit],
  );
  return { rows: res.rows, total, truncated: total > limit };
}
