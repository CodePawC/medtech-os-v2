/**
 * 台账公共层（P8-1）：合计条 VM 构建（`partials/ledger-summary.eta` 的 `it.summary`）。
 * 纯函数；金额/数量格式化与 tone 由调用方 view-model 预计算。
 */
import type { LedgerSummaryItemInput, LedgerSummaryItemVm, LedgerSummaryVm, LedgerTone } from './types.js';

const TONES: ReadonlySet<string> = new Set<LedgerTone>(['ok', 'warn', 'danger', 'info', 'muted']);

/** 构建合计条 VM：保留 `role="status"` 语义（模板输出），items 为纯展示数组。 */
export function buildLedgerSummaryVm(
  items: readonly LedgerSummaryItemInput[],
  ariaLabel = '列表合计',
): LedgerSummaryVm {
  const vmItems: LedgerSummaryItemVm[] = items.map((item) => ({
    label: item.label,
    value: item.value,
    tone: item.tone !== undefined && TONES.has(item.tone) ? item.tone : '',
    hint: item.hint ?? '',
  }));
  return { ariaLabel, items: vmItems, hasItems: vmItems.length > 0 };
}
