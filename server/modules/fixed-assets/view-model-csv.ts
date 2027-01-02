/**
 * fixed-assets CSV 导出纯函数（无 SQL、无 IO，从 view-model.ts 拆出保持单文件 ≤400 行）：
 * 卡片台账列（18 列）与对账明细两段式布局（汇总段 11 列 + 逐卡明细段 11 列）。
 * 单元格清洗（公式注入/引号/换行）与 BOM/CRLF/下载头由 shared/csv 统一处理；
 * 金额字符串原样（不 sanitize 成数字，避免客户端改写），标签输出中文文案。
 */
import type { CsvCell } from '../../shared/csv.js';
import { centsToMoney, formatDateTime, moneyToCents } from './calc.js';
import type { AssetRow } from './repository-cards.js';
import type { ReconciliationCardRow } from './repository-cards-options.js';
import type { ReconciliationRow } from './repository-reconciliations.js';
import {
  assetCategoryLabel,
  assetStatusLabel,
  depreciationMethodLabel,
  reconciliationStatusLabel,
} from './view-model.js';

// ================= 卡片台账 CSV（GET /api/v2/fixed-assets/export） =================

/** 固定资产卡片 CSV 表头（顺序与 assetCsvRow 一一对应；18 列）。 */
export const ASSET_CSV_HEADERS = [
  '卡片编号',
  '名称',
  '资产分类',
  '状态',
  '原值',
  '残值率',
  '使用年限',
  '折旧方法',
  '累计折旧',
  '账面净值',
  '启用日期',
  '使用科室',
  '责任人',
  '关联设备编号',
  '关联设备名称',
  '备注',
  '创建时间',
  '更新时间',
] as const;

function dateOnly(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : formatDateTime(value).slice(0, 10);
}

/** 卡片行 → CSV 单元格（金额字符串原样；日期 YYYY-MM-DD；时间 YYYY-MM-DD HH:mm；分类/状态/折旧方法输出中文文案）。 */
export function assetCsvRow(r: AssetRow): CsvCell[] {
  return [
    r.card_no,
    r.name,
    assetCategoryLabel(r.category),
    assetStatusLabel(r.status),
    r.original_value,
    r.residual_rate,
    r.useful_life_years,
    depreciationMethodLabel(r.depreciation_method),
    r.accumulated_depreciation,
    r.net_book_value,
    dateOnly(r.start_date),
    r.using_department,
    r.responsible_person,
    r.equipment_id ?? '',
    r.equipment_name ?? '',
    r.remark,
    formatDateTime(r.created_at),
    formatDateTime(r.updated_at),
  ];
}

// ================= 对账明细 CSV（GET /api/v2/fixed-assets/reconciliations/:id/export） =================

/**
 * 对账明细 CSV 为「两段式」单文件（两段各 11 列，UTF-8 BOM 仅文件首部一次）：
 * 1) 汇总段：表头 RECONCILIATION_SUMMARY_HEADERS + 1 行对账单信息/汇总（id/标题/期间/状态/期末日 + 台账口径/财务口径张数与合计 + 差异 + 导出时间）；
 * 2) 逐卡明细段：表头 RECONCILIATION_DETAIL_HEADERS + 逐卡明细行（含未纳入卡片，按卡片编号升序）。
 */
export const RECONCILIATION_SUMMARY_HEADERS = [
  '对账单编号',
  '对账单标题',
  '对账期间',
  '对账状态',
  '对账期间期末日',
  '台账口径张数',
  '台账口径原值合计',
  '财务口径张数',
  '财务口径净值合计',
  '差异',
  '导出时间',
] as const;

/** 对账明细段表头（11 列）：是否纳入台账口径（start_date <= 期末且未处置）、财务口径期末净值（按折旧明细还原，单卡下限 0）、差异（账面净值 − 财务口径）。 */
export const RECONCILIATION_DETAIL_HEADERS = [
  '卡片编号',
  '名称',
  '分类',
  '状态',
  '启用日期',
  '原值',
  '累计折旧',
  '账面净值',
  '是否纳入台账口径',
  '财务口径期末净值',
  '差异',
] as const;

export interface ReconciliationSummaryTotals {
  /** 台账口径纳入卡片数（start_date <= 期末 且 status <> 'disposed'）。 */
  readonly ledgerCount: number;
  readonly ledgerTotal: string;
  readonly financeCount: number;
  readonly financeTotal: string;
  readonly difference: string;
  readonly periodEnd: string;
}

/** 汇总段数据行（11 列）：对账单 id/标题/期间/状态/期末日 + 台账/财务口径张数与合计 + 差异 + 导出时间。 */
export function reconciliationSummaryCells(
  rec: Pick<ReconciliationRow, 'id' | 'title' | 'period' | 'status'>,
  totals: ReconciliationSummaryTotals,
  exportedAt: Date,
): CsvCell[] {
  return [
    rec.id,
    rec.title,
    rec.period,
    reconciliationStatusLabel(rec.status),
    totals.periodEnd,
    totals.ledgerCount,
    totals.ledgerTotal,
    totals.financeCount,
    totals.financeTotal,
    totals.difference,
    formatDateTime(exportedAt),
  ];
}

export interface ReconciliationCardDetail {
  readonly row: CsvCell[];
  readonly included: boolean;
  readonly originalCents: number;
  readonly financeNbvCents: number;
  readonly differenceCents: number;
}

/** 是否纳入台账口径（与 compute 同口径：启用日期 <= 对账期间期末日 且 状态不为已处置）。 */
export function isIncludedInLedger(startDate: string, status: string, periodEnd: string): boolean {
  return startDate.slice(0, 10) <= periodEnd && status !== 'disposed';
}

/**
 * 单卡对账明细（纯函数，整数分）：
 * - 是否纳入 = isIncludedInLedger（未纳入卡片仍列出并计算财务口径净值/差异，仅不计入汇总）；
 * - 财务口径期末净值 = GREATEST(原值 - 截至对账期间的累计折旧, 0)（与 financeTotalsAsOf 同口径）；
 * - 差异 = 账面净值 - 财务口径期末净值。
 */
export function reconciliationCardDetail(r: ReconciliationCardRow, periodEnd: string): ReconciliationCardDetail {
  const originalCents = moneyToCents(r.original_value) || 0;
  const periodAccCents = moneyToCents(r.period_accumulated) || 0;
  const nbvCents = moneyToCents(r.net_book_value) || 0;
  const financeNbvCents = Math.max(0, originalCents - periodAccCents);
  const differenceCents = nbvCents - financeNbvCents;
  const included = isIncludedInLedger(r.start_date, r.status, periodEnd);
  return {
    included,
    originalCents,
    financeNbvCents,
    differenceCents,
    row: [
      r.card_no,
      r.name,
      assetCategoryLabel(r.category),
      assetStatusLabel(r.status),
      r.start_date.slice(0, 10),
      r.original_value,
      r.accumulated_depreciation,
      r.net_book_value,
      included ? '是' : '否',
      centsToMoney(financeNbvCents),
      centsToMoney(differenceCents),
    ],
  };
}
