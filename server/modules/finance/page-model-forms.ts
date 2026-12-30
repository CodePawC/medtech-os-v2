/**
 * finance SSR 表单与筛选下拉视图模型（纯函数，无 SQL）：合同/发票/预算/固定资产 新建与编辑表单，
 * 合同变更、预算执行、折旧计提等行内子表单，以及各列表页筛选下拉。模板只做展示循环。
 */
import {
  ASSET_CATEGORIES,
  ASSET_CATEGORY_LABELS,
  ASSET_STATUSES,
  ASSET_STATUS_LABELS,
  BUDGET_CATEGORIES,
  BUDGET_CATEGORY_LABELS,
  BUDGET_STATUSES,
  BUDGET_STATUS_LABELS,
  CONTRACT_CHANGE_TYPE_LABELS,
  CONTRACT_CHANGE_TYPES,
  CONTRACT_STATUSES,
  CONTRACT_STATUS_LABELS,
  CONTRACT_TYPES,
  CONTRACT_TYPE_LABELS,
  DEPRECIATION_METHODS,
  DEPRECIATION_METHOD_LABELS,
  INVOICE_DIRECTIONS,
  INVOICE_DIRECTION_LABELS,
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
} from './constants.js';
import type { AssetView, BudgetView, ContractView, InvoiceView } from './schema-views.js';
import {
  fld,
  selectOptions,
  withAllOption,
  withEmptyOption,
  type FormFieldVm,
  type SelectOptionVm,
} from './page-model.js';

export type OptionPair = { readonly value: string; readonly label: string };

export interface FinanceFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

function formVm(
  mode: 'create' | 'edit',
  title: string,
  action: string,
  fields: FormFieldVm[],
  expectedVersion: number | null,
  idempotencyKey: string,
  submitLabel: string,
  cancelHref: string,
): FinanceFormVm {
  return { mode, title, action, fields, expectedVersion, idempotencyKey, submitLabel, cancelHref };
}

// ---- 合同表单 ----

export function buildContractForm(
  mode: 'create' | 'edit',
  rec: ContractView | null,
  idempotencyKey: string,
  projectOptions: readonly OptionPair[] = [],
): FinanceFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const type = v?.contractType ?? 'equipment_procurement';
  const status = v?.status ?? 'active';
  const projectId = v?.projectId ?? '';
  const fields: FormFieldVm[] = [
    fld('code', '合同编号', 'text', v?.code ?? '', { required: true, maxLength: 32, placeholder: '如 CT-2026-001' }),
    fld('name', '合同名称', 'text', v?.name ?? '', { required: true, maxLength: 200, placeholder: '如 影像设备采购合同' }),
    fld('contractType', '合同类型', 'select', type, { required: true, options: selectOptions(CONTRACT_TYPES, CONTRACT_TYPE_LABELS, type) }),
    fld('counterparty', '相对方', 'text', v?.counterparty ?? '', { required: true, maxLength: 200, placeholder: '供应商 / 服务商全称' }),
    fld('amount', '合同金额（元）', 'text', v?.amount ?? '0.00', { required: true, maxLength: 15, placeholder: '0.00', hint: '金额字符串，最多 2 位小数' }),
    fld('startDate', '开始日期', 'date', v?.startDate ?? '', { hint: '可留空；YYYY-MM-DD' }),
    fld('endDate', '结束日期', 'date', v?.endDate ?? '', { hint: '不得早于开始日期；30 天内到期触发预警' }),
    fld('projectId', '关联项目', 'select', projectId, { options: withEmptyOption('不关联项目', projectId, projectOptions), hint: '可选：从项目台账选择' }),
    fld('description', '合同说明', 'textarea', v?.description ?? '', { maxLength: 2000, placeholder: '合同范围、付款条款等' }),
  ];
  if (!edit) {
    fields.splice(7, 0, fld('status', '初始状态', 'select', status, { required: true, options: selectOptions(CONTRACT_STATUSES, CONTRACT_STATUS_LABELS, status) }));
  }
  return formVm(
    edit ? 'edit' : 'create',
    edit ? `编辑合同：${v.name}` : '新建合同',
    edit ? `/finance/contracts/${v.id}` : '/finance/contracts',
    fields,
    edit ? v.version : null,
    idempotencyKey,
    edit ? '保存修改' : '创建合同',
    edit ? `/finance/contracts/${v.id}` : '/finance/contracts',
  );
}

// ---- 发票表单 ----

