/**
 * fixed-assets 单元测试（2/2）：view-model 标签/色调/行 → 视图。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  assetCategoryLabel,
  assetStatusLabel,
  assetStatusTone,
  changeStatusLabel,
  changeStatusTone,
  changeTypeLabel,
  depreciationMethodLabel,
  historyActionLabel,
  importBatchStatusLabel,
  importBatchStatusTone,
  importMatchTypeLabel,
  importRowStatusLabel,
  importRowStatusTone,
  inventoryItemResultLabel,
  inventoryResultTone,
  inventoryStatusLabel,
  inventoryStatusTone,
  reconciliationStatusLabel,
  reconciliationStatusTone,
  toAssetView,
  toBatchDepreciateResultVm,
  toChangeView,
  toDepreciationView,
  toHistoryView,
  toImportBatchView,
  toImportRowView,
  toInventoryItemView,
  toInventoryView,
  toReconciliationView,
} from '../../server/modules/fixed-assets/view-model.js';
import type { AssetRow, DepreciationRow, HistoryRow } from '../../server/modules/fixed-assets/repository-cards.js';
import type { ChangeRow } from '../../server/modules/fixed-assets/repository-changes.js';
import type { InventoryItemRow, InventoryRow } from '../../server/modules/fixed-assets/repository-inventories.js';
import type { ImportBatchRow, ImportRowRow } from '../../server/modules/fixed-assets/repository-imports.js';
import type { ReconciliationRow } from '../../server/modules/fixed-assets/repository-reconciliations.js';


const CREATED = new Date('2026-01-02T03:04:05Z');

function faRow(overrides: Partial<AssetRow> = {}): AssetRow {
  return {
    id: 'FA-ABCDEF1234567890ABCD',
    card_no: 'FA-2026-001',
    name: '彩色多普勒超声诊断仪',
    category: 'medical_equipment',
    original_value: '120000.00',
    residual_rate: '5.00',
    useful_life_years: 10,
    depreciation_method: 'straight_line',
    accumulated_depreciation: '950.00',
    net_book_value: '119050.00',
    start_date: '2026-01-01',
    using_department: '超声科',
    responsible_person: '王工',
    equipment_id: null,
    equipment_name: null,
    status: 'in_use',
    remark: '',
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 2,
    entry_count: 1,
    last_period: '2026-01',
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function dprRow(overrides: Partial<DepreciationRow> = {}): DepreciationRow {
  return {
    id: 'DPR-ABCDEF1234567890ABCD',
    asset_id: 'FA-ABCDEF1234567890ABCD',
    asset_name: '彩色多普勒超声诊断仪',
    asset_card_no: 'FA-2026-001',
    period: '2026-01',
    method: 'straight_line',
    amount: '950.00',
    accumulated_after: '950.00',
    net_value_after: '119050.00',
    note: '1 月计提',
    created_by: 'USR-T-ENG',
    created_by_name: '工程师',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function histRow(overrides: Partial<HistoryRow> = {}): HistoryRow {
  return {
    id: 1,
    asset_id: 'FA-ABCDEF1234567890ABCD',
    asset_version: 1,
    action: 'create',
    from_status: null,
    to_status: 'in_use',
    operator_id: 'USR-T-ADMIN',
    operator_name: '系统管理员',
    comment: '新建固定资产卡片',
    decided_at: CREATED,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function chgRow(overrides: Partial<ChangeRow> = {}): ChangeRow {
  return {
    id: 'FAC-ABCDEF1234567890ABCD',
    asset_id: 'FA-ABCDEF1234567890ABCD',
    asset_card_no: 'FA-2026-001',
    asset_name: '彩色多普勒超声诊断仪',
    target_asset_id: null,
    target_card_no: null,
    target_name: null,
    change_type: 'transfer',
    from_department: '超声科',
    to_department: '影像科',
    from_person: '王工',
    to_person: '李工',
    amount: '0.00',
    allocated_amount: '0.00',
    allocation_ratio: '0.00',
    reason: '科室调整',
    status: 'pending',
    requested_by: 'USR-T-ENG',
    requested_by_name: '工程师',
    decided_by: null,
    decided_by_name: null,
    decided_at: null,
    decision_comment: '',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function invRow(overrides: Partial<InventoryRow> = {}): InventoryRow {
  return {
    id: 'FAI-ABCDEF1234567890ABCD',
    title: '2026 年度固定资产盘点',
    status: 'in_progress',
    started_by: 'USR-T-ENG',
    started_by_name: '工程师',
    completed_by: null,
    completed_by_name: null,
    completed_at: null,
    remark: '',
    item_count: 3,
    checked_count: 1,
    mismatch_count: 0,
    missing_count: 0,
    version: 2,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function invItemRow(overrides: Partial<InventoryItemRow> = {}): InventoryItemRow {
  return {
    id: 7,
    inventory_id: 'FAI-ABCDEF1234567890ABCD',
    asset_id: 'FA-ABCDEF1234567890ABCD',
    asset_card_no: 'FA-2026-001',
    asset_name: '彩色多普勒超声诊断仪',
    expected_department: '超声科',
    actual_location: '超声科 3 诊室',
    result: 'matched',
    checked_by: 'USR-T-ENG',
    checked_by_name: '工程师',
    checked_at: CREATED,
    remark: '',
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function impBatchRow(overrides: Partial<ImportBatchRow> = {}): ImportBatchRow {
  return {
    id: 'FIM-ABCDEF1234567890ABCD',
    batch_no: 'IMP-2026-001',
    source_filename: 'fixed-assets.csv',
    import_mode: 'merge_by_card_no',
    total_rows: 2,
    matched_count: 1,
    created_count: 1,
    error_count: 0,
    status: 'completed',
    remark: '',
    created_by: 'USR-T-ENG',
    created_by_name: '工程师',
    version: 2,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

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
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function recRow(overrides: Partial<ReconciliationRow> = {}): ReconciliationRow {
  return {
    id: 'FAR-ABCDEF1234567890ABCD',
    title: '2026-01 固定资产对账',
    period: '2026-01',
    status: 'balanced',
    ledger_count: 2,
    finance_count: 2,
    ledger_total: '125000.00',
    finance_total: '125000.00',
    difference: '0.00',
    note: '',
    created_by: 'USR-T-ENG',
    created_by_name: '工程师',
    closed_by: null,
    closed_by_name: null,
    closed_at: null,
    version: 2,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}


describe('fixed-assets view-model：标签/色调/行 → 视图', () => {
  it('标签函数：未知值回退原值；色调映射', () => {
    expect(assetCategoryLabel('software')).toBe('软件');
    expect(assetCategoryLabel('unknown')).toBe('unknown');
    expect(assetStatusLabel('disposed')).toBe('已处置');
    expect(depreciationMethodLabel('double_declining')).toBe('双倍余额递减法');
    expect(historyActionLabel('disposal')).toBe('处置');
    expect(changeTypeLabel('revalue')).toBe('重估原值');
    expect(changeStatusLabel('approved')).toBe('已批准');
    expect(inventoryStatusLabel('in_progress')).toBe('盘点中');
    expect(inventoryItemResultLabel('missing')).toBe('盘亏');
    expect(importBatchStatusLabel('completed')).toBe('已完成');
    expect(importRowStatusLabel('created')).toBe('已新建');
    expect(importMatchTypeLabel('one_to_many')).toBe('一对多');
    expect(reconciliationStatusLabel('unbalanced')).toBe('不平衡');
    expect(assetStatusTone('in_use')).toBe('ok');
    expect(assetStatusTone('idle')).toBe('info');
    expect(assetStatusTone('pending_scrap')).toBe('warn');
    expect(assetStatusTone('disposed')).toBe('muted');
    expect(changeStatusTone('approved')).toBe('ok');
    expect(changeStatusTone('rejected')).toBe('danger');
    expect(changeStatusTone('cancelled')).toBe('muted');
    expect(changeStatusTone('pending')).toBe('warn');
    expect(inventoryStatusTone('completed')).toBe('ok');
    expect(inventoryStatusTone('in_progress')).toBe('info');
    expect(inventoryStatusTone('cancelled')).toBe('muted');
    expect(inventoryStatusTone('draft')).toBe('warn');
    expect(inventoryResultTone('matched')).toBe('ok');
    expect(inventoryResultTone('mismatch')).toBe('danger');
    expect(inventoryResultTone('missing')).toBe('danger');
    expect(inventoryResultTone('surplus')).toBe('warn');
    expect(inventoryResultTone('pending')).toBe('muted');
    expect(importBatchStatusTone('completed')).toBe('ok');
    expect(importBatchStatusTone('processing')).toBe('info');
    expect(importBatchStatusTone('cancelled')).toBe('muted');
    expect(importBatchStatusTone('draft')).toBe('warn');
    expect(importRowStatusTone('matched')).toBe('ok');
    expect(importRowStatusTone('created')).toBe('ok');
    expect(importRowStatusTone('error')).toBe('danger');
    expect(importRowStatusTone('skipped')).toBe('muted');
    expect(importRowStatusTone('pending')).toBe('info');
    expect(reconciliationStatusTone('balanced')).toBe('ok');
    expect(reconciliationStatusTone('unbalanced')).toBe('danger');
    expect(reconciliationStatusTone('closed')).toBe('muted');
    expect(reconciliationStatusTone('in_progress')).toBe('info');
    expect(reconciliationStatusTone('draft')).toBe('warn');
  });

  it('toAssetView / toHistoryView / toDepreciationView：字段、显示名回退、日期格式', () => {
    const a = toAssetView(faRow({ created_by_name: undefined, start_date: new Date('2026-01-01T00:00:00Z') }));
    expect(a).toMatchObject({ id: 'FA-ABCDEF1234567890ABCD', cardNo: 'FA-2026-001', categoryLabel: '医疗设备', depreciationMethodLabel: '年限平均法', statusLabel: '在用', startDate: '2026-01-01', equipmentId: null, equipmentName: null, createdByName: 'USR-T-ADMIN', entryCount: 1, lastPeriod: '2026-01', version: 2, createdAt: '2026-01-02 11:04' });
    const h = toHistoryView(histRow({ id: 9 }));
    expect(h).toMatchObject({ id: 9, assetVersion: 1, actionLabel: '新建', fromStatus: null, fromStatusLabel: null, toStatusLabel: '在用', operatorName: '系统管理员', decidedAt: '2026-01-02 11:04' });
    const h2 = toHistoryView(histRow({ action: 'status_change', from_status: 'in_use', to_status: 'idle' }));
    expect(h2).toMatchObject({ actionLabel: '状态变更', fromStatusLabel: '在用', toStatusLabel: '闲置' });
    const d = toDepreciationView(dprRow({ created_by_name: undefined }));
    expect(d).toMatchObject({ methodLabel: '年限平均法', amount: '950.00', accumulatedAfter: '950.00', netValueAfter: '119050.00', createdByName: 'USR-T-ENG' });
  });

  it('toChangeView / toInventoryView / toInventoryItemView / 导入 / 对账行 → 视图', () => {
    const c = toChangeView(chgRow({ requested_by_name: undefined, decided_by: 'USR-T-ADMIN', decided_by_name: '系统管理员', decided_at: CREATED, status: 'approved' }));
    expect(c).toMatchObject({ changeTypeLabel: '调拨', statusLabel: '已批准', requestedByName: 'USR-T-ENG', decidedByName: '系统管理员', decidedAt: '2026-01-02 11:04', assetCardNo: 'FA-2026-001', targetAssetId: null, amount: '0.00' });
    expect(toChangeView(chgRow()).decidedByName).toBeNull();
    const inv = toInventoryView(invRow({ started_by_name: undefined, completed_by: 'USR-T-ADMIN', completed_by_name: '系统管理员', completed_at: CREATED, status: 'completed' }));
    expect(inv).toMatchObject({ statusLabel: '已完成', startedByName: 'USR-T-ENG', completedByName: '系统管理员', completedAt: '2026-01-02 11:04', itemCount: 3, checkedCount: 1, mismatchCount: 0, missingCount: 0 });
    const it = toInventoryItemView(invItemRow({ id: 7 }));
    expect(it).toMatchObject({ id: 7, assetCardNo: 'FA-2026-001', resultLabel: '相符', checkedByName: '工程师', checkedAt: '2026-01-02 11:04' });
    expect(toInventoryItemView(invItemRow({ result: 'pending', checked_by: null, checked_by_name: null, checked_at: null }))).toMatchObject({ resultLabel: '待盘点', checkedByName: null, checkedAt: '' });
    const b = toImportBatchView(impBatchRow({ created_by_name: undefined }));
    expect(b).toMatchObject({ batchNo: 'IMP-2026-001', statusLabel: '已完成', createdByName: 'USR-T-ENG', totalRows: 2, matchedCount: 1, createdCount: 1, errorCount: 0 });
    const r = toImportRowView(impRow({ category: null, depreciation_method: null }));
    expect(r).toMatchObject({ rowNo: 1, categoryLabel: '', depreciationMethodLabel: '', statusLabel: '已匹配', matchTypeLabel: '一对一', matchedAssetCardNo: 'FA-2026-001', createdAssetId: null });
    const rec = toReconciliationView(recRow({ closed_by: 'USR-T-ADMIN', closed_by_name: '系统管理员', closed_at: CREATED, status: 'closed', difference: '0.00' }));
    expect(rec).toMatchObject({ period: '2026-01', statusLabel: '已关闭', ledgerCount: 2, financeCount: 2, ledgerTotal: '125000.00', financeTotal: '125000.00', difference: '0.00', closedByName: '系统管理员', closedAt: '2026-01-02 11:04' });
  });

  it('toBatchDepreciateResultVm：已计提/已跳过标签与色调、金额 ¥ 前缀、空原因回退 —', () => {
    const vm = toBatchDepreciateResultVm({
      period: '2026-07',
      total: 3,
      accrued: 1,
      skipped: 2,
      items: [
        { assetId: 'FA-1', cardNo: 'FA-2026-001', name: '彩超', outcome: 'accrued', reason: '', amount: '1000.00', accumulatedAfter: '1000.00', netValueAfter: '11000.00' },
        { assetId: 'FA-2', cardNo: 'FA-2026-002', name: '监护仪', outcome: 'skipped', reason: '本期已计提', amount: '0.00', accumulatedAfter: '100.00', netValueAfter: '1100.00' },
        { assetId: 'FA-3', cardNo: 'FA-2026-003', name: '心电图机', outcome: 'skipped', reason: '', amount: '0.00', accumulatedAfter: '600.00', netValueAfter: '0.00' },
      ],
    });
    expect(vm).toMatchObject({ period: '2026-07', total: 3, accrued: 1, skipped: 2 });
    expect(vm.items[0]).toEqual({ assetId: 'FA-1', cardNo: 'FA-2026-001', name: '彩超', outcomeLabel: '已计提', outcomeTone: 'ok', reason: '—', amountLabel: '¥1000.00', accumulatedLabel: '¥1000.00', netLabel: '¥11000.00' });
    expect(vm.items[1]).toMatchObject({ outcomeLabel: '已跳过', outcomeTone: 'muted', reason: '本期已计提', amountLabel: '¥0.00', accumulatedLabel: '¥100.00', netLabel: '¥1100.00' });
    expect(vm.items[2]).toMatchObject({ outcomeLabel: '已跳过', outcomeTone: 'muted', reason: '—' });
  });
});
