/**
 * workorders SSR 视图模型（纯函数，无 SQL）：列表卡片行、筛选选项、分页链接、表单字段元数据、详情/历史 VM。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import {
  WORKORDER_PRIORITIES,
  WORKORDER_PRIORITY_LABELS,
  WORKORDER_STATUSES,
  WORKORDER_STATUS_LABELS,
  type WorkorderPriority,
} from './constants.js';
import type { WorkorderHistoryItem, WorkorderView } from './schema.js';
import { priorityTone, statusTone } from './view-model.js';

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface WorkorderRowVm {
  readonly id: string;
  readonly title: string;
  readonly equipmentName: string;
  readonly equipmentAssetCode: string;
  readonly department: string;
  readonly reporterName: string;
  readonly priorityLabel: string;
  readonly priorityTone: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly assignedToName: string;
  readonly updatedAt: string;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toWorkorderRowVm(v: WorkorderView, canWrite: boolean): WorkorderRowVm {
  return {
    id: v.id,
    title: v.title,
    equipmentName: v.equipmentName,
    equipmentAssetCode: v.equipmentAssetCode,
    department: v.department || '—',
    reporterName: v.reporterName,
    priorityLabel: v.priorityLabel,
    priorityTone: priorityTone(v.priority),
    statusLabel: v.statusLabel,
    statusTone: statusTone(v.status),
    assignedToName: v.assignedToName || '未派工',
    updatedAt: v.updatedAt,
    detailHref: `/workorders/${v.id}`,
    editHref: canWrite && v.status === 'pending_dispatch' ? `/workorders/${v.id}/edit` : null,
  };
}

export interface PaginationVm {
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly total: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly prevHref: string;
  readonly nextHref: string;
}

export interface WorkorderFilterInput {
  readonly q?: string;
  readonly status?: string;
  readonly priority?: string;
}

export function buildWorkorderPagination(input: WorkorderFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    if (input.q) p.set('q', input.q);
    if (input.status) p.set('status', input.status);
    if (input.priority) p.set('priority', input.priority);
    p.set('page', String(page));
    return `/workorders?${p.toString()}`;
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

export interface WorkorderFilterSelectsVm {
  readonly statusOptions: SelectOptionVm[];
  readonly priorityOptions: SelectOptionVm[];
}

export function buildWorkorderFilterSelects(filter: WorkorderFilterInput): WorkorderFilterSelectsVm {
  return {
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...WORKORDER_STATUSES.map((s) => ({ value: s, label: WORKORDER_STATUS_LABELS[s], selected: s === filter.status })),
    ],
    priorityOptions: [
      { value: '', label: '全部优先级', selected: !filter.priority },
      ...WORKORDER_PRIORITIES.map((p) => ({ value: p, label: WORKORDER_PRIORITY_LABELS[p], selected: p === filter.priority })),
    ],
  };
}

export interface WorkorderFormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'textarea' | 'select' | 'tel';
  readonly value: string;
  readonly required: boolean;
  readonly readOnly: boolean;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly hint: string;
  readonly options: SelectOptionVm[];
}

export interface WorkorderFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: WorkorderFormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
  readonly emptyEquipment: boolean;
}

function fld(
  name: string,
  label: string,
  type: WorkorderFormFieldVm['type'],
  value: string,
  opts: Partial<Pick<WorkorderFormFieldVm, 'required' | 'readOnly' | 'maxLength' | 'placeholder' | 'hint' | 'options'>> = {},
): WorkorderFormFieldVm {
  return {
    name,
    label,
    type,
    value,
    required: opts.required ?? false,
    readOnly: opts.readOnly ?? false,
    maxLength: opts.maxLength ?? 0,
    placeholder: opts.placeholder ?? '',
    hint: opts.hint ?? '',
    options: opts.options ?? [],
  };
}

export interface EquipmentOptionVm {
  readonly value: string;
  readonly label: string;
}

export function buildWorkorderForm(
  mode: 'create' | 'edit',
  rec: WorkorderView | null,
  idempotencyKey: string,
  equipmentOptions: readonly EquipmentOptionVm[],
): WorkorderFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const priority = v?.priority ?? 'normal';
  const equipmentId = v?.equipmentId ?? (equipmentOptions[0]?.value ?? '');
  const fields: WorkorderFormFieldVm[] = [
    fld('equipmentId', '报修设备', 'select', equipmentId, {
      required: true,
      options: equipmentOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === equipmentId })),
      hint: equipmentOptions.length === 0 ? '暂无设备台账记录，请先维护设备台账' : '选择发生故障的设备',
    }),
    fld('title', '故障标题', 'text', v?.title ?? '', { required: true, maxLength: 200, placeholder: '如 影像科 DR 球管无法曝光' }),
    fld('department', '报修科室', 'text', v?.department ?? '', { maxLength: 100, placeholder: '如 影像科' }),
    fld('contactPhone', '联系电话', 'tel', v?.contactPhone ?? '', { maxLength: 40, placeholder: '如 13800000000' }),
    fld('priority', '优先级', 'select', priority, {
      required: true,
      options: WORKORDER_PRIORITIES.map((p) => ({ value: p, label: WORKORDER_PRIORITY_LABELS[p], selected: p === priority })),
    }),
    fld('description', '故障描述', 'textarea', v?.description ?? '', { required: true, maxLength: 5000, placeholder: '请描述故障现象、发生时间与影响范围' }),
  ];
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑工单：${v.title}` : '新建报修工单',
    action: edit ? `/workorders/${v.id}` : '/workorders',
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '提交报修',
    cancelHref: edit ? `/workorders/${v.id}` : '/workorders',
    emptyEquipment: equipmentOptions.length === 0,
  };
}

export interface AssigneeOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface WorkorderDetailVm {
  readonly workorder: WorkorderView;
  readonly priorityTone: string;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canDispatch: boolean;
  readonly canAccept: boolean;
  readonly canArrive: boolean;
  readonly canComplete: boolean;
  readonly canClinicalAccept: boolean;
  readonly canClose: boolean;
  readonly canCancel: boolean;
  readonly canEdit: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly assigneeOptions: readonly AssigneeOptionVm[];
  readonly dispatchKey: string;
  readonly acceptKey: string;
  readonly arriveKey: string;
  readonly completeKey: string;
  readonly clinicalKey: string;
  readonly closeKey: string;
  readonly cancelKey: string;
  readonly readOnlyNotice: string | null;
  readonly history: readonly WorkorderHistoryItem[];
}

export interface DetailPermissions {
  readonly canWrite: boolean;
  readonly canDispatch: boolean;
}

export function buildWorkorderDetailVm(
  workorder: WorkorderView,
  perms: DetailPermissions,
  assignees: readonly { id: string; name: string }[],
  keys: {
    dispatchKey: string;
    acceptKey: string;
    arriveKey: string;
    completeKey: string;
    clinicalKey: string;
    closeKey: string;
    cancelKey: string;
  },
  history: readonly WorkorderHistoryItem[],
): WorkorderDetailVm {
  const s = workorder.status;
  const canDispatch = perms.canDispatch && s === 'pending_dispatch';
  const canAccept = perms.canWrite && s === 'dispatched';
  const canArrive = perms.canWrite && s === 'accepted';
  const canComplete = perms.canWrite && s === 'arrived';
  const canClinicalAccept = perms.canWrite && s === 'completed';
  const canClose = perms.canWrite && s === 'clinically_accepted';
  const canCancel = perms.canWrite && ['pending_dispatch', 'dispatched', 'accepted', 'arrived'].includes(s);
  const canEdit = perms.canWrite && s === 'pending_dispatch';
  const terminal = s === 'closed' || s === 'cancelled';
  return {
    workorder,
    priorityTone: priorityTone(workorder.priority),
    statusTone: statusTone(s),
    canWrite: perms.canWrite,
    canDispatch,
    canAccept,
    canArrive,
    canComplete,
    canClinicalAccept,
    canClose,
    canCancel,
    canEdit,
    editHref: canEdit ? `/workorders/${workorder.id}/edit` : null,
    backHref: '/workorders',
    assigneeOptions: assignees.map((a) => ({ value: a.id, label: a.name, selected: a.id === workorder.assignedTo })),
    dispatchKey: keys.dispatchKey,
    acceptKey: keys.acceptKey,
    arriveKey: keys.arriveKey,
    completeKey: keys.completeKey,
    clinicalKey: keys.clinicalKey,
    closeKey: keys.closeKey,
    cancelKey: keys.cancelKey,
    readOnlyNotice: terminal ? (s === 'closed' ? '工单已关闭，只读。' : '工单已取消，只读。') : null,
    history,
  };
}

export type { WorkorderPriority };