export function buildInvoiceForm(
  mode: 'create' | 'edit',
  rec: InvoiceView | null,
  idempotencyKey: string,
  contractOptions: readonly OptionPair[] = [],
): FinanceFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const direction = v?.direction ?? 'issued';
  const contractId = v?.contractId ?? '';
  const fields: FormFieldVm[] = [
    fld('direction', '发票方向', 'select', direction, { required: true, options: selectOptions(INVOICE_DIRECTIONS, INVOICE_DIRECTION_LABELS, direction) }),
    fld('invoiceNo', '发票号码', 'text', v?.invoiceNo ?? '', { required: true, maxLength: 64, placeholder: '发票号码（同方向唯一）' }),
    fld('title', '发票抬头 / 摘要', 'text', v?.title ?? '', { maxLength: 200, placeholder: '如 影像设备采购款' }),
    fld('contractId', '关联合同', 'select', contractId, { options: withEmptyOption('不关联合同', contractId, contractOptions), hint: '可选：从合同台账选择' }),
    fld('amountExclTax', '不含税金额（元）', 'text', v?.amountExclTax ?? '0.00', { required: true, maxLength: 15, placeholder: '0.00' }),
    fld('taxRate', '税率（%）', 'text', v?.taxRate ?? '13.00', { required: true, maxLength: 6, placeholder: '13.00', hint: '0–100，最多 2 位小数' }),
    fld('taxAmount', '税额（元）', 'text', v?.taxAmount ?? '', { maxLength: 15, placeholder: '留空自动计算', hint: '留空 = 不含税金额 × 税率；填写则与价税合计校验一致' }),
    fld('totalAmount', '价税合计（元）', 'text', v?.totalAmount ?? '', { maxLength: 15, placeholder: '留空自动计算', hint: '留空 = 不含税金额 + 税额' }),
    fld('issueDate', '开票日期', 'date', v?.issueDate ?? '', { required: true, hint: 'YYYY-MM-DD' }),
    fld('remark', '备注', 'textarea', v?.remark ?? '', { maxLength: 1000, placeholder: '核验、付款或驳回说明' }),
  ];
  return formVm(
    edit ? 'edit' : 'create',
    edit ? `编辑发票：${v.invoiceNo}` : '登记发票',
    edit ? `/finance/invoices/${v.id}` : '/finance/invoices',
    fields,
    edit ? v.version : null,
    idempotencyKey,
    edit ? '保存修改' : '登记发票',
    edit ? `/finance/invoices/${v.id}` : '/finance/invoices',
  );
}

// ---- 预算表单 ----

export function buildBudgetForm(
  mode: 'create' | 'edit',
  rec: BudgetView | null,
  idempotencyKey: string,
  projectOptions: readonly OptionPair[] = [],
  defaultYear = 2026,
): FinanceFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const category = v?.category ?? 'other';
  const status = v?.status ?? 'draft';
  const projectId = v?.projectId ?? '';
  const fields: FormFieldVm[] = [
    fld('code', '预算编号', 'text', v?.code ?? '', { required: true, maxLength: 32, placeholder: '如 BDG-2026-001' }),
    fld('name', '预算名称', 'text', v?.name ?? '', { required: true, maxLength: 200, placeholder: '如 2026 年设备购置预算' }),
    fld('year', '预算年度', 'number', String(v?.year ?? defaultYear), { required: true, hint: '2000–2100' }),
    fld('department', '归口科室', 'text', v?.department ?? '', { maxLength: 100, placeholder: '如 设备科 / 财务科' }),
    fld('projectId', '关联项目', 'select', projectId, { options: withEmptyOption('不关联项目', projectId, projectOptions), hint: '可选：项目专项预算' }),
    fld('category', '预算科目', 'select', category, { required: true, options: selectOptions(BUDGET_CATEGORIES, BUDGET_CATEGORY_LABELS, category) }),
    fld('amount', '预算金额（元）', 'text', v?.amount ?? '0.00', { required: true, maxLength: 15, placeholder: '0.00', hint: '金额字符串，最多 2 位小数' }),
    fld('remark', '备注', 'textarea', v?.remark ?? '', { maxLength: 1000, placeholder: '编制依据、资金来源等' }),
  ];
  if (!edit) {
    fields.splice(7, 0, fld('status', '初始状态', 'select', status, { required: true, options: selectOptions(BUDGET_STATUSES, BUDGET_STATUS_LABELS, status) }));
  }
  return formVm(
    edit ? 'edit' : 'create',
    edit ? `编辑预算：${v.name}` : '新建预算',
    edit ? `/finance/budgets/${v.id}` : '/finance/budgets',
    fields,
    edit ? v.version : null,
    idempotencyKey,
    edit ? '保存修改' : '创建预算',
    edit ? `/finance/budgets/${v.id}` : '/finance/budgets',
  );
}

