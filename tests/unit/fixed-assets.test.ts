/**
 * fixed-assets 纯函数单元测试：常量/错误码、calc（金额分/折旧/期末日期/时间）、API 契约（查询/参数/请求体/导入行宽松归一）、
 * SSR 表单 schema 与 parseImportCsv、import-match（rowError）、view-model 标签/色调/行 → 视图。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  ASSET_CATEGORIES,
  ASSET_CATEGORY_LABELS,
  ASSET_STATUSES,
  ASSET_STATUS_LABELS,
  CHANGE_STATUSES,
  CHANGE_STATUS_LABELS,
  CHANGE_TYPES,
  CHANGE_TYPE_LABELS,
  DEPRECIATION_METHODS,
  DEPRECIATION_METHOD_LABELS,
  FIXED_ASSET_COMMANDS,
  FIXED_ASSET_ERROR_CODES,
  HISTORY_ACTIONS,
  HISTORY_ACTION_LABELS,
  IMPORT_BATCH_STATUSES,
  IMPORT_BATCH_STATUS_LABELS,
  IMPORT_CSV_COLUMNS,
  IMPORT_MATCH_TYPES,
  IMPORT_MATCH_TYPE_LABELS,
  IMPORT_ROW_STATUSES,
  IMPORT_ROW_STATUS_LABELS,
  INVENTORY_ITEM_RESULTS,
  INVENTORY_ITEM_RESULT_LABELS,
  INVENTORY_STATUSES,
  INVENTORY_STATUS_LABELS,
  RECONCILIATION_STATUSES,
  RECONCILIATION_STATUS_LABELS,
} from '../../server/modules/fixed-assets/constants.js';
import {
  assetListPageQuerySchema,
  assetStatusBodySchema,
  batchDepreciateBodySchema,
  changeDecisionBodySchema,
  changeIdParamSchema,
  createAssetBodySchema,
  createChangeBodySchema,
  createImportBatchBodySchema,
  createInventoryBodySchema,
  createReconciliationBodySchema,
  depreciateBodySchema,
  importBatchIdParamSchema,
  importRowInputSchema,
  inventoryIdParamSchema,
  inventoryItemCheckBodySchema,
  listAssetsQuerySchema,
  listChangesQuerySchema,
  listImportBatchesQuerySchema,
  listInventoriesQuerySchema,
  listReconciliationsQuerySchema,
  reconciliationIdParamSchema,
  updateAssetBodySchema,
} from '../../server/modules/fixed-assets/schema.js';
import {
  assetFormSchema,
  batchDepreciateFormSchema,
  changeFormSchema,
  depreciateFormSchema,
  importFormSchema,
  inventoryActionFormSchema,
  inventoryFormSchema,
  inventoryItemFormSchema,
  parseImportCsv,
  reconciliationActionFormSchema,
  reconciliationFormSchema,
} from '../../server/modules/fixed-assets/schema-forms.js';
import {
  centsToMoney,
  computeMonthlyDepreciation,
  formatDateTime,
  moneyToCents,
  periodEndDate,
  shanghaiToday,
} from '../../server/modules/fixed-assets/calc.js';
import { CARD_NO_RE, rowError } from '../../server/modules/fixed-assets/import-match.js';
import type { ImportRowRow } from '../../server/modules/fixed-assets/repository-imports.js';

function impRow(overrides: Partial<ImportRowRow> = {}): ImportRowRow {
  return {
    id: 11,
    batch_id: 'FIM-ABCDEF1234567890ABCD',
    row_no: 1,
    card_no: 'FA-2026-001',
    asset_name: '彩色多普勒超声诊断仪',
    category: 'medical_equipment',
    original_value: '120000.00',
    residual_rate: '5.00',
    useful_life_years: 10,
    depreciation_method: 'straight_line',
    start_date: '2026-01-01',
    using_department: '超声科',
    responsible_person: '王工',
    status: 'matched',
    match_type: 'one_to_one',
    matched_asset_id: 'FA-ABCDEF1234567890ABCD',
    matched_asset_card_no: 'FA-2026-001',
    created_asset_id: null,
    created_asset_card_no: null,
    error_message: '',
    created_at: new Date('2026-01-02T03:04:05Z'),
    updated_at: new Date('2026-01-02T03:04:05Z'),
    ...overrides,
  };
}

describe('fixed-assets 常量：枚举中文标签与命令名/错误码完整', () => {
  it('每个枚举值都有非空中文标签；错误码映射到 shared/errors', () => {
    for (const v of ASSET_CATEGORIES) expect(ASSET_CATEGORY_LABELS[v]).toBeTruthy();
    for (const v of ASSET_STATUSES) expect(ASSET_STATUS_LABELS[v]).toBeTruthy();
    for (const v of DEPRECIATION_METHODS) expect(DEPRECIATION_METHOD_LABELS[v]).toBeTruthy();
    for (const v of HISTORY_ACTIONS) expect(HISTORY_ACTION_LABELS[v]).toBeTruthy();
    for (const v of CHANGE_TYPES) expect(CHANGE_TYPE_LABELS[v]).toBeTruthy();
    for (const v of CHANGE_STATUSES) expect(CHANGE_STATUS_LABELS[v]).toBeTruthy();
    for (const v of INVENTORY_STATUSES) expect(INVENTORY_STATUS_LABELS[v]).toBeTruthy();
    for (const v of INVENTORY_ITEM_RESULTS) expect(INVENTORY_ITEM_RESULT_LABELS[v]).toBeTruthy();
    for (const v of IMPORT_BATCH_STATUSES) expect(IMPORT_BATCH_STATUS_LABELS[v]).toBeTruthy();
    for (const v of IMPORT_ROW_STATUSES) expect(IMPORT_ROW_STATUS_LABELS[v]).toBeTruthy();
    for (const v of IMPORT_MATCH_TYPES) expect(IMPORT_MATCH_TYPE_LABELS[v]).toBeTruthy();
    for (const v of RECONCILIATION_STATUSES) expect(RECONCILIATION_STATUS_LABELS[v]).toBeTruthy();
    expect(FIXED_ASSET_ERROR_CODES.ASSET_NOT_FOUND).toBe(ERROR_CODES.FINANCE_ASSET_NOT_FOUND);
    expect(FIXED_ASSET_ERROR_CODES.CHANGE_NOT_FOUND).toBe('FIXED_ASSET_CHANGE_NOT_FOUND');
    expect(FIXED_ASSET_ERROR_CODES.INVENTORY_NOT_FOUND).toBe('FIXED_ASSET_INVENTORY_NOT_FOUND');
    expect(FIXED_ASSET_ERROR_CODES.IMPORT_BATCH_NOT_FOUND).toBe('FIXED_ASSET_IMPORT_BATCH_NOT_FOUND');
    expect(FIXED_ASSET_ERROR_CODES.RECONCILIATION_NOT_FOUND).toBe('FIXED_ASSET_RECONCILIATION_NOT_FOUND');
    expect(FIXED_ASSET_COMMANDS.ASSET_CREATE).toBe('fixed_asset.create');
    expect(FIXED_ASSET_COMMANDS.DEPRECIATION_ACCRUE).toBe('fixed_asset.depreciate');
    expect(FIXED_ASSET_COMMANDS.CHANGE_APPROVE).toBe('fixed_asset.change.approve');
    expect(FIXED_ASSET_COMMANDS.INVENTORY_CHECK).toBe('fixed_asset.inventory.check');
    expect(FIXED_ASSET_COMMANDS.IMPORT_PROCESS).toBe('fixed_asset.import.process');
    expect(FIXED_ASSET_COMMANDS.RECONCILIATION_COMPUTE).toBe('fixed_asset.reconciliation.compute');
    expect(IMPORT_CSV_COLUMNS[0]).toBe('cardNo');
  });
});

const CREATED = new Date('2026-01-02T03:04:05Z');

describe('fixed-assets calc：时间/金额/期间期末/月度折旧（整数分）', () => {
  it('formatDateTime 固定 +08:00；shanghaiToday 跨日边界', () => {
    expect(formatDateTime(CREATED)).toBe('2026-01-02 11:04');
    expect(formatDateTime('2026-01-02T03:04:05Z')).toBe('2026-01-02 11:04');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
    expect(shanghaiToday(new Date('2026-06-29T16:00:00Z'))).toBe('2026-06-30');
    expect(shanghaiToday(new Date('2026-06-29T15:59:59Z'))).toBe('2026-06-29');
  });

  it('moneyToCents / centsToMoney：整数分，支持负数与最多 2 位小数', () => {
    expect(moneyToCents('0')).toBe(0);
    expect(moneyToCents('12.5')).toBe(1250);
    expect(moneyToCents(' 123456789012.99 ')).toBe(12345678901299);
    expect(moneyToCents('-500.05')).toBe(-50005);
    expect(Number.isNaN(moneyToCents('1.234'))).toBe(true);
    expect(Number.isNaN(moneyToCents('abc'))).toBe(true);
    expect(centsToMoney(0)).toBe('0.00');
    expect(centsToMoney(1250)).toBe('12.50');
    expect(centsToMoney(-50005)).toBe('-500.05');
    expect(centsToMoney(15833)).toBe('158.33');
  });

  it('periodEndDate：YYYY-MM → 期末日期（含闰年/12 月/非法期间）', () => {
    expect(periodEndDate('2026-01')).toBe('2026-01-31');
    expect(periodEndDate('2026-02')).toBe('2026-02-28');
    expect(periodEndDate('2024-02')).toBe('2024-02-29');
    expect(periodEndDate('2026-12')).toBe('2026-12-31');
    expect(periodEndDate('2026-13')).toBe('');
    expect(periodEndDate('bad')).toBe('');
  });

  it('computeMonthlyDepreciation：直线法 950.00 / 双倍余额 2000.00 / 尾差封顶 / 提足为 0', () => {
    const base = { originalValue: '120000.00', residualRate: '5.00', usefulLifeYears: 10, accumulatedDepreciation: '0.00', netBookValue: '120000.00' };
    expect(computeMonthlyDepreciation({ ...base, method: 'straight_line' })).toEqual({ amount: '950.00', accumulatedAfter: '950.00', netValueAfter: '119050.00', fullyDepreciated: false });
    expect(computeMonthlyDepreciation({ ...base, method: 'double_declining' })).toEqual({ amount: '2000.00', accumulatedAfter: '2000.00', netValueAfter: '118000.00', fullyDepreciated: false });
    const small = { originalValue: '10000.00', residualRate: '5.00', usefulLifeYears: 5, accumulatedDepreciation: '0.00', netBookValue: '10000.00' };
    // 应计折旧 9500.00 / 60 = 158.333… → 158.33；双倍 10000×2/60 = 333.33
    expect(computeMonthlyDepreciation({ ...small, method: 'straight_line' }).amount).toBe('158.33');
    expect(computeMonthlyDepreciation({ ...small, method: 'double_declining' }).amount).toBe('333.33');
    // 最后一期封顶至剩余应计折旧
    expect(computeMonthlyDepreciation({ ...small, method: 'straight_line', accumulatedDepreciation: '9500.00', netBookValue: '500.00' })).toEqual({ amount: '0.00', accumulatedAfter: '9500.00', netValueAfter: '500.00', fullyDepreciated: true });
    expect(computeMonthlyDepreciation({ ...small, method: 'straight_line', accumulatedDepreciation: '9441.67', netBookValue: '558.33' })).toEqual({ amount: '58.33', accumulatedAfter: '9500.00', netValueAfter: '500.00', fullyDepreciated: true });
    // 非法输入回退安全值
    expect(computeMonthlyDepreciation({ ...small, method: 'straight_line', originalValue: 'bad', residualRate: 'bad', usefulLifeYears: 0, accumulatedDepreciation: 'bad', netBookValue: 'bad' }).amount).toBe('0.00');
  });
});

describe('fixed-assets API schema：查询/参数/请求体/导入行宽松归一', () => {
  it('列表查询：默认 page=1/pageSize=20；枚举与范围校验；未知字段拒绝', () => {
    expect(listAssetsQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(listAssetsQuerySchema.parse({ q: ' 超声 ', category: 'vehicle', status: 'disposed', page: '2', pageSize: '10' })).toMatchObject({ q: '超声', category: 'vehicle', status: 'disposed', page: 2, pageSize: 10 });
    expect(listAssetsQuerySchema.safeParse({ status: 'bad' }).success).toBe(false);
    expect(listAssetsQuerySchema.safeParse({ category: 'bad' }).success).toBe(false);
    expect(listAssetsQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(listAssetsQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
    expect(listChangesQuerySchema.parse({ changeType: 'transfer', status: 'pending' })).toMatchObject({ page: 1, pageSize: 20 });
    expect(listChangesQuerySchema.safeParse({ changeType: 'bad' }).success).toBe(false);
    expect(listInventoriesQuerySchema.safeParse({ status: 'bad' }).success).toBe(false);
    expect(listImportBatchesQuerySchema.safeParse({ status: 'bad' }).success).toBe(false);
    expect(listReconciliationsQuerySchema.parse({ period: '2026-01', status: 'balanced' })).toMatchObject({ period: '2026-01', status: 'balanced' });
    expect(listReconciliationsQuerySchema.safeParse({ period: '2026-13' }).success).toBe(false);
  });

  it('路径参数校验：FA-/FAC-/FAI-/FIM-/FAR- 前缀与 strict', () => {
    expect(changeIdParamSchema.safeParse({ id: 'FAC-ABCDEF123456' }).success).toBe(true);
    expect(changeIdParamSchema.safeParse({ id: 'FA-ABCDEF123456' }).success).toBe(false);
    expect(changeIdParamSchema.safeParse({ id: 'FAC-ABCDEF123456', extra: 1 }).success).toBe(false);
    expect(inventoryIdParamSchema.safeParse({ id: 'FAI-ABCDEF123456' }).success).toBe(true);
    expect(importBatchIdParamSchema.safeParse({ id: 'FIM-ABCDEF123456' }).success).toBe(true);
    expect(reconciliationIdParamSchema.safeParse({ id: 'FAR-ABCDEF123456' }).success).toBe(true);
  });

  it('卡片请求体：默认值、cardNo 留空归一 undefined、expectedVersion 必填、未知字段拒绝', () => {
    const a = createAssetBodySchema.parse({ name: ' 超声仪 ', startDate: '2026-01-01' });
    expect(a.cardNo).toBeUndefined();
    expect(a).toMatchObject({ name: '超声仪', category: 'medical_equipment', originalValue: '0', residualRate: '5.00', usefulLifeYears: 5, depreciationMethod: 'straight_line', usingDepartment: '', responsiblePerson: '', equipmentId: null, status: 'in_use', remark: '' });
    expect(createAssetBodySchema.parse({ name: 'x', startDate: '2026-01-01', cardNo: '', originalValue: '', residualRate: '' })).toMatchObject({ originalValue: '0', residualRate: '5.00' });
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', cardNo: 'A' }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', originalValue: '1.234' }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', residualRate: '101' }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', usefulLifeYears: 0 }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', usefulLifeYears: 101 }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-02-30' }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', equipmentId: 'CT-00000001' }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', equipmentId: 'EQ-00000001' }).success).toBe(true);
    expect(createAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', extra: 1 }).success).toBe(false);
    expect(updateAssetBodySchema.safeParse({ name: 'x', startDate: '2026-01-01', cardNo: 'FA-01' }).success).toBe(false);
    expect(updateAssetBodySchema.parse({ name: 'x', startDate: '2026-01-01', cardNo: 'FA-01', expectedVersion: '4' })).toMatchObject({ expectedVersion: 4, cardNo: 'FA-01', status: 'in_use' });
    expect(assetStatusBodySchema.parse({ expectedVersion: 1, status: 'idle' })).toEqual({ expectedVersion: 1, status: 'idle', comment: '' });
    expect(assetStatusBodySchema.safeParse({ expectedVersion: 1, status: 'bad' }).success).toBe(false);
    expect(depreciateBodySchema.parse({ period: '2026-01' })).toEqual({ period: '2026-01', note: '' });
    expect(depreciateBodySchema.safeParse({ period: '2026-13' }).success).toBe(false);
    expect(batchDepreciateBodySchema.parse({ period: '2026-01' })).toEqual({ period: '2026-01', note: '' });
    expect(batchDepreciateBodySchema.safeParse({ period: '2026-13' }).success).toBe(false);
    expect(batchDepreciateBodySchema.safeParse({ period: '2026-01', note: 'x'.repeat(501) }).success).toBe(false);
    expect(batchDepreciateBodySchema.safeParse({ period: '2026-01', extra: 1 }).success).toBe(false);
  });

  it('台账请求体：变更/盘点/对账/导入批次（行 1–500）', () => {
    const chg = createChangeBodySchema.parse({ assetId: 'FA-ABCDEF123456', changeType: 'transfer', reason: ' 调拨 ' });
    expect(chg).toMatchObject({ assetId: 'FA-ABCDEF123456', changeType: 'transfer', targetAssetId: null, amount: '0', reason: '调拨', toDepartment: '', allocatedAmount: null, allocationRatio: null });
    // 0020 分摊：拆分/合并可带 allocatedAmount / allocationRatio；比例上限 100；空串归一 null
    const split = createChangeBodySchema.parse({ assetId: 'FA-ABCDEF123456', changeType: 'split', targetAssetId: 'FA-ABCDEF654321', amount: '4000.00', allocatedAmount: '4000.00', allocationRatio: '40', reason: '拆分' });
    expect(split).toMatchObject({ changeType: 'split', amount: '4000.00', allocatedAmount: '4000.00', allocationRatio: '40' });
    expect(createChangeBodySchema.parse({ assetId: 'FA-ABCDEF123456', changeType: 'merge', amount: '0', allocatedAmount: '', allocationRatio: '', reason: '合并' })).toMatchObject({ allocatedAmount: null, allocationRatio: null });
    expect(createChangeBodySchema.safeParse({ assetId: 'FA-ABCDEF123456', changeType: 'split', amount: '4000.00', allocationRatio: '100.01', reason: '拆分' }).success).toBe(false);
    expect(createChangeBodySchema.safeParse({ assetId: 'FA-ABCDEF123456', changeType: 'split', amount: '4000.00', allocatedAmount: '-1', reason: '拆分' }).success).toBe(false);
    expect(createChangeBodySchema.safeParse({ assetId: 'FA-ABCDEF123456', changeType: 'bad', reason: 'x' }).success).toBe(false);
    expect(createChangeBodySchema.safeParse({ assetId: 'FA-ABCDEF123456', changeType: 'transfer', reason: '' }).success).toBe(false);
    expect(createChangeBodySchema.safeParse({ assetId: 'FAC-ABCDEF123456', changeType: 'transfer', reason: 'x' }).success).toBe(false);
    expect(changeDecisionBodySchema.parse({})).toEqual({ comment: '' });
    expect(changeDecisionBodySchema.parse({ expectedVersion: '2', comment: '同意' })).toEqual({ expectedVersion: 2, comment: '同意' });
    expect(createInventoryBodySchema.parse({ title: ' 盘点 ' })).toEqual({ title: '盘点', remark: '' });
    expect(createInventoryBodySchema.safeParse({ title: '' }).success).toBe(false);
    expect(inventoryItemCheckBodySchema.parse({ result: 'matched' })).toEqual({ result: 'matched', actualLocation: '', remark: '' });
    expect(inventoryItemCheckBodySchema.safeParse({ result: 'pending' }).success).toBe(false);
    expect(createReconciliationBodySchema.parse({ title: ' 对账 ', period: '2026-01' })).toEqual({ title: '对账', period: '2026-01', note: '' });
    expect(createReconciliationBodySchema.safeParse({ title: '对账', period: '2026-1' }).success).toBe(false);
    expect(createImportBatchBodySchema.safeParse({ batchNo: 'IMP-1', rows: [] }).success).toBe(false);
    expect(createImportBatchBodySchema.parse({ batchNo: ' IMP-1 ', rows: [{ assetName: 'x' }] })).toMatchObject({ batchNo: 'IMP-1', sourceFilename: '', remark: '' });
    // 0020 导入模式仅 merge_by_card_no：显式允许，其他值 400
    expect(createImportBatchBodySchema.parse({ batchNo: 'IMP-1', rows: [{ assetName: 'x' }], importMode: 'merge_by_card_no' }).importMode).toBe('merge_by_card_no');
    expect(createImportBatchBodySchema.safeParse({ batchNo: 'IMP-1', rows: [{}], importMode: 'replace_all' }).success).toBe(false);
    expect(createImportBatchBodySchema.safeParse({ batchNo: 'IMP-1', rows: [{}], importMode: 'one_to_one' }).success).toBe(false);
    expect(createImportBatchBodySchema.safeParse({ batchNo: 'IMP-1', rows: Array.from({ length: 501 }, () => ({})) }).success).toBe(false);
  });

  it('导入行宽松归一：中文标签/枚举映射；非法金额/日期/枚举/年限落库为 null', () => {
    const ok = importRowInputSchema.parse({
      cardNo: ' FA-2026-001 ', assetName: ' 超声仪 ', category: '医疗设备', originalValue: '120000.00', residualRate: '5', usefulLifeYears: '10', depreciationMethod: '年限平均法', startDate: '2026-01-01', usingDepartment: ' 超声科 ', responsiblePerson: '王工',
    });
    expect(ok).toEqual({ cardNo: 'FA-2026-001', assetName: '超声仪', category: 'medical_equipment', originalValue: '120000.00', residualRate: '5', usefulLifeYears: 10, depreciationMethod: 'straight_line', startDate: '2026-01-01', usingDepartment: '超声科', responsiblePerson: '王工' });
    expect(importRowInputSchema.parse({ category: '双倍余额递减法', depreciationMethod: '双倍余额递减法' })).toMatchObject({ category: null, depreciationMethod: 'double_declining' });
    expect(importRowInputSchema.parse({ category: '通用设备', depreciationMethod: '直线法' })).toMatchObject({ category: 'general_equipment', depreciationMethod: 'straight_line' });
    expect(importRowInputSchema.parse({ category: 'bogus', originalValue: 'abc', residualRate: '101', usefulLifeYears: '0', startDate: '2026-02-30', depreciationMethod: 'bogus' })).toMatchObject({ category: null, originalValue: null, residualRate: null, usefulLifeYears: null, startDate: null, depreciationMethod: null });
    expect(importRowInputSchema.parse({})).toEqual({ cardNo: '', assetName: '', category: null, originalValue: null, residualRate: null, usefulLifeYears: null, depreciationMethod: null, startDate: null, usingDepartment: '', responsiblePerson: '' });
    expect(importRowInputSchema.safeParse({ extra: '1' }).success).toBe(false);
  });

  it('SSR 页面查询：空串丢弃；非法枚举回退 undefined（不 400）', () => {
    expect(assetListPageQuerySchema.parse({ q: '', category: '', status: '', page: '', pageSize: '' })).toMatchObject({ page: 1, pageSize: 20, category: undefined, status: undefined });
    expect(assetListPageQuerySchema.parse({ category: 'bogus', status: 'bogus' })).toMatchObject({ category: undefined, status: undefined });
    expect(assetListPageQuerySchema.parse({ status: 'idle', page: '2' })).toMatchObject({ status: 'idle', page: 2 });
  });
});

describe('fixed-assets SSR 表单 schema 与 parseImportCsv', () => {
  it('表单 schema：默认值/必填/盘点结果 pending 拒绝/导入批次字段', () => {
    const parsedForm = assetFormSchema.parse({ name: '超声仪', startDate: '2026-01-01' });
    expect(parsedForm.cardNo).toBeUndefined();
    expect(parsedForm).toMatchObject({ category: 'medical_equipment', originalValue: '0', residualRate: '5.00', usefulLifeYears: 5, depreciationMethod: 'straight_line', status: 'in_use', remark: '' });
    expect(assetFormSchema.parse({ name: 'x', startDate: '2026-01-01', expectedVersion: '2', cardNo: 'FA-01' })).toMatchObject({ expectedVersion: 2, cardNo: 'FA-01' });
    expect(assetFormSchema.safeParse({ name: 'x', startDate: '2026-01-01', expectedVersion: '' }).success).toBe(false);
    expect(assetFormSchema.safeParse({ name: 'x', startDate: '2026-01-01', extra: '1' }).success).toBe(false);
    expect(depreciateFormSchema.parse({ period: '2026-01' })).toEqual({ period: '2026-01', note: '' });
    expect(batchDepreciateFormSchema.parse({ period: '2026-01' })).toEqual({ period: '2026-01', note: '' });
    expect(batchDepreciateFormSchema.safeParse({ period: '2026-13' }).success).toBe(false);
    expect(batchDepreciateFormSchema.parse({ period: '2026-01', note: ' 批量 ', _idempotencyKey: 'k1' })).toEqual({ period: '2026-01', note: '批量', _idempotencyKey: 'k1' });
    const chgForm = changeFormSchema.parse({ assetId: 'FA-ABCDEF123456', changeType: 'dispose', reason: '报废' });
    expect(chgForm).toMatchObject({ amount: '0', targetAssetId: null, allocatedAmount: null, allocationRatio: null });
    expect(changeFormSchema.parse({ assetId: 'FA-ABCDEF123456', changeType: 'split', amount: '100.00', allocatedAmount: '100.00', allocationRatio: '10', reason: '拆分' })).toMatchObject({ allocatedAmount: '100.00', allocationRatio: '10' });
    expect(changeFormSchema.safeParse({ assetId: 'FA-ABCDEF123456', changeType: 'split', amount: '100.00', allocationRatio: '100.01', reason: '拆分' }).success).toBe(false);
    expect(changeFormSchema.parse({ assetId: 'FA-ABCDEF123456', changeType: 'merge', allocatedAmount: '', allocationRatio: '', reason: '合并' })).toMatchObject({ amount: '0', allocatedAmount: null, allocationRatio: null });
    expect(inventoryFormSchema.parse({ title: '盘点' })).toEqual({ title: '盘点', remark: '' });
    expect(inventoryActionFormSchema.parse({})).toEqual({});
    expect(inventoryItemFormSchema.safeParse({ result: 'pending' }).success).toBe(false);
    expect(inventoryItemFormSchema.parse({ result: 'missing' })).toEqual({ result: 'missing', actualLocation: '', remark: '' });
    expect(importFormSchema.parse({ batchNo: 'IMP-1' })).toEqual({ batchNo: 'IMP-1', sourceFilename: '', remark: '', rowsText: '' });
    expect(importFormSchema.parse({ batchNo: 'IMP-1', importMode: 'merge_by_card_no' })).toMatchObject({ importMode: 'merge_by_card_no' });
    expect(importFormSchema.safeParse({ batchNo: 'IMP-1', importMode: 'replace_all' }).success).toBe(false);
    expect(reconciliationFormSchema.parse({ title: '对账', period: '2026-01' })).toEqual({ title: '对账', period: '2026-01', note: '' });
    expect(reconciliationActionFormSchema.parse({ expectedVersion: '3' })).toEqual({ expectedVersion: 3 });
  });

  it('parseImportCsv：中文表头别名映射；默认列序；Tab 分隔；引号转义；注释/空行跳过', () => {
    const csv = '# 注释行\n卡片编号,资产名称,资产分类,原值,残值率,使用年限,折旧方法,启用日期,使用科室,责任人\nFA-2026-001,超声仪,医疗设备,120000.00,5.00,10,年限平均法,2026-01-01,超声科,王工\n\n';
    const r1 = parseImportCsv(csv);
    expect(r1.error).toBeNull();
    expect(r1.rows).toEqual([{ cardNo: 'FA-2026-001', assetName: '超声仪', category: 'medical_equipment', originalValue: '120000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'straight_line', startDate: '2026-01-01', usingDepartment: '超声科', responsiblePerson: '王工' }]);
    const r2 = parseImportCsv('FA-2026-002,DR,general_equipment,5000,5,5,straight_line,2026-02-01,放射科,李工');
    expect(r2.error).toBeNull();
    expect(r2.rows[0]).toMatchObject({ cardNo: 'FA-2026-002', assetName: 'DR', category: 'general_equipment', originalValue: '5000', residualRate: '5', usefulLifeYears: 5, depreciationMethod: 'straight_line', startDate: '2026-02-01', usingDepartment: '放射科', responsiblePerson: '李工' });
    const tsv = parseImportCsv('cardNo\tassetName\toriginalValue\nFA-2026-003\t"CT ""A"", B"\t8000.50');
    expect(tsv.error).toBeNull();
    expect(tsv.rows[0]).toMatchObject({ cardNo: 'FA-2026-003', assetName: 'CT "A", B', originalValue: '8000.50', category: null, startDate: null });
  });

  it('parseImportCsv：空文本 / 仅表头 / 超过 500 行返回错误', () => {
    expect(parseImportCsv('  \n# only comment\n')).toEqual({ rows: [], error: '请粘贴至少一行导入数据（CSV/TSV）' });
    expect(parseImportCsv('cardNo,assetName\n')).toEqual({ rows: [], error: 'CSV 仅包含表头，没有数据行' });
    const many = Array.from({ length: 501 }, (_, i) => `FA-${i},n${i}`).join('\n');
    expect(parseImportCsv(many)).toEqual({ rows: [], error: '单次导入最多 500 行，请拆分批次' });
  });
});

describe('fixed-assets import-match：rowError', () => {
  it('CARD_NO_RE 与 rowError 截断 1000 字', () => {
    expect(CARD_NO_RE.test('FA-2026-001')).toBe(true);
    expect(CARD_NO_RE.test('A')).toBe(false);
    expect(CARD_NO_RE.test('-bad')).toBe(false);
    const e = rowError(impRow(), 'x'.repeat(1200));
    expect(e).toMatchObject({ status: 'error', matchType: 'none', matchedAssetId: null, createdAssetId: null });
    expect(e.errorMessage.length).toBe(1000);
  });
});

