/**
 * fixed-assets SSR 表单与筛选下拉视图模型（纯函数，无 SQL）：卡片新建/编辑、折旧计提、变更申请创建，
 * 盘点单/明细盘点、导入批次（CSV 粘贴文本）、对账单创建，以及各列表页筛选下拉。模板只做展示循环。
 */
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
  IMPORT_BATCH_STATUSES,
  IMPORT_BATCH_STATUS_LABELS,
  IMPORT_CSV_COLUMNS,
  IMPORT_MODES,
  IMPORT_MODE_LABELS,
  INVENTORY_ITEM_RESULTS,
  INVENTORY_ITEM_RESULT_LABELS,
  INVENTORY_STATUSES,
  INVENTORY_STATUS_LABELS,
  RECONCILIATION_STATUSES,
  RECONCILIATION_STATUS_LABELS,
} from './constants.js';
import type { AssetView } from './schema-views.js';
import {
  fld,
  selectOptions,
  withAllOption,
  withEmptyOption,
  type FormFieldVm,
  type SelectOptionVm,
} from './page-model.js';

export type OptionPair = { readonly value: string; readonly label: string };

export interface FixedAssetsFormVm {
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
): FixedAssetsFormVm {
  return { mode, title, action, fields, expectedVersion, idempotencyKey, submitLabel, cancelHref };
}

// ---- 固定资产卡片表单 ----

export function buildAssetForm(
  mode: 'create' | 'edit',
  rec: AssetView | null,
  idempotencyKey: string,
  equipmentOptions: readonly OptionPair[] = [],
): FixedAssetsFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const category = v?.category ?? 'medical_equipment';
  const method = v?.depreciationMethod ?? 'straight_line';
  const status = v?.status ?? 'in_use';
  const equipmentId = v?.equipmentId ?? '';
  const fields: FormFieldVm[] = [
    fld('cardNo', '卡片编号', 'text', v?.cardNo ?? '', {
      required: edit,
      maxLength: 64,
      placeholder: '留空自动生成（如 FA-2026-001）',
      hint: edit ? '2–64 位字母/数字/下划线/连字符' : '留空由系统自动生成；填写则为 2–64 位字母/数字/下划线/连字符',
    }),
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
    edit ? `/fixed-assets/${v.id}` : '/fixed-assets',
    fields,
    edit ? v.version : null,
    idempotencyKey,
    edit ? '保存修改' : '创建卡片',
    edit ? `/fixed-assets/${v.id}` : '/fixed-assets',
  );
}

// ---- 折旧计提行内表单（详情页） ----

export function buildDepreciateForm(assetId: string, idempotencyKey: string, period: string): FixedAssetsFormVm {
  const fields: FormFieldVm[] = [
    fld('period', '计提期间', 'text', period, { required: true, maxLength: 7, placeholder: 'YYYY-MM', hint: '同一资产同一期间只能计提一次；不得早于启用月份' }),
    fld('note', '备注', 'text', '', { maxLength: 500, placeholder: '计提说明（可选）' }),
  ];
  return formVm('create', '计提月度折旧', `/fixed-assets/${assetId}/depreciate`, fields, null, idempotencyKey, '计提折旧', `/fixed-assets/${assetId}`);
}

/** 批量计提折旧表单（/fixed-assets/depreciation/batch）：默认当前月份；逐卡按与单卡相同规则计提或跳过。 */
export function buildBatchDepreciateForm(idempotencyKey: string, defaultPeriod: string): FixedAssetsFormVm {
  const fields: FormFieldVm[] = [
    fld('period', '计提期间', 'text', defaultPeriod, { required: true, maxLength: 7, placeholder: 'YYYY-MM', hint: '对全部未处置卡片计提该期间折旧；已处置/期间早于启用月份/本期已计提/已提足折旧的卡片自动跳过' }),
    fld('note', '备注', 'text', '', { maxLength: 500, placeholder: '批次说明（可选，写入每张计提卡片的本期折旧记录）' }),
  ];
  return formVm('create', '批量计提折旧', '/fixed-assets/depreciation/batch', fields, null, idempotencyKey, '批量计提折旧', '/fixed-assets');
}

