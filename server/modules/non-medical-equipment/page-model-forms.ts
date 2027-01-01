/**
 * non-medical-equipment SSR 表单视图模型（纯函数，无 SQL）：
 * 设备新建/编辑表单、批次新建表单、变动单新建表单、盘点单新建表单与盘点明细登记行内表单字段。
 * 模板只做展示循环；表单字段一律为字符串，选择项预计算 selected。
 */
import {
  NME_CHANGE_TYPES,
  NME_CHANGE_TYPE_LABELS,
  NME_INVENTORY_RESULTS,
  NME_INVENTORY_RESULT_LABELS,
  NME_STATUSES,
  NME_STATUS_LABELS,
} from './constants.js';
import type {
  BatchView,
  EquipmentView,
  InventoryItemView,
} from './schema-views.js';
import {
  fld,
  selectOptions,
  withEmptyOption,
  withEmptyRows,
  rowsToPairs,
  type FormFieldVm,
  type NmeOptionsInput,
  type OptionRow,
} from './page-model.js';

export interface NmeFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

function makeForm(
  mode: 'create' | 'edit',
  title: string,
  action: string,
  fields: FormFieldVm[],
  expectedVersion: number | null,
  idempotencyKey: string,
  submitLabel: string,
  cancelHref: string,
): NmeFormVm {
  return { mode, title, action, fields, expectedVersion, idempotencyKey, submitLabel, cancelHref };
}

function emptySelect(label: string, rows: readonly OptionRow[], current: string): FormFieldVm['options'] {
  return withEmptyOption(label, current, rowsToPairs(rows));
}

// ================= 设备台账表单 =================

export function buildEquipmentForm(
  mode: 'create' | 'edit',
  rec: EquipmentView | null,
  opts: NmeOptionsInput,
  idempotencyKey: string,
): NmeFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const categoryId = v?.categoryId ?? '';
  const departmentId = v?.departmentId ?? '';
  const supplierId = v?.supplierId ?? '';
  const staffId = v?.responsibleStaffId ?? '';
  const intakeBatchId = v?.intakeBatchId ?? '';
  const status = v?.status ?? 'in_stock';
  const fields: FormFieldVm[] = [
    fld('assetCode', '资产编码', 'text', v?.assetCode ?? '', {
      required: true,
      readOnly: edit,
      maxLength: 64,
      placeholder: '如 NME-HVAC-001',
      hint: '全院唯一；创建后不可修改',
    }),
    fld('name', '设备名称', 'text', v?.name ?? '', { required: true, maxLength: 120 }),
    fld('categoryId', '设备分类', 'select', categoryId, {
      required: true,
      options: withEmptyRows('请选择分类', categoryId, opts.categories),
    }),
    fld('departmentId', '使用科室', 'select', departmentId, {
      options: withEmptyRows('未指定科室', departmentId, opts.departments),
    }),
    fld('supplierId', '供应商', 'select', supplierId, {
      options: withEmptyRows('未指定供应商', supplierId, opts.suppliers),
    }),
    fld('responsibleStaffId', '责任人', 'select', staffId, {
      options: withEmptyRows('未指定责任人', staffId, opts.staff),
    }),
    fld('intakeBatchId', '入库批次', 'select', intakeBatchId, {
      options: withEmptyRows('未关联批次', intakeBatchId, opts.batches),
      hint: '仅草稿批次可挂设备',
    }),
    fld('status', '设备状态', 'select', status, {
      required: true,
      options: selectOptions(NME_STATUSES, NME_STATUS_LABELS, status),
    }),
    fld('model', '规格型号', 'text', v?.model ?? '', { maxLength: 120 }),
    fld('serialNo', '序列号', 'text', v?.serialNo ?? '', { maxLength: 120 }),
    fld('manufacturer', '生产厂家', 'text', v?.manufacturer ?? '', { maxLength: 200 }),
    fld('location', '存放位置', 'text', v?.location ?? '', { maxLength: 200 }),
    fld('purchaseAmount', '采购金额（元）', 'text', v?.purchaseAmount ?? '', {
      maxLength: 15,
      placeholder: '如 12000.00',
      hint: '最多两位小数，可留空',
    }),
    fld('purchasedAt', '采购日期', 'date', v?.purchasedAt ?? '', { hint: '可留空' }),
    fld('warrantyUntil', '保修截止', 'date', v?.warrantyUntil ?? '', { hint: '不早于采购日期，可留空' }),
    fld('remark', '备注', 'textarea', v?.remark ?? '', { maxLength: 2000 }),
  ];
  if (edit) {
    fields.push(fld('comment', '变更说明', 'textarea', '', { maxLength: 2000, hint: '可选；状态变更时记录到履历' }));
  }
  return makeForm(
    edit ? 'edit' : 'create',
    edit ? `编辑设备：${v.name}` : '新增非医设备',
    edit ? `/non-medical-equipment/${v.id}` : '/non-medical-equipment',
    fields,
    edit ? v.version : null,
    idempotencyKey,
    edit ? '保存修改' : '新增设备',
    edit ? `/non-medical-equipment/${v.id}` : '/non-medical-equipment',
  );
}

