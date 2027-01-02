/**
 * fixed-assets 集成测试共享夹具：真实 PG app 角色 + buildApp + 四角色会话（admin/auditor/engineer/viewer）。
 * 0016 扩展表（变更/盘点/导入/对账）不属 auth-fixture 清理范围，且对 finance_fixed_assets 存在 FK RESTRICT，
 * 因此在 h.close() 之前必须先调用 cleanupFixedAssets（auth-fixture 的 cleanupTestData 会 DELETE finance_fixed_assets）。
 */
import { expect } from 'vitest';
import type pg from 'pg';
import {
  setupFinance,
  uniq,
  uniqCode,
  type FinanceCtx,
  type ApiResult,
} from './finance-fixture.js';

export { uniq, uniqCode };
export type { ApiResult };

export interface FixedAssetItem {
  id: string;
  cardNo: string;
  name: string;
  category: string;
  categoryLabel: string;
  originalValue: string;
  residualRate: string;
  usefulLifeYears: number;
  depreciationMethod: string;
  depreciationMethodLabel: string;
  accumulatedDepreciation: string;
  netBookValue: string;
  startDate: string;
  usingDepartment: string;
  responsiblePerson: string;
  equipmentId: string | null;
  equipmentName: string | null;
  status: string;
  statusLabel: string;
  remark: string;
  createdBy: string;
  createdByName: string;
  version: number;
  entryCount: number;
  lastPeriod: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HistoryItem {
  id: number;
  assetId: string;
  assetVersion: number;
  action: string;
  actionLabel: string;
  fromStatus: string | null;
  fromStatusLabel: string | null;
  toStatus: string;
  toStatusLabel: string;
  operatorId: string;
  operatorName: string;
  comment: string;
  decidedAt: string;
}

export interface DepreciationItem {
  id: string;
  assetId: string;
  assetName: string | null;
  assetCardNo: string | null;
  period: string;
  method: string;
  methodLabel: string;
  amount: string;
  accumulatedAfter: string;
  netValueAfter: string;
  note: string;
  createdBy: string;
  createdByName: string;
  version: number;
  createdAt: string;
}

export interface ChangeItem {
  id: string;
  assetId: string;
  assetCardNo: string;
  assetName: string;
  targetAssetId: string | null;
  targetCardNo: string | null;
  targetName: string | null;
  changeType: string;
  changeTypeLabel: string;
  fromDepartment: string;
  toDepartment: string;
  fromPerson: string;
  toPerson: string;
  amount: string;
  allocatedAmount: string;
  allocationRatio: string;
  reason: string;
  status: string;
  statusLabel: string;
  requestedBy: string;
  requestedByName: string;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string;
  decisionComment: string;
  version: number;
}

export interface InventoryItem {
  id: string;
  title: string;
  status: string;
  statusLabel: string;
  startedBy: string;
  startedByName: string;
  completedBy: string | null;
  completedByName: string | null;
  completedAt: string;
  remark: string;
  itemCount: number;
  checkedCount: number;
  mismatchCount: number;
  missingCount: number;
  version: number;
}

export interface InventoryItemRowItem {
  id: number;
  inventoryId: string;
  assetId: string;
  assetCardNo: string;
  assetName: string;
  expectedDepartment: string;
  actualLocation: string;
  result: string;
  resultLabel: string;
  checkedBy: string | null;
  checkedByName: string | null;
  checkedAt: string;
  remark: string;
}

export interface ImportBatchItem {
  id: string;
  batchNo: string;
  sourceFilename: string;
  importMode: string;
  importModeLabel: string;
  totalRows: number;
  matchedCount: number;
  createdCount: number;
  errorCount: number;
  status: string;
  statusLabel: string;
  remark: string;
  createdBy: string;
  createdByName: string;
  version: number;
}

export interface ImportRowItem {
  id: number;
  batchId: string;
  rowNo: number;
  cardNo: string;
  assetName: string;
  category: string | null;
  categoryLabel: string;
  originalValue: string | null;
  residualRate: string | null;
  usefulLifeYears: number | null;
  depreciationMethod: string | null;
  depreciationMethodLabel: string;
  startDate: string | null;
  usingDepartment: string;
  responsiblePerson: string;
  status: string;
  statusLabel: string;
  matchType: string;
  matchTypeLabel: string;
  matchedAssetId: string | null;
  matchedAssetCardNo: string | null;
  createdAssetId: string | null;
  createdAssetCardNo: string | null;
  errorMessage: string;
}

export interface ReconciliationItem {
  id: string;
  title: string;
  period: string;
  status: string;
  statusLabel: string;
  ledgerCount: number;
  financeCount: number;
  ledgerTotal: string;
  financeTotal: string;
  difference: string;
  note: string;
  createdBy: string;
  createdByName: string;
  closedBy: string | null;
  closedByName: string | null;
  closedAt: string;
  version: number;
}

export interface FixedAssetsCtx extends FinanceCtx {
  createCard(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<FixedAssetItem>;
  createChange(overrides: Record<string, unknown>, token?: string, idem?: string): Promise<ChangeItem>;
  createInventory(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<InventoryItem>;
  createImportBatch(overrides: Record<string, unknown>, token?: string, idem?: string): Promise<ImportBatchItem>;
  createReconciliation(overrides: Record<string, unknown>, token?: string, idem?: string): Promise<ReconciliationItem>;
}

/** 清理 fixed-assets 全部数据（0016 扩展表按 FK 顺序 + 卡片/折旧 + 审计/outbox/幂等键）；必须在 h.close() 之前调用。 */
export async function cleanupFixedAssets(pool: pg.Pool): Promise<void> {
  await pool.query('DELETE FROM finance_fixed_asset_inventory_items');
  await pool.query('DELETE FROM finance_fixed_asset_inventories');
  await pool.query('DELETE FROM finance_fixed_asset_changes');
  await pool.query('DELETE FROM finance_fixed_asset_import_rows');
  await pool.query('DELETE FROM finance_fixed_asset_import_batches');
  await pool.query('DELETE FROM finance_fixed_asset_reconciliations');
  await pool.query('DELETE FROM finance_fixed_asset_history');
  await pool.query('DELETE FROM finance_depreciation_entries');
  await pool.query('DELETE FROM finance_fixed_assets');
  await pool.query(
    `DELETE FROM audit_logs WHERE entity LIKE 'finance_fixed_asset%' OR entity = 'finance_depreciation_entry' OR action LIKE 'fixed_asset%'`,
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity LIKE 'finance_fixed_asset%' OR entity = 'finance_depreciation_entry' OR event_type LIKE 'fixed_asset%'`,
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'fixed_asset.%'`);
}

export async function setupFixedAssets(): Promise<FixedAssetsCtx> {
  const base = await setupFinance();
  const { admin, engineer, call } = base;

  const createCard: FixedAssetsCtx['createCard'] = async (overrides = {}, token = engineer, idem) => {
    const res = await call<{ item: FixedAssetItem }>('POST', '/api/v2/fixed-assets', token, { cardNo: uniqCode('FA'), name: uniq('固定资产'), startDate: '2026-01-01', ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createChange: FixedAssetsCtx['createChange'] = async (overrides, token = engineer, idem) => {
    const res = await call<{ item: ChangeItem }>('POST', '/api/v2/fixed-assets/changes', token, overrides, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createInventory: FixedAssetsCtx['createInventory'] = async (overrides = {}, token = engineer, idem) => {
    const res = await call<{ item: InventoryItem }>('POST', '/api/v2/fixed-assets/inventories', token, { title: uniq('盘点单'), ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createImportBatch: FixedAssetsCtx['createImportBatch'] = async (overrides, token = engineer, idem) => {
    const res = await call<{ item: ImportBatchItem }>('POST', '/api/v2/fixed-assets/import-batches', token, { batchNo: uniqCode('IMP'), ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createReconciliation: FixedAssetsCtx['createReconciliation'] = async (overrides, token = engineer, idem) => {
    const res = await call<{ item: ReconciliationItem }>('POST', '/api/v2/fixed-assets/reconciliations', token, { title: uniq('对账单'), period: '2026-01', ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  return { ...base, admin, createCard, createChange, createInventory, createImportBatch, createReconciliation };
}
