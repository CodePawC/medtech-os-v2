/**
 * finance 纯函数单元测试：常量/错误码、schema-common 公共规则、API 契约（查询/参数/请求体/视图）、
 * 表单 schema、calc 纯计算（到期预警/预算执行/价税/折旧）与 view-model 行 → 视图。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  ASSET_CATEGORIES,
  ASSET_CATEGORY_LABELS,
  ASSET_STATUSES,
  ASSET_STATUS_LABELS,
  BUDGET_ACTIONS,
  BUDGET_ACTION_LABELS,
  BUDGET_CATEGORIES,
  BUDGET_CATEGORY_LABELS,
  BUDGET_STATUSES,
  BUDGET_STATUS_LABELS,
  CONTRACT_ACTIONS,
  CONTRACT_ACTION_LABELS,
  CONTRACT_CHANGE_TYPES,
  CONTRACT_CHANGE_TYPE_LABELS,
  CONTRACT_STATUSES,
  CONTRACT_STATUS_LABELS,
  CONTRACT_TYPES,
  CONTRACT_TYPE_LABELS,
  DEPRECIATION_METHODS,
  DEPRECIATION_METHOD_LABELS,
  FINANCE_COMMANDS,
  FINANCE_ERROR_CODES,
  INVOICE_ACTIONS,
  INVOICE_ACTION_LABELS,
  INVOICE_DIRECTIONS,
  INVOICE_DIRECTION_LABELS,
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
} from '../../server/modules/finance/constants.js';
import {
  accrueDepreciationBodySchema,
  assetIdParamSchema,
  assetListPageQuerySchema,
  budgetExecutionBodySchema,
  budgetIdParamSchema,
  budgetListPageQuerySchema,
  budgetStatusBodySchema,
  contractChangeResponseSchema,
  contractDetailResponseSchema,
  contractIdParamSchema,
  contractListPageQuerySchema,
  contractListResponseSchema,
  contractStatusBodySchema,
  contractViewSchema,
  createAssetBodySchema,
  createBudgetBodySchema,
  createContractBodySchema,
  createContractChangeBodySchema,
  createInvoiceBodySchema,
  depreciationIdParamSchema,
  depreciationListPageQuerySchema,
  depreciationViewSchema,
  invoiceIdParamSchema,
  invoiceListPageQuerySchema,
  invoiceStatusBodySchema,
  invoiceViewSchema,
  listAssetsQuerySchema,
  listBudgetsQuerySchema,
  listContractsQuerySchema,
  listDepreciationQuerySchema,
  listInvoicesQuerySchema,
  updateAssetBodySchema,
  updateBudgetBodySchema,
  updateContractBodySchema,
  updateInvoiceBodySchema,
  assetViewSchema,
  budgetViewSchema,
} from '../../server/modules/finance/schema.js';
import {
  assetCategoryLabel,
  assetStatusLabel,
  assetStatusTone,
  budgetCategoryLabel,
  budgetStatusLabel,
  budgetStatusTone,
  centsToMoney,
  computeBudgetExecution,
  computeContractExpiry,
  computeMonthlyDepreciation,
  contractChangeTypeLabel,
  contractStatusLabel,
  contractStatusTone,
  contractTypeLabel,
  depreciationMethodLabel,
  formatDateTime,
  invoiceDirectionLabel,
  invoiceStatusLabel,
  invoiceStatusTone,
  moneyToCents,
  resolveInvoiceAmounts,
  shanghaiToday,
  toAssetView,
  toBudgetView,
  toContractChangeView,
  toContractView,
  toDepreciationView,
  toInvoiceView,
} from '../../server/modules/finance/view-model.js';
import { CREATED, TODAY, bdgRow, ccRow, ctRow, dprRow, faRow, invRow } from './finance-fixture.js';

describe('finance 常量：枚举中文标签与命令名/错误码完整', () => {
  it('每个枚举值都有非空中文标签；错误码登记到 shared/errors', () => {
    for (const v of CONTRACT_TYPES) expect(CONTRACT_TYPE_LABELS[v]).toBeTruthy();
    for (const v of CONTRACT_STATUSES) expect(CONTRACT_STATUS_LABELS[v]).toBeTruthy();
    for (const v of CONTRACT_ACTIONS) expect(CONTRACT_ACTION_LABELS[v]).toBeTruthy();
    for (const v of CONTRACT_CHANGE_TYPES) expect(CONTRACT_CHANGE_TYPE_LABELS[v]).toBeTruthy();
    for (const v of INVOICE_DIRECTIONS) expect(INVOICE_DIRECTION_LABELS[v]).toBeTruthy();
    for (const v of INVOICE_STATUSES) expect(INVOICE_STATUS_LABELS[v]).toBeTruthy();
    for (const v of INVOICE_ACTIONS) expect(INVOICE_ACTION_LABELS[v]).toBeTruthy();
    for (const v of BUDGET_CATEGORIES) expect(BUDGET_CATEGORY_LABELS[v]).toBeTruthy();
    for (const v of BUDGET_STATUSES) expect(BUDGET_STATUS_LABELS[v]).toBeTruthy();
    for (const v of BUDGET_ACTIONS) expect(BUDGET_ACTION_LABELS[v]).toBeTruthy();
    for (const v of ASSET_CATEGORIES) expect(ASSET_CATEGORY_LABELS[v]).toBeTruthy();
    for (const v of ASSET_STATUSES) expect(ASSET_STATUS_LABELS[v]).toBeTruthy();
    for (const v of DEPRECIATION_METHODS) expect(DEPRECIATION_METHOD_LABELS[v]).toBeTruthy();
    expect(FINANCE_COMMANDS.CONTRACT_CREATE).toBe('finance.contract.create');
    expect(FINANCE_COMMANDS.BUDGET_EXECUTION).toBe('finance.budget.execution');
    expect(FINANCE_COMMANDS.DEPRECIATION_ACCRUE).toBe('finance.depreciation.accrue');
    expect(FINANCE_ERROR_CODES.CONTRACT_NOT_FOUND).toBe('FINANCE_CONTRACT_NOT_FOUND');
    expect(FINANCE_ERROR_CODES.DEPRECIATION_NOT_FOUND).toBe('FINANCE_DEPRECIATION_NOT_FOUND');
  });
});

describe('finance API schema：列表查询/路径参数/写命令请求体', () => {
  it('列表查询：默认 page=1/pageSize=20；枚举与范围校验；未知字段拒绝', () => {
    expect(listContractsQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(listContractsQuerySchema.parse({ q: ' 影像 ', contractType: 'equipment_procurement', status: 'active', page: '2', pageSize: '10' })).toMatchObject({ q: '影像', contractType: 'equipment_procurement', status: 'active', page: 2, pageSize: 10 });
    expect(listContractsQuerySchema.safeParse({ contractType: 'bad' }).success).toBe(false);
    expect(listContractsQuerySchema.safeParse({ status: 'bad' }).success).toBe(false);
    expect(listContractsQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(listContractsQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(listContractsQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
    expect(listInvoicesQuerySchema.parse({ direction: 'received', status: 'rejected', contractId: 'CT-ABCDEF123456' })).toMatchObject({ direction: 'received', status: 'rejected', contractId: 'CT-ABCDEF123456', page: 1, pageSize: 20 });
    expect(listInvoicesQuerySchema.parse({ contractId: '' }).contractId).toBeUndefined();
    expect(listInvoicesQuerySchema.safeParse({ contractId: 'INV-ABCDEF123456' }).success).toBe(false);
    expect(listBudgetsQuerySchema.parse({ year: '2026', category: 'equipment', status: 'draft' })).toMatchObject({ year: 2026, category: 'equipment', status: 'draft' });
    expect(listBudgetsQuerySchema.safeParse({ year: 1999 }).success).toBe(false);
    expect(listBudgetsQuerySchema.safeParse({ category: 'bad' }).success).toBe(false);
    expect(listAssetsQuerySchema.parse({ category: 'vehicle', status: 'disposed' })).toMatchObject({ category: 'vehicle', status: 'disposed' });
    expect(listAssetsQuerySchema.safeParse({ status: 'bad' }).success).toBe(false);
    expect(listDepreciationQuerySchema.parse({ assetId: 'FA-ABCDEF123456', period: '2026-01' })).toMatchObject({ assetId: 'FA-ABCDEF123456', period: '2026-01' });
    expect(listDepreciationQuerySchema.safeParse({ period: '2026-1' }).success).toBe(false);
    expect(listDepreciationQuerySchema.safeParse({ assetId: 'CT-ABCDEF123456' }).success).toBe(false);
  });

  it('路径参数校验：CT-/INV-/BDG-/FA-/DPR- 前缀与 strict', () => {
    expect(contractIdParamSchema.parse({ id: 'CT-ABCDEF123456' })).toEqual({ id: 'CT-ABCDEF123456' });
    expect(contractIdParamSchema.safeParse({ id: 'CT-1' }).success).toBe(false);
    expect(invoiceIdParamSchema.safeParse({ id: 'INV-ABCDEF123456' }).success).toBe(true);
    expect(budgetIdParamSchema.safeParse({ id: 'BDG-ABCDEF123456' }).success).toBe(true);
    expect(assetIdParamSchema.safeParse({ id: 'FA-ABCDEF123456' }).success).toBe(true);
    expect(depreciationIdParamSchema.safeParse({ id: 'DPR-ABCDEF123456' }).success).toBe(true);
    expect(assetIdParamSchema.safeParse({ id: 'FA-ABCDEF123456', extra: 1 }).success).toBe(false);
  });

  it('合同请求体：默认值、日期先后、项目可选引用、未知字段拒绝；expectedVersion 必填', () => {
    const parsed = createContractBodySchema.parse({ code: 'CT-2026-001', name: '  合同  ', counterparty: ' 某公司 ' });
    expect(parsed).toMatchObject({ name: '合同', counterparty: '某公司', contractType: 'equipment_procurement', amount: '0', startDate: null, endDate: null, projectId: null, status: 'active', description: '' });
    expect(createContractBodySchema.parse({ code: 'CT-01', name: 'x', counterparty: 'y', projectId: '', amount: '' }).amount).toBe('0');
    expect(createContractBodySchema.safeParse({ code: 'CT-01', name: 'x', counterparty: 'y', projectId: 'PRJ-00000001' }).success).toBe(true);
    expect(createContractBodySchema.safeParse({ code: 'CT-01', name: 'x', counterparty: 'y', projectId: 'EQ-00000001' }).success).toBe(false);
    const bad = createContractBodySchema.safeParse({ code: 'CT-01', name: 'x', counterparty: 'y', startDate: '2027-05-01', endDate: '2027-04-01' });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.path).toEqual(['endDate']);
    expect(createContractBodySchema.safeParse({ code: 'CT-01', name: 'x', counterparty: '' }).success).toBe(false);
    expect(createContractBodySchema.safeParse({ code: 'CT-01', name: 'x', counterparty: 'y', amount: '1.234' }).success).toBe(false);
    expect(createContractBodySchema.safeParse({ code: 'CT-01', name: 'x', counterparty: 'y', extra: 1 }).success).toBe(false);
    expect(updateContractBodySchema.safeParse({ code: 'CT-01', name: 'x', counterparty: 'y' }).success).toBe(false);
    expect(updateContractBodySchema.parse({ code: 'CT-01', name: 'x', counterparty: 'y', expectedVersion: '3' }).expectedVersion).toBe(3);
    expect(contractStatusBodySchema.parse({ action: 'archive', expectedVersion: 1 })).toEqual({ action: 'archive', expectedVersion: 1, comment: '' });
    expect(contractStatusBodySchema.safeParse({ action: 'nope', expectedVersion: 1 }).success).toBe(false);
    const chg = createContractChangeBodySchema.parse({ changeDate: '2026-03-01', reason: ' 追加 ', amountDelta: '-500.00' });
    expect(chg).toMatchObject({ changeType: 'amount', amountDelta: '-500.00', reason: '追加' });
    expect(createContractChangeBodySchema.safeParse({ changeDate: '2026-03-01', reason: 'x', amountDelta: '1.234' }).success).toBe(false);
    expect(createContractChangeBodySchema.safeParse({ changeDate: '2026-03-01', reason: '' }).success).toBe(false);
  });

  it('发票请求体：默认值、税额/价税合计可选、税率 0–100、开票日期必填', () => {
    const parsed = createInvoiceBodySchema.parse({ invoiceNo: ' INV-001 ', issueDate: '2026-03-10' });
    expect(parsed).toMatchObject({ direction: 'issued', invoiceNo: 'INV-001', title: '', contractId: null, amountExclTax: '0', taxRate: '0', taxAmount: null, totalAmount: null, issueDate: '2026-03-10', remark: '' });
    expect(createInvoiceBodySchema.parse({ invoiceNo: 'INV-001', issueDate: '2026-03-10', contractId: '', taxAmount: '', totalAmount: '' })).toMatchObject({ contractId: null, taxAmount: null, totalAmount: null });
    expect(createInvoiceBodySchema.safeParse({ invoiceNo: 'INV-001', issueDate: '2026-03-10', contractId: 'CT-00000001' }).success).toBe(true);
    expect(createInvoiceBodySchema.safeParse({ invoiceNo: 'INV-001', issueDate: '2026-03-10', contractId: 'INV-00000001' }).success).toBe(false);
    expect(createInvoiceBodySchema.safeParse({ invoiceNo: '', issueDate: '2026-03-10' }).success).toBe(false);
    expect(createInvoiceBodySchema.safeParse({ invoiceNo: 'INV-001', issueDate: '2026-02-30' }).success).toBe(false);
    expect(createInvoiceBodySchema.safeParse({ invoiceNo: 'INV-001', issueDate: '2026-03-10', taxRate: '101' }).success).toBe(false);
    expect(createInvoiceBodySchema.safeParse({ invoiceNo: 'INV-001', issueDate: '2026-03-10', taxAmount: '-1' }).success).toBe(false);
    expect(updateInvoiceBodySchema.safeParse({ invoiceNo: 'INV-001', issueDate: '2026-03-10' }).success).toBe(false);
    expect(updateInvoiceBodySchema.parse({ invoiceNo: 'INV-001', issueDate: '2026-03-10', expectedVersion: '2' }).expectedVersion).toBe(2);
    expect(invoiceStatusBodySchema.parse({ action: 'verify', expectedVersion: 1 })).toEqual({ action: 'verify', expectedVersion: 1, comment: '' });
    expect(invoiceStatusBodySchema.safeParse({ action: 'approve', expectedVersion: 1 }).success).toBe(false);
  });

  it('预算/固定资产/折旧请求体：默认值、年度范围、执行金额>0、使用年限 1–100、期间格式', () => {
    const b = createBudgetBodySchema.parse({ code: 'BDG-2026-001', name: ' 设备预算 ', year: '2026' });
    expect(b).toMatchObject({ name: '设备预算', year: 2026, department: '', projectId: null, category: 'other', amount: '0', status: 'draft', remark: '' });
    expect(createBudgetBodySchema.safeParse({ code: 'BDG-01', name: 'x', year: 1999 }).success).toBe(false);
    expect(createBudgetBodySchema.safeParse({ code: 'BDG-01', name: 'x', year: 2026, projectId: 'EQ-00000001' }).success).toBe(false);
    expect(updateBudgetBodySchema.safeParse({ code: 'BDG-01', name: 'x', year: 2026 }).success).toBe(false);
    expect(updateBudgetBodySchema.parse({ code: 'BDG-01', name: 'x', year: 2026, expectedVersion: '2' }).expectedVersion).toBe(2);
    expect(budgetStatusBodySchema.parse({ action: 'approve', expectedVersion: 1 }).action).toBe('approve');
    expect(budgetStatusBodySchema.safeParse({ action: 'start_execution', expectedVersion: 1 }).success).toBe(true);
    expect(budgetStatusBodySchema.safeParse({ action: 'nope', expectedVersion: 1 }).success).toBe(false);
    expect(budgetExecutionBodySchema.parse({ amount: '100.00', expectedVersion: 1 })).toEqual({ amount: '100.00', expectedVersion: 1, note: '' });
    expect(budgetExecutionBodySchema.safeParse({ amount: '0', expectedVersion: 1 }).success).toBe(false);
    expect(budgetExecutionBodySchema.safeParse({ amount: '0.00', expectedVersion: 1 }).success).toBe(false);
    expect(budgetExecutionBodySchema.safeParse({ amount: '-1', expectedVersion: 1 }).success).toBe(false);
    const a = createAssetBodySchema.parse({ cardNo: 'FA-2026-001', name: ' 超声仪 ', startDate: '2026-01-01' });
    expect(a).toMatchObject({ name: '超声仪', category: 'medical_equipment', originalValue: '0', residualRate: '5.00', usefulLifeYears: 5, depreciationMethod: 'straight_line', startDate: '2026-01-01', usingDepartment: '', responsiblePerson: '', equipmentId: null, status: 'in_use', remark: '' });
    expect(createAssetBodySchema.safeParse({ cardNo: 'FA-01', name: 'x', startDate: '2026-01-01', usefulLifeYears: 0 }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ cardNo: 'FA-01', name: 'x', startDate: '2026-01-01', usefulLifeYears: 101 }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ cardNo: 'FA-01', name: 'x', startDate: '2026-01-01', equipmentId: 'CT-00000001' }).success).toBe(false);
    expect(createAssetBodySchema.safeParse({ cardNo: 'FA-01', name: 'x', startDate: '2026-01-01', equipmentId: 'EQ-00000001' }).success).toBe(true);
    expect(updateAssetBodySchema.safeParse({ cardNo: 'FA-01', name: 'x', startDate: '2026-01-01' }).success).toBe(false);
    expect(updateAssetBodySchema.parse({ cardNo: 'FA-01', name: 'x', startDate: '2026-01-01', expectedVersion: '4' }).expectedVersion).toBe(4);
    expect(accrueDepreciationBodySchema.parse({ assetId: 'FA-00000001', period: '2026-01' })).toEqual({ assetId: 'FA-00000001', period: '2026-01', note: '' });
    expect(accrueDepreciationBodySchema.safeParse({ assetId: 'FA-00000001', period: '2026-13' }).success).toBe(false);
  });

  it('SSR 页面查询：空串丢弃后使用默认值；非法参数拒绝', () => {
    expect(contractListPageQuerySchema.parse({ q: '', contractType: '', status: '', page: '', pageSize: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(contractListPageQuerySchema.parse({ status: 'archived', page: '2' })).toMatchObject({ status: 'archived', page: 2 });
    expect(contractListPageQuerySchema.safeParse({ status: 'bogus' }).success).toBe(false);
    expect(invoiceListPageQuerySchema.parse({ q: '', direction: '', status: '', contractId: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(budgetListPageQuerySchema.parse({ q: '', year: '', category: '', status: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(budgetListPageQuerySchema.safeParse({ extra: 'x' }).success).toBe(false);
    expect(assetListPageQuerySchema.parse({ q: '', category: '', status: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(depreciationListPageQuerySchema.parse({ assetId: '', period: '' })).toEqual({ page: 1, pageSize: 20 });
  });
});

describe('finance calc：时间/金额/到期预警/预算执行/价税/折旧', () => {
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

  it('computeContractExpiry：归档/无结束日期 → none；已过期/今日到期 → danger；窗口内 → warn；否则 none', () => {
    expect(computeContractExpiry('2026-07-01', 'archived', TODAY)).toEqual({ level: 'none', label: '正常', reason: '', daysToExpiry: null });
    expect(computeContractExpiry(null, 'active', TODAY)).toMatchObject({ level: 'none', daysToExpiry: null });
    const expired = computeContractExpiry('2026-06-20', 'active', TODAY);
    expect(expired).toMatchObject({ level: 'danger', label: '已到期', daysToExpiry: -10 });
    expect(expired.reason).toContain('超期 10 天');
    expect(computeContractExpiry('2026-06-30', 'active', TODAY)).toMatchObject({ level: 'danger', label: '今日到期', daysToExpiry: 0 });
    expect(computeContractExpiry('2026-07-30', 'active', TODAY)).toMatchObject({ level: 'warn', label: '即将到期', daysToExpiry: 30 });
    expect(computeContractExpiry('2026-07-31', 'active', TODAY)).toMatchObject({ level: 'none', label: '正常', daysToExpiry: 31 });
    expect(computeContractExpiry('2026-07-10', 'active', TODAY, 5).level).toBe('none');
    expect(computeContractExpiry('2026-07-05', 'active', TODAY, 5).level).toBe('warn');
  });

  it('computeBudgetExecution：剩余可为负、执行率四舍五入、超支预警与色调', () => {
    expect(computeBudgetExecution('1000000.00', '250000.00')).toEqual({ remainingAmount: '750000.00', executionPercent: 25, overspend: false, overspendAmount: '0.00', overspendLabel: '', tone: 'ok' });
    expect(computeBudgetExecution('100.00', '90.00')).toMatchObject({ remainingAmount: '10.00', executionPercent: 90, overspend: false, tone: 'warn' });
    expect(computeBudgetExecution('100.00', '50.00')).toMatchObject({ executionPercent: 50, tone: 'info' });
    expect(computeBudgetExecution('100.00', '49.99')).toMatchObject({ executionPercent: 50, tone: 'info' });
    const over = computeBudgetExecution('100.00', '125.50');
    expect(over).toEqual({ remainingAmount: '-25.50', executionPercent: 126, overspend: true, overspendAmount: '25.50', overspendLabel: '超支 25.50', tone: 'danger' });
    expect(computeBudgetExecution('0', '10.00')).toMatchObject({ executionPercent: 100, overspend: true, remainingAmount: '-10.00' });
    expect(computeBudgetExecution('0', '0')).toMatchObject({ executionPercent: 0, overspend: false, tone: 'ok' });
    expect(computeBudgetExecution('bad', 'bad')).toMatchObject({ remainingAmount: '0.00', executionPercent: 0, overspend: false });
  });

  it('resolveInvoiceAmounts：自动计算税额/价税合计（四舍五入到分）；校验一致；非法字段报错', () => {
    const auto = resolveInvoiceAmounts({ amountExclTax: '1000.00', taxRate: '13', taxAmount: null, totalAmount: null });
    expect(auto).toEqual({ ok: true, amounts: { amountExclTax: '1000.00', taxRate: '13', taxAmount: '130.00', totalAmount: '1130.00' } });
    const round = resolveInvoiceAmounts({ amountExclTax: '99.99', taxRate: '13', taxAmount: null, totalAmount: null });
    expect(round).toEqual({ ok: true, amounts: { amountExclTax: '99.99', taxRate: '13', taxAmount: '13.00', totalAmount: '112.99' } });
    expect(resolveInvoiceAmounts({ amountExclTax: '100.00', taxRate: '6', taxAmount: '6.00', totalAmount: null })).toMatchObject({ ok: true, amounts: { totalAmount: '106.00' } });
    expect(resolveInvoiceAmounts({ amountExclTax: '100.00', taxRate: '13', taxAmount: '13.00', totalAmount: '113.00' })).toMatchObject({ ok: true });
    const mismatch = resolveInvoiceAmounts({ amountExclTax: '100.00', taxRate: '13', taxAmount: '13.00', totalAmount: '114.00' });
    expect(mismatch).toEqual({ ok: false, field: 'totalAmount', message: '价税合计应等于不含税金额与税额之和' });
    expect(resolveInvoiceAmounts({ amountExclTax: '-1', taxRate: '13', taxAmount: null, totalAmount: null })).toMatchObject({ ok: false, field: 'amountExclTax' });
    expect(resolveInvoiceAmounts({ amountExclTax: '100', taxRate: '101', taxAmount: null, totalAmount: null })).toMatchObject({ ok: false, field: 'taxRate' });
    expect(resolveInvoiceAmounts({ amountExclTax: '100', taxRate: '13', taxAmount: '-1', totalAmount: null })).toMatchObject({ ok: false, field: 'taxAmount' });
    expect(resolveInvoiceAmounts({ amountExclTax: '100', taxRate: '13', taxAmount: '13', totalAmount: '-1' })).toMatchObject({ ok: false, field: 'totalAmount' });
  });

  it('computeMonthlyDepreciation：年限平均法/双倍余额递减法、尾差封顶、提足为 0', () => {
    const base = { originalValue: '10000.00', residualRate: '5.00', usefulLifeYears: 5, accumulatedDepreciation: '0.00', netBookValue: '10000.00' };
    const sl = computeMonthlyDepreciation({ ...base, method: 'straight_line' });
    // 应计折旧 9500.00 / 60 = 158.333… → 158.33
    expect(sl).toEqual({ amount: '158.33', accumulatedAfter: '158.33', netValueAfter: '9841.67', fullyDepreciated: false });
    const dd = computeMonthlyDepreciation({ ...base, method: 'double_declining' });
    // 10000 × 2 / 60 = 333.33
    expect(dd).toEqual({ amount: '333.33', accumulatedAfter: '333.33', netValueAfter: '9666.67', fullyDepreciated: false });
    // 最后一期封顶至剩余应计折旧
    const last = computeMonthlyDepreciation({ ...base, method: 'straight_line', accumulatedDepreciation: '9500.00', netBookValue: '500.00' });
    expect(last).toEqual({ amount: '0.00', accumulatedAfter: '9500.00', netValueAfter: '500.00', fullyDepreciated: true });
    const tail = computeMonthlyDepreciation({ ...base, method: 'straight_line', accumulatedDepreciation: '9441.67', netBookValue: '558.33' });
    expect(tail).toEqual({ amount: '58.33', accumulatedAfter: '9500.00', netValueAfter: '500.00', fullyDepreciated: true });
    // 非法输入回退安全值
    expect(computeMonthlyDepreciation({ ...base, method: 'straight_line', originalValue: 'bad', residualRate: 'bad', usefulLifeYears: 0, accumulatedDepreciation: 'bad', netBookValue: 'bad' }).amount).toBe('0.00');
  });
});

describe('finance view-model：色调/标签/行 → 视图', () => {
  it('色调映射：合同/发票/预算/固定资产状态', () => {
    expect(contractStatusTone('fully_invoiced')).toBe('ok');
    expect(contractStatusTone('partially_invoiced')).toBe('info');
    expect(contractStatusTone('expiring_soon')).toBe('warn');
    expect(contractStatusTone('archived')).toBe('muted');
    expect(contractStatusTone('active')).toBe('info');
    expect(invoiceStatusTone('paid_archived')).toBe('ok');
    expect(invoiceStatusTone('verified_pending_payment')).toBe('info');
    expect(invoiceStatusTone('writing_off')).toBe('info');
    expect(invoiceStatusTone('rejected')).toBe('danger');
    expect(invoiceStatusTone('pending_verification')).toBe('warn');
    expect(budgetStatusTone('executing')).toBe('info');
    expect(budgetStatusTone('approved')).toBe('ok');
    expect(budgetStatusTone('closed')).toBe('muted');
    expect(budgetStatusTone('draft')).toBe('warn');
    expect(assetStatusTone('in_use')).toBe('ok');
    expect(assetStatusTone('idle')).toBe('info');
    expect(assetStatusTone('pending_scrap')).toBe('warn');
    expect(assetStatusTone('disposed')).toBe('muted');
  });

  it('标签函数：未知值回退原值', () => {
    expect(contractTypeLabel('equipment_procurement')).toBe('设备采购');
    expect(contractTypeLabel('unknown')).toBe('unknown');
    expect(contractStatusLabel('active')).toBe('履行中');
    expect(contractChangeTypeLabel('amount')).toBe('金额变更');
    expect(invoiceDirectionLabel('received')).toBe('接收发票（进项）');
    expect(invoiceStatusLabel('rejected')).toBe('已驳回');
    expect(budgetCategoryLabel('equipment')).toBe('设备购置');
    expect(budgetStatusLabel('draft')).toBe('编制中');
    expect(assetCategoryLabel('software')).toBe('软件');
    expect(assetStatusLabel('disposed')).toBe('已处置');
    expect(depreciationMethodLabel('double_declining')).toBe('双倍余额递减法');
  });

  it('toContractView / toContractChangeView：字段、到期预警、显示名回退', () => {
    const v = toContractView(ctRow({ end_date: '2026-07-10', project_id: 'PRJ-ABCDEF123456', project_name: '影像设备更新项目', change_count: 2, invoice_count: 1, invoiced_total: '5000.00', created_by_name: undefined }), TODAY);
    expect(v).toMatchObject({ id: 'CT-ABCDEF1234567890ABCD', contractTypeLabel: '设备采购', statusLabel: '履行中', projectName: '影像设备更新项目', changeCount: 2, invoiceCount: 1, invoicedTotal: '5000.00', expiryLevel: 'warn', expiryLabel: '即将到期', daysToExpiry: 10, createdByName: 'USR-T-ADMIN', createdAt: '2026-01-02 11:04' });
    expect(toContractView(ctRow(), TODAY)).toMatchObject({ changeCount: 0, invoiceCount: 0, invoicedTotal: '0.00', expiryLevel: 'none', daysToExpiry: 184 });
    const c = toContractChangeView(ccRow({ created_by_name: undefined }));
    expect(c).toMatchObject({ changeTypeLabel: '金额变更', amountDelta: '10000.00', createdByName: 'USR-T-ENG' });
  });

  it('toInvoiceView / toBudgetView / toAssetView / toDepreciationView：字段与派生值', () => {
    const inv = toInvoiceView(invRow({ contract_id: 'CT-ABCDEF123456', contract_code: 'CT-2026-001', contract_name: '合同', verified_by: 'USR-T-ADMIN', verified_by_name: '系统管理员', verified_at: CREATED, status: 'verified_pending_payment', created_by_name: undefined }));
    expect(inv).toMatchObject({ directionLabel: '开具发票（销项）', statusLabel: '已核验待付款', contractCode: 'CT-2026-001', verifiedByName: '系统管理员', verifiedAt: '2026-01-02 11:04', createdByName: 'USR-T-ADMIN' });
    expect(toInvoiceView(invRow()).verifiedByName).toBeNull();
    const b = toBudgetView(bdgRow({ executed_amount: '1100000.00', project_id: 'PRJ-ABCDEF123456', project_name: '项目', created_by_name: undefined }));
    expect(b).toMatchObject({ categoryLabel: '设备购置', statusLabel: '执行中', remainingAmount: '-100000.00', executionPercent: 110, overspend: true, overspendAmount: '100000.00', overspendLabel: '超支 100000.00', createdByName: 'USR-T-ADMIN' });
    const a = toAssetView(faRow({ equipment_id: 'EQ-00000001', equipment_name: 'DR 主机', entry_count: 3, last_period: '2026-03', created_by_name: undefined }));
    expect(a).toMatchObject({ categoryLabel: '医疗设备', depreciationMethodLabel: '年限平均法', statusLabel: '在用', equipmentName: 'DR 主机', entryCount: 3, lastPeriod: '2026-03', createdByName: 'USR-T-ADMIN' });
    const d = toDepreciationView(dprRow({ created_by_name: undefined }));
    expect(d).toMatchObject({ methodLabel: '年限平均法', amount: '158.33', accumulatedAfter: '158.33', netValueAfter: '9841.67', createdByName: 'USR-T-ADMIN' });
  });

  it('视图 schema 可解析行 → 视图对象（键完整）', () => {
    expect(Object.keys(contractViewSchema.parse(toContractView(ctRow(), TODAY))).length).toBe(26);
    expect(invoiceViewSchema.parse(toInvoiceView(invRow())).invoiceNo).toBe('INV-2026-0001');
    expect(budgetViewSchema.parse(toBudgetView(bdgRow())).overspend).toBe(false);
    expect(assetViewSchema.parse(toAssetView(faRow())).cardNo).toBe('FA-2026-001');
    expect(depreciationViewSchema.parse(toDepreciationView(dprRow())).period).toBe('2026-01');
    expect(contractListResponseSchema.safeParse({ success: true, data: { items: [] }, meta: { page: 1, pageSize: 20, total: 0 } }).success).toBe(true);
    expect(contractDetailResponseSchema.safeParse({ success: true, data: { item: toContractView(ctRow(), TODAY), changes: [], invoices: [] } }).success).toBe(true);
    expect(contractChangeResponseSchema.safeParse({ success: true, data: { item: toContractChangeView(ccRow()) } }).success).toBe(true);
  });
});
