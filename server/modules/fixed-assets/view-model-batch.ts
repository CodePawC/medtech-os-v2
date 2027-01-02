/**
 * fixed-assets 视图模型（批量折旧结果 → SSR 展示）：从 view-model.ts 拆出以保持单文件 ≤400 行。
 */
export interface BatchDepreciateRowVm {
  readonly assetId: string;
  readonly cardNo: string;
  readonly name: string;
  readonly outcomeLabel: string;
  readonly outcomeTone: string;
  readonly reason: string;
  readonly amountLabel: string;
  readonly accumulatedLabel: string;
  readonly netLabel: string;
}

export interface BatchDepreciateResultVm {
  readonly period: string;
  readonly total: number;
  readonly accrued: number;
  readonly skipped: number;
  readonly items: BatchDepreciateRowVm[];
}

/** 批量折旧结果 → SSR 视图模型（金额带 ¥ 前缀；跳过原因空则展示 —）。 */
export function toBatchDepreciateResultVm(result: {
  period: string;
  total: number;
  accrued: number;
  skipped: number;
  items: readonly {
    assetId: string;
    cardNo: string;
    name: string;
    outcome: string;
    reason: string;
    amount: string;
    accumulatedAfter: string;
    netValueAfter: string;
  }[];
}): BatchDepreciateResultVm {
  return {
    period: result.period,
    total: result.total,
    accrued: result.accrued,
    skipped: result.skipped,
    items: result.items.map((i) => ({
      assetId: i.assetId,
      cardNo: i.cardNo,
      name: i.name,
      outcomeLabel: i.outcome === 'accrued' ? '已计提' : '已跳过',
      outcomeTone: i.outcome === 'accrued' ? 'ok' : 'muted',
      reason: i.reason || '—',
      amountLabel: `¥${i.amount}`,
      accumulatedLabel: `¥${i.accumulatedAfter}`,
      netLabel: `¥${i.netValueAfter}`,
    })),
  };
}