// ================= 入库批次表单 =================

export function buildBatchForm(rec: BatchView | null, opts: NmeOptionsInput, idempotencyKey: string, today: string): NmeFormVm {
  const v = rec;
  const supplierId = v?.supplierId ?? '';
  const departmentId = v?.departmentId ?? '';
  const fields: FormFieldVm[] = [
    fld('batchNo', '批次编号', 'text', v?.batchNo ?? '', { required: true, maxLength: 64, placeholder: '如 NEB-2027-001' }),
    fld('supplierId', '供应商', 'select', supplierId, { options: emptySelect('未指定供应商', opts.suppliers, supplierId) }),
    fld('departmentId', '接收科室', 'select', departmentId, { options: emptySelect('未指定科室', opts.departments, departmentId) }),
    fld('intakeDate', '验收日期', 'date', v?.intakeDate ?? today, { required: true }),
    fld('remark', '备注', 'textarea', v?.remark ?? '', { maxLength: 2000 }),
  ];
  return makeForm('create', '新建入库批次', '/non-medical-equipment/intake-batches', fields, null, idempotencyKey, '创建批次', '/non-medical-equipment/intake-batches');
}

// ================= 设备变动单表单 =================

export function buildChangeForm(opts: NmeOptionsInput, idempotencyKey: string): NmeFormVm {
  const equipmentId = '';
  const changeType = 'transfer';
  const toDepartmentId = '';
  const toStaffId = '';
  const fields: FormFieldVm[] = [
    fld('equipmentId', '设备', 'select', equipmentId, {
      required: true,
      options: emptySelect('请选择设备', opts.equipment, equipmentId),
    }),
    fld('changeType', '变动类型', 'select', changeType, {
      required: true,
      options: selectOptions(NME_CHANGE_TYPES, NME_CHANGE_TYPE_LABELS, changeType),
      hint: 'transfer 需填调入科室；assign 需填新责任人；return/repair/scrap/dispose 按类型执行',
    }),
    fld('toDepartmentId', '调入科室', 'select', toDepartmentId, {
      options: emptySelect('不指定（仅调拨时必填）', opts.departments, toDepartmentId),
    }),
    fld('toStaffId', '新责任人', 'select', toStaffId, {
      options: emptySelect('不指定（仅指派时必填）', opts.staff, toStaffId),
    }),
    fld('reason', '变动原因', 'textarea', '', { required: true, maxLength: 1000 }),
  ];
  return makeForm('create', '新建设备变动单', '/non-medical-equipment/changes', fields, null, idempotencyKey, '提交变动单', '/non-medical-equipment/changes');
}

// ================= 盘点单表单与明细登记 =================

export function buildInventoryForm(opts: NmeOptionsInput, idempotencyKey: string): NmeFormVm {
  const departmentId = '';
  const fields: FormFieldVm[] = [
    fld('title', '盘点标题', 'text', '', { required: true, maxLength: 200, placeholder: '如 2027 年一季度非医设备盘点' }),
    fld('departmentId', '盘点科室', 'select', departmentId, {
      options: emptySelect('全部未处置设备', opts.departments, departmentId),
      hint: '留空表示对全部未处置（非 retired/disposed）设备快照',
    }),
    fld('remark', '备注', 'textarea', '', { maxLength: 1000 }),
  ];
  return makeForm('create', '新建盘点单', '/non-medical-equipment/inventories', fields, null, idempotencyKey, '创建盘点单', '/non-medical-equipment/inventories');
}

export interface InventoryItemCheckFormVm {
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly submitLabel: string;
  readonly idempotencyKey: string;
}

/** 盘点明细登记行内表单（result 下拉 + actualLocation + remark）。 */
export function buildInventoryItemCheckForm(inventoryId: string, item: InventoryItemView, idempotencyKey: string): InventoryItemCheckFormVm {
  return {
    action: `/non-medical-equipment/inventories/${inventoryId}/items/${item.id}`,
    fields: [
      fld('result', '盘点结果', 'select', item.result, {
        required: true,
        options: selectOptions(NME_INVENTORY_RESULTS, NME_INVENTORY_RESULT_LABELS, item.result),
      }),
      fld('actualLocation', '实际位置', 'text', item.actualLocation, { maxLength: 200 }),
      fld('remark', '备注', 'text', item.remark, { maxLength: 1000 }),
    ],
    submitLabel: '保存登记',
    idempotencyKey,
  };
}
