/**
 * fixed-assets 导入匹配辅助（纯函数）：单行解析结果结构、错误行构造。
 * 导入仅支持按卡片号合并（merge_by_card_no）：命中卡片挂接 matched，未命中行落 error，不新建卡片（无 validateForCreate）。
 */
import type * as repo from './repository-imports.js';

export const CARD_NO_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;

export interface ResolvedRow {
  row: repo.ImportRowRow;
  status: 'matched' | 'error';
  matchType: 'none' | 'one_to_one' | 'many_to_one';
  matchedAssetId: string | null;
  createdAssetId: null;
  errorMessage: string;
}

export function rowError(row: repo.ImportRowRow, message: string): ResolvedRow {
  return { row, status: 'error', matchType: 'none', matchedAssetId: null, createdAssetId: null, errorMessage: message.slice(0, 1000) };
}
