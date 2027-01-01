/**
 * equipment 入库批次 SSR 视图模型（纯函数，无 SQL）：
 * 批次列表卡片行与筛选/分页、新建表单字段、批次详情（含关联设备行 + 完成/取消动作 + 批量入库表单）。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import { BATCH_STATUSES, BATCH_STATUS_LABELS } from './constants.js';
import type { BatchView, IntakeRow } from './schema-batch.js';
import type { EquipmentRowVm, EquipmentFormVm, FormFieldVm, OptionRow, PaginationVm, SelectOptionVm } from './page-model.js';

// ---- 批次状态色调 / 列表行 ----

export type BatchStatusTone = 'info' | 'ok' | 'muted';

export function batchStatusToneOf(status: string): BatchStatusTone {
  if (status === 'draft') return 'info';
  if (status === 'completed') return 'ok';
  return 'muted';
}

export interface BatchRowVm {
  readonly id: string;
  readonly batchNo: string;
  readonly intakeDate: string;
  readonly supplierName: string;
  readonly departmentName: string;
  readonly itemCount: number;
  readonly totalAmountLabel: string;
  readonly statusLabel: string;
  readonly statusTone: BatchStatusTone;
  readonly version: number;
  readonly detailHref: string;
}

export function toBatchRowVm(v: BatchView, totalAmountLabel: string): BatchRowVm {
  return {
    id: v.id,
    batchNo: v.batchNo,
    intakeDate: v.intakeDate,
    supplierName: v.supplierName ?? '—',
    departmentName: v.departmentName ?? '—',
    itemCount: v.itemCount,
    totalAmountLabel,
    statusLabel: v.statusLabel,
    statusTone: batchStatusToneOf(v.status),
    version: v.version,
    detailHref: `/equipment/intake-batches/${v.id}`,
  };
}

export interface BatchFilterInput {
  readonly q?: string;
  readonly status?: string;
}

export interface BatchFilterSelectsVm {
  readonly statusOptions: SelectOptionVm[];
}

export function buildBatchFilterSelects(filter: BatchFilterInput): BatchFilterSelectsVm {
  return {
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...BATCH_STATUSES.map((s) => ({ value: s, label: BATCH_STATUS_LABELS[s], selected: s === filter.status })),
    ],
  };
}

export function buildBatchPagination(input: BatchFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    if (input.q) p.set('q', input.q);
    if (input.status) p.set('status', input.status);
    p.set('page', String(page));
    return `/equipment/intake-batches?${p.toString()}`;
  };
  return {
    page: input.page,
    pageSize: input.pageSize,
    totalPages,
    total: input.total,
    hasPrev: input.page > 1,
    hasNext: input.page < totalPages,
    prevHref: href(Math.max(1, input.page - 1)),
    nextHref: href(Math.min(totalPages, input.page + 1)),
  };
}

// ---- 新建批次表单 ----

function batchFld(
  name: string,
  label: string,
  type: FormFieldVm['type'],
  value: string,
  opts: Partial<Pick<FormFieldVm, 'required' | 'maxLength' | 'placeholder' | 'hint' | 'options'>> = {},
): FormFieldVm {
  return {
    name,
    label,
    type,
    value,
    required: opts.required ?? false,
    readOnly: false,
    maxLength: opts.maxLength ?? 0,
    placeholder: opts.placeholder ?? '',
    hint: opts.hint ?? '',
    options: opts.options ?? [],
  };
}

function optionList(rows: readonly OptionRow[], selected: string, emptyLabel: string): SelectOptionVm[] {
  return [
    { value: '', label: emptyLabel, selected: selected === '' },
    ...rows.map((r) => ({ value: r.id, label: r.name, selected: r.id === selected })),
  ];
}

export interface BatchFormOptions {
  readonly departments: readonly OptionRow[];
  readonly suppliers: readonly OptionRow[];
}

export function buildBatchFormVm(opts: BatchFormOptions, idempotencyKey: string): EquipmentFormVm {
  const fields: FormFieldVm[] = [
    batchFld('batchNo', '批次号', 'text', '', { maxLength: 64, placeholder: '留空自动生成（MEB-日期-随机）', hint: '全院唯一；1–64 位字母/数字/_/-' }),
    batchFld('intakeDate', '入库日期', 'date', '', { required: true, hint: '必填，YYYY-MM-DD' }),
    batchFld('supplierId', '供应商', 'select', '', { options: optionList(opts.suppliers, '', '未指定供应商') }),
    batchFld('departmentId', '使用科室', 'select', '', { options: optionList(opts.departments, '', '未指定科室') }),
    batchFld('remark', '备注', 'textarea', '', { maxLength: 2000 }),
  ];
  return {
    mode: 'create',
    title: '新建入库批次',
    action: '/equipment/intake-batches',
    fields,
    expectedVersion: null,
    idempotencyKey,
    submitLabel: '保存批次',
    cancelHref: '/equipment/intake-batches',
  };
}

// ---- 批次详情（信息 + 关联设备 + 状态动作 + 批量入库） ----

export interface BatchActionVm {
  readonly action: 'complete' | 'cancel';
  readonly label: string;
  readonly primary: boolean;
  readonly key: string;
}

export interface BatchIntakeFormVm {
  readonly action: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly rowsText: string;
  readonly rowsTextLabel: string;
  readonly hint: string;
  readonly placeholder: string;
  readonly submitLabel: string;
  readonly columnHint: string;
}

export interface BatchDetailVm {
  readonly batch: BatchView;
  readonly statusTone: BatchStatusTone;
  readonly totalAmountLabel: string;
  readonly equipment: readonly EquipmentRowVm[];
  readonly equipmentCount: number;
  readonly canWrite: boolean;
  readonly isDraft: boolean;
  readonly statusActions: readonly BatchActionVm[];
  readonly showIntakeForm: boolean;
  readonly intakeForm: BatchIntakeFormVm | null;
  readonly backHref: string;
  readonly equipmentListHref: string;
}

export function buildBatchActions(batch: BatchView, canWrite: boolean, keySeed: string): BatchActionVm[] {
  if (!canWrite || batch.status !== 'draft') return [];
  return [
    { action: 'complete', label: '完成批次', primary: true, key: `${keySeed}-complete` },
    { action: 'cancel', label: '取消批次', primary: false, key: `${keySeed}-cancel` },
  ];
}

export function buildBatchIntakeForm(batch: BatchView, canWrite: boolean, keySeed: string): BatchIntakeFormVm | null {
  if (!canWrite || batch.status !== 'draft') return null;
  return {
    action: `/equipment/intake-batches/${batch.id}/intake`,
    expectedVersion: batch.version,
    idempotencyKey: `${keySeed}-intake`,
    rowsText: '',
    rowsTextLabel: '设备清单（每行一台设备，英文逗号分隔）',
    hint: '必填列：资产编码, 设备名称, 设备分类编码；可选列依次：规格型号, 采购金额, 序列号, 采购日期, 保修截止日期, 存放位置, 备注',
    placeholder: 'EQ-DR-101, DR 主机, imaging, X-100, 120000.50',
    submitLabel: '批量入库',
    columnHint: '示例：EQ-DR-101, DR 主机, imaging, X-100, 120000.50\n（一行失败整批回滚，不产生部分数据）',
  };
}

export function buildBatchDetailVm(input: {
  readonly batch: BatchView;
  readonly equipment: readonly EquipmentRowVm[];
  readonly canWrite: boolean;
  readonly totalAmountLabel: string;
  readonly keySeed: string;
}): BatchDetailVm {
  const { batch, equipment, canWrite } = input;
  return {
    batch,
    statusTone: batchStatusToneOf(batch.status),
    totalAmountLabel: input.totalAmountLabel,
    equipment,
    equipmentCount: equipment.length,
    canWrite,
    isDraft: batch.status === 'draft',
    statusActions: buildBatchActions(batch, canWrite, input.keySeed),
    showIntakeForm: canWrite && batch.status === 'draft',
    intakeForm: buildBatchIntakeForm(batch, canWrite, input.keySeed),
    backHref: '/equipment/intake-batches',
    equipmentListHref: `/equipment?intakeBatchId=${encodeURIComponent(batch.id)}`,
  };
}

/** 批量入库文本域值回填（仅错误回显；不信任为业务值）。 */
export function patchIntakeRowsText(form: BatchIntakeFormVm | null, rawValue: unknown): BatchIntakeFormVm | null {
  if (!form || typeof rawValue !== 'string') return form;
  return { ...form, rowsText: rawValue };
}

/** 把解析后的入库行转成页面提示用的「行号 + 摘要」列表（不返回给模板做判断）。 */
export function summarizeIntakeRows(rows: readonly IntakeRow[]): readonly string[] {
  return rows.map((r, i) => `第 ${i + 1} 行：${r.assetCode} ${r.name}`);
}

export type { EquipmentFormVm };
