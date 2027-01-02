/**
 * 台账公共层（P8-1）：CSV 行构建 / 截断 / 响应头约定。
 * 严格复用 `server/shared/csv.ts`（sanitizeCell/csvCell/toCsv/csvDownloadHeaders/csvFilename），
 * 不在此重新实现转义、BOM、公式注入清洗；四类台账导出统一走本文件，消除截断口径不一致。
 */
import { csvDownloadHeaders, toCsv, type CsvCell } from '../csv.js';
import type { LedgerCsvColumn, LedgerTruncateResult } from './types.js';

/** 台账 CSV 导出上限：单次最多 10000 行（超出截断并通过 `X-Export-Truncated: true` 提示）。 */
export const LEDGER_EXPORT_LIMIT = 10000;
/** 截断提示响应头名与取值（与 equipment 既有 `X-Export-Truncated: true` 口径一致）。 */
export const LEDGER_EXPORT_TRUNCATED_HEADER = 'X-Export-Truncated';
export const LEDGER_EXPORT_TRUNCATED_VALUE = 'true';

/** 截断行列表：返回前 limit 行；total 为原始总行数；total > limit 时 truncated=true。 */
export function truncateLedgerRows<T>(rows: readonly T[], limit: number = LEDGER_EXPORT_LIMIT): LedgerTruncateResult<T> {
  const total = rows.length;
  const effective = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  const truncated = total > effective;
  return { rows: truncated ? rows.slice(0, effective) : rows.slice(), truncated, total };
}

/**
 * 按列定义从行对象构建 CSV 文本：列顺序即 columns 顺序，缺失字段按空串；转义/BOM/CRLF/公式注入清洗由 `toCsv` 负责。
 */
export function buildLedgerCsv(
  columns: readonly LedgerCsvColumn[],
  rows: readonly Readonly<Record<string, CsvCell>>[],
): string {
  const headers = columns.map((col) => col.header);
  const matrix = rows.map((row) => columns.map((col) => row[col.key] ?? ''));
  return toCsv(headers, matrix);
}

/** 截断响应头元信息：截断时 `{ 'X-Export-Truncated': 'true' }`，否则 `{}`（供 `reply.headers(...)` 直接合并）。 */
export function buildLedgerCsvResponseMeta(truncated: boolean): Record<string, string> {
  return truncated ? { [LEDGER_EXPORT_TRUNCATED_HEADER]: LEDGER_EXPORT_TRUNCATED_VALUE } : {};
}

/** 台账 CSV 下载响应头 = `csvDownloadHeaders(filename)` + 截断提示头（四模块统一调用）。 */
export function buildLedgerCsvDownloadHeaders(filename: string, truncated: boolean): Record<string, string> {
  return { ...csvDownloadHeaders(filename), ...buildLedgerCsvResponseMeta(truncated) };
}