// ---- 变更申请表单 ----
export function buildChangeForm(
  idempotencyKey: string,
  assetOptions: readonly OptionPair[],
  presetAssetId: string = '',
): FixedAssetsFormVm {
  const changeType = 'transfer';
  const fields: FormFieldVm[] = [
    fld('assetId', '固定资产', 'select', presetAssetId, {
      required: true,
      options: withEmptyOption('请选择固定资产', presetAssetId, assetOptions),
      hint: '仅可选择未处置的固定资产卡片',
    }),
    fld('changeType', '变更类型', 'select', changeType, { required: true, options: selectOptions(CHANGE_TYPES, CHANGE_TYPE_LABELS, changeType) }),
    fld('targetAssetId', '目标资产（拆分/合并）', 'select', '', {
      options: withEmptyOption('不涉及目标资产', '', assetOptions),
      hint: '拆分/合并时必填：拆分目标为承接卡片（可留空，批准时自动生成子卡），合并目标为被并入卡片',
    }),
    fld('fromDepartment', '调出/原科室', 'text', '', { maxLength: 100, placeholder: '留空自动取卡片当前使用科室' }),
    fld('toDepartment', '调入/新科室', 'text', '', { maxLength: 100, placeholder: '调拨/信息调整时填写' }),
    fld('fromPerson', '原责任人', 'text', '', { maxLength: 100, placeholder: '留空自动取卡片当前责任人' }),
    fld('toPerson', '新责任人', 'text', '', { maxLength: 100, placeholder: '调拨/信息调整时填写' }),
    fld('amount', '金额（元）', 'text', '0.00', { required: true, maxLength: 15, placeholder: '0.00', hint: '重估原值/追加原值/拆分/合并时填写；合并填源卡原值或 0.00（整卡合并）；其余类型可为 0' }),
    fld('allocatedAmount', '分摊金额（元）', 'text', '', { maxLength: 15, placeholder: '留空按拆分金额/源卡原值自动计算', hint: '拆分须等于金额；合并须等于源卡原值；其余类型留空（记 0.00）' }),
    fld('allocationRatio', '分摊比例（%）', 'text', '', { maxLength: 6, placeholder: '留空自动计算（拆分=金额/源卡原值×100）', hint: '0–100，最多 2 位小数；拆分填写须与计算值一致（±0.01）；合并固定 100.00' }),
    fld('reason', '变更原因', 'textarea', '', { required: true, maxLength: 1000, placeholder: '变更依据与内容' }),
  ];
  return formVm('create', '新建变更申请', '/fixed-assets/changes', fields, null, idempotencyKey, '提交变更申请', '/fixed-assets/changes');
}

// ---- 盘点单表单 ----

export function buildInventoryForm(idempotencyKey: string): FixedAssetsFormVm {
  const fields: FormFieldVm[] = [
    fld('title', '盘点单标题', 'text', '', { required: true, maxLength: 200, placeholder: '如 2026 年度固定资产盘点' }),
    fld('remark', '备注', 'textarea', '', { maxLength: 1000, placeholder: '盘点范围、时间安排等' }),
  ];
  return formVm('create', '新建盘点单', '/fixed-assets/inventories', fields, null, idempotencyKey, '创建盘点单', '/fixed-assets/inventories');
}

/** 盘点明细行内登记表单（仅 in_progress 盘点单、未盘点明细显示）。 */
export function buildInventoryItemForm(idempotencyKey: string): FixedAssetsFormVm {
  const result = 'matched';
  const fields: FormFieldVm[] = [
    fld('result', '盘点结果', 'select', result, {
      required: true,
      options: selectOptions(
        INVENTORY_ITEM_RESULTS.filter((r) => r !== 'pending'),
        INVENTORY_ITEM_RESULT_LABELS,
        result,
      ),
    }),
    fld('actualLocation', '实际位置', 'text', '', { maxLength: 200, placeholder: '如 超声科 3 诊室' }),
    fld('remark', '盘点说明', 'text', '', { maxLength: 1000, placeholder: '差异说明（可选）' }),
  ];
  return formVm('create', '登记盘点结果', '', fields, null, idempotencyKey, '保存盘点结果', '');
}

// ---- 导入批次表单 ----

