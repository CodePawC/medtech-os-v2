/**
 * fixed-assets CSV 导出服务（只读查询，无写入/审计/outbox；从 service.ts 拆出保持单文件 ≤400 行）：
 * - exportAssets：GET /api/v2/fixed-assets/export，与列表同筛选（q/分类/状态/使用科室）与排序，不分页；
 * - exportReconciliationDetail：GET /api/v2/fixed-assets/reconciliations/:id/export，复用 compute 口径
 *   （ledgerTotalsAsOf / financeTotalsAsOf / reconciliationCardRowsAsOf），两段式 CSV（汇总段 + 逐卡明细段）。
 */
import type pg from 'pg';
import { toCsv, csvDownloadHeaders, csvFilename } from '../../shared/csv.js';
import { centsToMoney, moneyToCents, periodEndDate } from './calc.js';
import { reconciliationNotFound } from './command-helpers.js';
import { listAssetsForExport } from './repository-export.js';
import { financeTotalsAsOf, ledgerTotalsAsOf, reconciliationCardRowsAsOf } from './repository-cards-options.js';
import { findReconciliationById } from './repository-reconciliations.js';
import type { ExportAssetsQuery } from './schema.js';
import {
  ASSET_CSV_HEADERS,
  RECONCILIATION_DETAIL_HEADERS,
  RECONCILIATION_SUMMARY_HEADERS,
  assetCsvRow,
  reconciliationCardDetail,
  reconciliationSummaryCells,
} from './view-model-csv.js';

export interface FixedAssetsCsvExport {
  readonly body: string;
  readonly headers: Record<string, string>;
  readonly rowCount: number;
}

/** 卡片台账 CSV（18 列）：与列表相同筛选与排序（updated_at DESC, id DESC），不分页。 */
export async function exportAssets(db: pg.Pool, query: ExportAssetsQuery, now: Date = new Date()): Promise<FixedAssetsCsvExport> {
  const rows = await listAssetsForExport(db, {
    q: query.q,
    category: query.category,
    status: query.status,
    usingDepartment: query.usingDepartment,
  });
  const body = toCsv(ASSET_CSV_HEADERS, rows.map(assetCsvRow));
  const headers = csvDownloadHeaders(csvFilename('fixed-assets', now));
  return { body, headers, rowCount: rows.length };
}

/**
 * 对账明细 CSV（两段式：汇总段 11 列 1 行 + 明细段 11 列逐卡；对账单不存在 404）：
 * - 汇总口径与 compute 完全一致（台账/财务合计取 ledgerTotalsAsOf / financeTotalsAsOf）；
 * - 逐卡列表 = 全库卡片（含未纳入卡片，含「是否纳入台账口径」列），按卡片编号升序；
 * - rowCount = 明细段卡片行数（不含两段表头与汇总行）。
 */
export async function exportReconciliationDetail(
  db: pg.Pool,
  id: string,
  now: Date = new Date(),
): Promise<FixedAssetsCsvExport> {
  const rec = await findReconciliationById(db, id);
  if (!rec) throw reconciliationNotFound();
  const periodEnd = periodEndDate(rec.period);
  const [ledger, finance, cards] = await Promise.all([
    ledgerTotalsAsOf(db, periodEnd),
    financeTotalsAsOf(db, rec.period, periodEnd),
    reconciliationCardRowsAsOf(db, rec.period),
  ]);
  const ledgerTotal = centsToMoney(moneyToCents(ledger.total) || 0);
  const financeTotal = centsToMoney(moneyToCents(finance.total) || 0);
  const difference = centsToMoney((moneyToCents(ledgerTotal) || 0) - (moneyToCents(financeTotal) || 0));
  const details = cards.map((r) => reconciliationCardDetail(r, periodEnd).row);

  const summaryCsv = toCsv(RECONCILIATION_SUMMARY_HEADERS, [
    reconciliationSummaryCells(rec, {
      ledgerCount: ledger.count,
      ledgerTotal,
      financeCount: finance.count,
      financeTotal,
      difference,
      periodEnd,
    }, now),
  ]);
  // 第二段去掉自身 BOM，保证整份文件只在首位出现一次 UTF-8 BOM
  const detailCsv = toCsv(RECONCILIATION_DETAIL_HEADERS, details).slice(1);
  const body = `${summaryCsv}${detailCsv}`;
  const headers = csvDownloadHeaders(csvFilename('fixed-asset-reconciliation', now));
  return { body, headers, rowCount: details.length };
}