// ---- 固定资产表单 ----

export function buildAssetForm(
  mode: 'create' | 'edit',
  rec: AssetView | null,
  idempotencyKey: string,
  equipmentOptions: readonly OptionPair[] = [],
): FinanceFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const category = v?.category ?? 'medical_equipment';
  const method = v?.depreciationMethod ?? 'straight_line';
  const status = v?.status ?? 'in_use';
  const equipmentId = v?.equipmentId ?? '';
  const fields: FormFieldVm[] = [
    fld('cardNo', '卡片编号', 'text', v?.cardNo ?? '', { required: true, maxLength: 64, placeholder: '如 FA-2026-001' }),
    fld('name', '资产名称', 'text', v?.name ?? '', { required: true, maxLength: 200, placeholder: '如 彩色多普勒超声诊断仪' }),
    fld('category', '资产分类', 'select', category, { required: true, options: selectOptions(ASSET_CATEGORIES, ASSET_CATEGORY_LABELS, category) }),
    fld('originalValue', '原值（元）', 'text', v?.originalValue ?? '0.00', { required: true, maxLength: 15, placeholder: '0.00', hint: '金额字符串，最多 2 位小数；不得低于累计折旧' }),
    fld('residualRate', '残值率（%）', 'text', v?.residualRate ?? '5.00', { required: true, maxLength: 6, placeholder: '5.00', hint: '0–100，最多 2 位小数' }),
    fld('usefulLifeYears', '使用年限（年）', 'number', String(v?.usefulLifeYears ?? 5), { required: true, hint: '1–100' }),
    fld('depreciationMethod', '折旧方法', 'select', method, { required: true, options: selectOptions(DEPRECIATION_METHODS, DEPRECIATION_METHOD_LABELS, method) }),
    fld('startDate', '启用日期', 'date', v?.startDate ?? '', { required: true, hint: '计提期间不得早于启用月份' }),
    fld('usingDepartment', '使用科室', 'text', v?.usingDepartment ?? '', { maxLength: 100, placeholder: '如 超声科' }),
    fld('responsiblePerson', '责任人', 'text', v?.responsiblePerson ?? '', { maxLength: 100, placeholder: '资产责任人姓名' }),
    fld('equipmentId', '关联设备', 'select', equipmentId, { options: withEmptyOption('不关联设备', equipmentId, equipmentOptions), hint: '可选：从设备台账选择' }),
    fld('status', '资产状态', 'select', status, { required: true, options: selectOptions(ASSET_STATUSES, ASSET_STATUS_LABELS, status), hint: '已处置资产只读，不可编辑与计提折旧' }),
    fld('remark', '备注', 'textarea', v?.remark ?? '', { maxLength: 1000, placeholder: '规格型号、存放地点等' }),
  ];
  return formVm(
    edit ? 'edit' : 'create',
    edit ? `编辑固定资产：${v.name}` : '新建固定资产卡片',
    edit ? `/finance/fixed-assets/${v.id}` : '/finance/fixed-assets',
    fields,
    edit ? v.version : null,
    idempotencyKey,
    edit ? '保存修改' : '创建卡片',
    edit ? `/finance/fixed-assets/${v.id}` : '/finance/fixed-assets',
  );
}

// ---- 详情页行内子表单 ----

export function buildContractChangeForm(contractId: string, idempotencyKey: string, today: string): FinanceFormVm {
  const changeType = 'amount';
  const fields: FormFieldVm[] = [
    fld('changeType', '变更类型', 'select', changeType, { required: true, options: selectOptions(CONTRACT_CHANGE_TYPES, CONTRACT_CHANGE_TYPE_LABELS, changeType) }),
    fld('changeDate', '变更日期', 'date', today, { required: true, hint: 'YYYY-MM-DD' }),
    fld('amountDelta', '金额增减（元）', 'text', '0.00', { maxLength: 16, placeholder: '如 10000.00 或 -5000.00', hint: '仅金额变更且增减≠0 时同步调整合同金额（不得为负）' }),
    fld('reason', '变更说明', 'textarea', '', { required: true, maxLength: 1000, placeholder: '变更依据与内容' }),
  ];
  return formVm('create', '新增变更记录', `/finance/contracts/${contractId}/changes`, fields, null, idempotencyKey, '保存变更记录', `/finance/contracts/${contractId}`);
}

