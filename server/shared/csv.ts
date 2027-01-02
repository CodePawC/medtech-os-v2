/**
 * 公共 CSV 导出纯函数（P7）：单元格清洗（防 Excel 公式注入）/ 引号转义 / BOM + CRLF 拼装 / 下载响应头。
 * 无 DB、无 I/O、无第三方依赖；四类台账（医械/非医设备/终端/固定资产）的 CSV 导出共用，API 签名保持稳定。
 */
import { formatContentDisposition } from './attachment-validation.js';

export type CsvCell = string | number | boolean | null | undefined;

/** 公式注入前缀：与 v1 sanitizeCell 口径一致（= + - @ 制表符 回车）。 */
export const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * 清洗单个单元格为纯文本（不加引号）：
 * - null/undefined → ''；
 * - number：非有限数（NaN/±Infinity）→ '0'，其余 String(v)；
 * - boolean → 'true'/'false'；
 * - string：先把换行（\r\n / \n）折叠为空格并 trim；若以 = + - @ \t \r 开头则前置单引号 `'` 阻断公式执行。
 */
export function sanitizeCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const text = value.replace(/\r?\n/g, ' ').trim();
  return FORMULA_PREFIX_RE.test(text) ? `'${text}` : text;
}

/** 转义为 CSV 字段：始终双引号包裹，内部 `"` 转义为 `""`。 */
export function csvCell(value: CsvCell): string {
  return `"${sanitizeCell(value).replace(/"/g, '""')}"`;
}

/**
 * 生成完整 CSV 文本：`\uFEFF`（UTF-8 BOM，便于 Excel 识别）+ 表头行 + 数据行，每行以 `\r\n` 结尾。
 * 列数以表头为基准：数据行不足按空串补齐；数据行多余的列按原样追加输出（不截断，避免静默丢数）。
 */
export function toCsv(headers: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines: string[] = [];
  lines.push(headers.map((h) => csvCell(h)).join(','));
  for (const row of rows) {
    const cells: string[] = [];
    for (let i = 0; i < headers.length; i += 1) cells.push(csvCell(row[i]));
    for (let i = headers.length; i < row.length; i += 1) cells.push(csvCell(row[i]));
    lines.push(cells.join(','));
  }
  return `\uFEFF${lines.map((line) => `${line}\r\n`).join('')}`;
}

/** CSV 下载响应头：UTF-8 内容类型 + 安全 Content-Disposition（RFC 5987）+ 禁缓存 + 禁嗅探。 */
export function csvDownloadHeaders(filename: string): Record<string, string> {
  return {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': formatContentDisposition(filename),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

/** 生成导出文件名：`${prefix}-YYYYMMDD-HHmm.csv`（Asia/Shanghai 时间，UTC+8，无夏令时）。 */
export function csvFilename(prefix: string, date: Date = new Date()): string {
  const shanghai = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${shanghai.getUTCFullYear()}${p(shanghai.getUTCMonth() + 1)}${p(shanghai.getUTCDate())}-${p(shanghai.getUTCHours())}${p(shanghai.getUTCMinutes())}`;
  return `${prefix}-${stamp}.csv`;
}
