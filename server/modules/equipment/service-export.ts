/**
 * equipment 导出/合计服务（P7-E，从 service.ts 拆出控制行数）：
 * - listSummary：列表合计条 VM（预计算文案，模板只展示 it.summary.*）；
 * - exportEquipment：筛选同列表，最多 10000 行（超出截断 truncated=true），toCsv 输出 BOM + CRLF + 公式注入清洗；
 * - listPage 的 summary/exportHref 由 EquipmentService 组合本类与 page-model 纯函数得到。
 */
import type pg from 'pg';
import { csvFilename, toCsv } from '../../shared/csv.js';
import { equipmentCsvRow, EQUIPMENT_CSV_HEADERS, type ExportEquipmentQuery } from './schema-export.js';
import { equipmentSummary, EXPORT_ROW_LIMIT, listEquipmentForExport } from './repository-export.js';
import { formatMoney, toEquipmentView } from './view-model.js';

export interface EquipmentSummaryVm {
  readonly totalCount: number;
  /** 采购金额合计（¥ 格式化，formatMoney 口径；无记录 ¥0.00）。 */
  readonly totalAmountLabel: string;
  readonly inStockCount: number;
  readonly inUseCount: number;
  readonly underRepairCount: number;
  readonly retiredCount: number;
  readonly borrowedCount: number;
}

export interface EquipmentExportResult {
  readonly csv: string;
  readonly filename: string;
  readonly truncated: boolean;
  readonly total: number;
  readonly rowCount: number;
}

/** 列表合计条 VM：与列表同 WHERE 口径（q/分类/科室/状态/入库批次）。 */
export async function equipmentSummaryVm(pool: pg.Pool, filter: ExportEquipmentQuery): Promise<EquipmentSummaryVm> {
  const s = await equipmentSummary(pool, filter);
  return {
    totalCount: s.totalCount,
    totalAmountLabel: formatMoney(s.totalAmount),
    inStockCount: s.inStockCount,
    inUseCount: s.inUseCount,
    underRepairCount: s.underRepairCount,
    retiredCount: s.retiredCount,
    borrowedCount: s.borrowedCount,
  };
}

/** CSV 导出：同列表筛选，updated_at DESC, id DESC，最多 EXPORT_ROW_LIMIT 行；超出时 truncated=true。 */
export async function exportEquipmentCsv(pool: pg.Pool, query: ExportEquipmentQuery): Promise<EquipmentExportResult> {
  const { rows, total, truncated } = await listEquipmentForExport(pool, query, EXPORT_ROW_LIMIT);
  const csv = toCsv(EQUIPMENT_CSV_HEADERS, rows.map((r) => equipmentCsvRow(toEquipmentView(r))));
  return { csv, filename: csvFilename('medical-equipment'), truncated, total, rowCount: rows.length };
}