export function buildBudgetExecutionForm(budgetId: string, idempotencyKey: string): FinanceFormVm {
  const fields: FormFieldVm[] = [
    fld('amount', '执行金额（元）', 'text', '', { required: true, maxLength: 15, placeholder: '0.00', hint: '大于 0；累加至已执行金额，超过预算触发超支预警' }),
    fld('note', '说明', 'text', '', { maxLength: 200, placeholder: '支出事项 / 凭证号（可选）' }),
  ];
  return formVm('create', '登记预算执行', `/finance/budgets/${budgetId}/executions`, fields, null, idempotencyKey, '登记执行', `/finance/budgets/${budgetId}`);
}

export function buildDepreciationForm(
  assetId: string,
  idempotencyKey: string,
  period: string,
  assetOptions: readonly OptionPair[] = [],
  lockedAsset: boolean = false,
): FinanceFormVm {
  const fields: FormFieldVm[] = [];
  if (!lockedAsset) {
    fields.push(fld('assetId', '固定资产', 'select', assetId, { required: true, options: withEmptyOption('请选择固定资产', assetId, assetOptions) }));
  } else {
    fields.push(fld('assetId', '固定资产', 'text', assetId, { required: true, hint: '当前资产（不可修改）' }));
  }
  fields.push(
    fld('period', '计提期间', 'text', period, { required: true, maxLength: 7, placeholder: 'YYYY-MM', hint: '同一资产同一期间只能计提一次；不得早于启用月份' }),
    fld('note', '备注', 'text', '', { maxLength: 500, placeholder: '计提说明（可选）' }),
  );
  return formVm('create', '计提月度折旧', '/finance/depreciation', fields, null, idempotencyKey, '计提折旧', assetId ? `/finance/fixed-assets/${assetId}` : '/finance/depreciation');
}

// ---- 列表筛选下拉 ----

export function buildContractFilterSelects(filter: { contractType?: string; status?: string }): {
  typeOptions: SelectOptionVm[];
  statusOptions: SelectOptionVm[];
} {
  return {
    typeOptions: withAllOption('全部类型', filter.contractType, CONTRACT_TYPES, CONTRACT_TYPE_LABELS),
    statusOptions: withAllOption('全部状态', filter.status, CONTRACT_STATUSES, CONTRACT_STATUS_LABELS),
  };
}

export function buildInvoiceFilterSelects(
  filter: { direction?: string; status?: string; contractId?: string },
  contractOptions: readonly OptionPair[],
): { directionOptions: SelectOptionVm[]; statusOptions: SelectOptionVm[]; contractOptions: SelectOptionVm[] } {
  return {
    directionOptions: withAllOption('全部方向', filter.direction, INVOICE_DIRECTIONS, INVOICE_DIRECTION_LABELS),
    statusOptions: withAllOption('全部状态', filter.status, INVOICE_STATUSES, INVOICE_STATUS_LABELS),
    contractOptions: withAllOption('全部合同', filter.contractId, contractOptions.map((o) => o.value), Object.fromEntries(contractOptions.map((o) => [o.value, o.label]))),
  };
}

export function buildBudgetFilterSelects(filter: { category?: string; status?: string; year?: string }, yearOptions: readonly string[]): {
  yearOptions: SelectOptionVm[];
  categoryOptions: SelectOptionVm[];
  statusOptions: SelectOptionVm[];
} {
  return {
    yearOptions: [
      { value: '', label: '全部年度', selected: !filter.year },
      ...yearOptions.map((y) => ({ value: y, label: `${y} 年`, selected: y === filter.year })),
    ],
    categoryOptions: withAllOption('全部科目', filter.category, BUDGET_CATEGORIES, BUDGET_CATEGORY_LABELS),
    statusOptions: withAllOption('全部状态', filter.status, BUDGET_STATUSES, BUDGET_STATUS_LABELS),
  };
}

export function buildAssetFilterSelects(filter: { category?: string; status?: string }): {
  categoryOptions: SelectOptionVm[];
  statusOptions: SelectOptionVm[];
} {
  return {
    categoryOptions: withAllOption('全部分类', filter.category, ASSET_CATEGORIES, ASSET_CATEGORY_LABELS),
    statusOptions: withAllOption('全部状态', filter.status, ASSET_STATUSES, ASSET_STATUS_LABELS),
  };
}

export function buildDepreciationFilterSelects(
  filter: { assetId?: string },
  assetOptions: readonly OptionPair[],
): { assetOptions: SelectOptionVm[] } {
  return {
    assetOptions: withAllOption('全部资产', filter.assetId, assetOptions.map((o) => o.value), Object.fromEntries(assetOptions.map((o) => [o.value, o.label]))),
  };
}
