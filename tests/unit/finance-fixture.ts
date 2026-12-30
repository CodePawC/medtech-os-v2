/**
 * finance 单元测试共享夹具：行对象工厂 + 只读 fixture（不访问 DB / 网络）。
 * 供 finance.test.ts（schema / view-model）与 finance-page.test.ts（page-model）复用。
 */
import type { ContractChangeRow, ContractRow, InvoiceRow } from '../../server/modules/finance/repository.js';
import type { AssetRow, BudgetRow, DepreciationRow } from '../../server/modules/finance/repository-budget.js';

export const CREATED = new Date('2026-01-02T03:04:05Z'); // Asia/Shanghai 2026-01-02 11:04
export const TODAY = '2026-06-30';

export function ctRow(overrides: Partial<ContractRow> = {}): ContractRow {
  return {
    id: 'CT-ABCDEF1234567890ABCD',
    code: 'CT-2026-001',
    name: '影像设备采购合同',
    contract_type: 'equipment_procurement',
    counterparty: '某医疗科技有限公司',
    amount: '1200000.00',
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    project_id: null,
    project_name: null,
    status: 'active',
    description: '合同说明',
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 1,
    change_count: 0,
    invoice_count: 0,
    invoiced_total: '0.00',
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export function ccRow(overrides: Partial<ContractChangeRow> = {}): ContractChangeRow {
  return {
    id: 'CC-ABCDEF1234567890ABCD',
    contract_id: 'CT-ABCDEF1234567890ABCD',
    change_type: 'amount',
    change_date: '2026-03-01',
    amount_delta: '10000.00',
    reason: '追加设备配置',
    created_by: 'USR-T-ENG',
    created_by_name: '工程师',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export function invRow(overrides: Partial<InvoiceRow> = {}): InvoiceRow {
  return {
    id: 'INV-ABCDEF1234567890ABCD',
    direction: 'issued',
    invoice_no: 'INV-2026-0001',
    title: '设备采购款',
    contract_id: null,
    contract_code: null,
    contract_name: null,
    amount_excl_tax: '1000.00',
    tax_rate: '13.00',
    tax_amount: '130.00',
    total_amount: '1130.00',
    issue_date: '2026-03-10',
    status: 'pending_verification',
    verified_by: null,
    verified_by_name: null,
    verified_at: null,
    remark: '',
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export function bdgRow(overrides: Partial<BudgetRow> = {}): BudgetRow {
  return {
    id: 'BDG-ABCDEF1234567890ABCD',
    code: 'BDG-2026-001',
    name: '2026 年设备购置预算',
    year: 2026,
    department: '设备科',
    project_id: null,
    project_name: null,
    category: 'equipment',
    amount: '1000000.00',
    executed_amount: '250000.00',
    status: 'executing',
    remark: '',
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 2,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export function faRow(overrides: Partial<AssetRow> = {}): AssetRow {
  return {
    id: 'FA-ABCDEF1234567890ABCD',
    card_no: 'FA-2026-001',
    name: '彩色多普勒超声诊断仪',
    category: 'medical_equipment',
    original_value: '10000.00',
    residual_rate: '5.00',
    useful_life_years: 5,
    depreciation_method: 'straight_line',
    accumulated_depreciation: '0.00',
    net_book_value: '10000.00',
    start_date: '2026-01-01',
    using_department: '超声科',
    responsible_person: '王工',
    equipment_id: null,
    equipment_name: null,
    status: 'in_use',
    remark: '',
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 1,
    entry_count: 0,
    last_period: null,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export function dprRow(overrides: Partial<DepreciationRow> = {}): DepreciationRow {
  return {
    id: 'DPR-ABCDEF1234567890ABCD',
    asset_id: 'FA-ABCDEF1234567890ABCD',
    asset_name: '彩色多普勒超声诊断仪',
    asset_card_no: 'FA-2026-001',
    period: '2026-01',
    method: 'straight_line',
    amount: '158.33',
    accumulated_after: '158.33',
    net_value_after: '9841.67',
    note: '',
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}
