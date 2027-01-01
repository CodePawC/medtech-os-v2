/**
 * fixed-assets 导入匹配辅助（纯函数）：单行解析结果结构、错误行构造、新建前字段校验。
 */
import type * as repo from './repository-imports.js';

export const CARD_NO_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;

export interface ResolvedRow {
  row: repo.ImportRowRow;
  status: 'matched' | 'created' | 'error';
  matchType: 'none' | 'one_to_one' | 'one_to_many' | 'many_to_one';
  matchedAssetId: string | null;
  createdAssetId: string | null;
  errorMessage: string;
}

export function rowError(row: repo.ImportRowRow, message: string): ResolvedRow {
  return { row, status: 'error', matchType: 'none', matchedAssetId: null, createdAssetId: null, errorMessage: message.slice(0, 1000) };
}

export function validateForCreate(row: repo.ImportRowRow, cardNo: string): string | null {
  if (!row.asset_name) return '缺少资产名称';
  if (row.original_value === null) return '原值缺失或格式不正确';
  if (!row.start_date) return '启用日期缺失或格式不正确';
  if (row.category === null) return '资产分类缺失或无效';
  if (row.depreciation_method === null) return '折旧方法缺失或无效';
  if (row.residual_rate === null) return '残值率缺失或超出 0–100';
  if (row.useful_life_years === null) return '使用年限缺失或超出 1–100';
  if (row.card_no !== '' && !CARD_NO_RE.test(cardNo)) return '卡片编号格式不正确（2–64 位字母/数字/下划线/连字符）';
  if (!CARD_NO_RE.test(cardNo)) return '卡片编号自动生成失败';
  return null;
}