export function buildImportForm(idempotencyKey: string): FixedAssetsFormVm {
  const header = IMPORT_CSV_COLUMNS.join(',');
  const fields: FormFieldVm[] = [
    fld('batchNo', '批次号', 'text', '', { required: true, maxLength: 64, placeholder: '如 IMP-2026-001' }),
    fld('sourceFilename', '来源文件名', 'text', '', { maxLength: 300, placeholder: '如 fixed-assets-2026.csv' }),
    fld('remark', '备注', 'text', '', { maxLength: 1000, placeholder: '导入说明（可选）' }),
    fld('importMode', '导入模式', 'select', 'merge_by_card_no', {
      required: true,
      options: selectOptions(IMPORT_MODES, IMPORT_MODE_LABELS, 'merge_by_card_no'),
      hint: '仅支持按卡片号合并（merge_by_card_no）：命中卡片挂接更新，未命中行落 error，不新建卡片',
    }),
    fld('rowsText', 'CSV / TSV 数据', 'textarea', '', {
      required: true,
      maxLength: 200000,
      placeholder: `${header}\nFA-2026-001,彩色多普勒超声诊断仪,medical_equipment,120000.00,5.00,10,straight_line,2026-01-01,超声科,王工`,
      hint: '按卡片号合并（merge_by_card_no）：仅按卡片编号精确匹配已有卡片，未匹配行落 error，不新建卡片；首行可为表头（支持中文列名：卡片编号/资产名称/资产分类/原值/残值率/使用年限/折旧方法/启用日期/使用科室/责任人）；支持逗号或 Tab 分隔；以 # 开头为注释；单次最多 500 行',
    }),
  ];
  return formVm('create', '新建导入批次', '/fixed-assets/import-batches', fields, null, idempotencyKey, '创建导入批次', '/fixed-assets/import-batches');
}

// ---- 对账单表单 ----

export function buildReconciliationForm(idempotencyKey: string, defaultPeriod: string): FixedAssetsFormVm {
  const fields: FormFieldVm[] = [
    fld('title', '对账单标题', 'text', '', { required: true, maxLength: 200, placeholder: '如 2026-01 固定资产对账' }),
    fld('period', '对账期间', 'text', defaultPeriod, { required: true, maxLength: 7, placeholder: 'YYYY-MM', hint: '按该期间期末日统计台账口径与财务口径' }),
    fld('note', '备注', 'textarea', '', { maxLength: 1000, placeholder: '对账范围说明（可选）' }),
  ];
  return formVm('create', '新建对账单', '/fixed-assets/reconciliations', fields, null, idempotencyKey, '创建对账单', '/fixed-assets/reconciliations');
}

// ---- 列表筛选下拉 ----

export function buildAssetFilterSelects(filter: { category?: string; status?: string }): {
  categoryOptions: SelectOptionVm[];
  statusOptions: SelectOptionVm[];
} {
  return {
    categoryOptions: withAllOption('全部分类', filter.category, ASSET_CATEGORIES, ASSET_CATEGORY_LABELS),
    statusOptions: withAllOption('全部状态', filter.status, ASSET_STATUSES, ASSET_STATUS_LABELS),
  };
}

export function buildChangeFilterSelects(filter: { changeType?: string; status?: string }): {
  typeOptions: SelectOptionVm[];
  statusOptions: SelectOptionVm[];
} {
  return {
    typeOptions: withAllOption('全部类型', filter.changeType, CHANGE_TYPES, CHANGE_TYPE_LABELS),
    statusOptions: withAllOption('全部状态', filter.status, CHANGE_STATUSES, CHANGE_STATUS_LABELS),
  };
}

export function buildInventoryFilterSelects(filter: { status?: string }): { statusOptions: SelectOptionVm[] } {
  return { statusOptions: withAllOption('全部状态', filter.status, INVENTORY_STATUSES, INVENTORY_STATUS_LABELS) };
}

export function buildImportFilterSelects(filter: { status?: string }): { statusOptions: SelectOptionVm[] } {
  return { statusOptions: withAllOption('全部状态', filter.status, IMPORT_BATCH_STATUSES, IMPORT_BATCH_STATUS_LABELS) };
}

export function buildReconciliationFilterSelects(filter: { status?: string }): { statusOptions: SelectOptionVm[] } {
  return { statusOptions: withAllOption('全部状态', filter.status, RECONCILIATION_STATUSES, RECONCILIATION_STATUS_LABELS) };
}
