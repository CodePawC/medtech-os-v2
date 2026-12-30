/**
 * inspections SSR 视图模型（巡检任务）：任务列表行、筛选选项、分页、新建表单、执行页详情 VM。
 * 纯函数，无 SQL；模板只做展示循环（for/each）。
 */
import {
  INSPECTION_TASK_STATUSES,
  INSPECTION_TASK_STATUS_LABELS,
} from './constants.js';
import type { TaskView } from './schema.js';
import { taskStatusTone } from './view-model.js';
import {
  buildPagination,
  fld,
  type DepartmentOptionVm,
  type EquipmentOptionVm,
  type FormFieldVm,
  type HiddenFieldVm,
  type PaginationVm,
  type SelectOptionVm,
  type UserOptionVm,
} from './vm-forms.js';

// ---------------- 巡检任务 ----------------

export interface TaskRowVm {
  readonly id: string;
  readonly title: string;
  readonly planName: string;
  readonly equipmentName: string;
  readonly equipmentAssetCode: string;
  readonly assigneeName: string;
  readonly dueAt: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly detailHref: string;
}

export function toTaskRowVm(v: TaskView): TaskRowVm {
  return {
    id: v.id,
    title: v.title,
    planName: v.planName || '临时任务',
    equipmentName: v.equipmentName,
    equipmentAssetCode: v.equipmentAssetCode,
    assigneeName: v.assigneeName,
    dueAt: v.dueAt,
    statusLabel: v.statusLabel,
    statusTone: taskStatusTone(v.status),
    detailHref: `/inspections/tasks/${v.id}`,
  };
}

export interface TaskFilterInput {
  readonly q?: string;
  readonly status?: string;
  readonly mine?: string;
}

export interface TaskFilterSelectsVm {
  readonly statusOptions: SelectOptionVm[];
}

export function buildTaskFilterSelects(filter: TaskFilterInput): TaskFilterSelectsVm {
  return {
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...INSPECTION_TASK_STATUSES.map((s) => ({ value: s, label: INSPECTION_TASK_STATUS_LABELS[s], selected: s === filter.status })),
    ],
  };
}

export function buildTaskPagination(input: TaskFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  return buildPagination('/inspections/tasks', { q: input.q, status: input.status, mine: input.mine }, input.page, input.pageSize, input.total);
}

export interface TaskFormVm {
  readonly mode: 'create';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly hiddenFields: HiddenFieldVm[];
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
  readonly emptyEquipment: boolean;
  readonly emptyAssignee: boolean;
}

export interface PlanOptionVm {
  readonly value: string;
  readonly label: string;
}

export function buildTaskForm(
  idempotencyKey: string,
  equipmentOptions: readonly EquipmentOptionVm[],
  departmentOptions: readonly DepartmentOptionVm[],
  assigneeOptions: readonly UserOptionVm[],
  planOptions: readonly PlanOptionVm[],
  preset: { planId?: string; equipmentId?: string; title?: string } = {},
): TaskFormVm {
  const planId = preset.planId ?? '';
  const equipmentId = preset.equipmentId ?? (equipmentOptions[0]?.value ?? '');
  const assigneeId = assigneeOptions[0]?.value ?? '';
  const planOpts = [{ value: '', label: '不关联计划（临时任务）' }, ...planOptions];
  const deptOptions = [{ value: '', label: '不指定科室' }, ...departmentOptions];
  const fields: FormFieldVm[] = [
    fld('planId', '关联巡检计划', 'select', planId, {
      options: planOpts.map((o) => ({ value: o.value, label: o.label, selected: o.value === planId })),
      hint: '选择启用中的计划将自动复制巡检项并沿用计划设备',
    }),
    fld('equipmentId', '巡检设备', 'select', equipmentId, {
      required: true,
      options: equipmentOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === equipmentId })),
      hint: equipmentOptions.length === 0 ? '暂无设备台账记录，请先维护设备台账' : '选择需要巡检的设备',
    }),
    fld('departmentId', '所属科室', 'select', '', {
      options: deptOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === '' })),
    }),
    fld('assigneeId', '巡检人', 'select', assigneeId, {
      required: true,
      options: assigneeOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === assigneeId })),
      hint: assigneeOptions.length === 0 ? '暂无可指派巡检人（需 admin/engineer 角色）' : '指派执行巡检的工程师',
    }),
    fld('title', '任务标题', 'text', preset.title ?? '', { required: true, maxLength: 200, placeholder: '如 影像科 DR 月度巡检' }),
    fld('dueAt', '截止时间', 'datetime', '', { required: true, placeholder: '如 2026-12-31T18:00', hint: '格式 YYYY-MM-DDTHH:mm 或 ISO 时间' }),
    fld('itemsText', '临时巡检项（每行一项，可选）', 'textarea', '', {
      maxLength: 5000,
      placeholder: '不关联计划时填写，每行一个巡检项',
      hint: '不关联计划且未填写临时巡检项时，使用默认 4 项检查清单',
    }),
  ];
  return {
    mode: 'create',
    title: '新建巡检任务',
    action: '/inspections/tasks',
    fields,
    hiddenFields: [],
    idempotencyKey,
    submitLabel: '创建任务',
    cancelHref: '/inspections/tasks',
    emptyEquipment: equipmentOptions.length === 0,
    emptyAssignee: assigneeOptions.length === 0,
  };
}

export interface TaskItemVm {
  readonly seq: number;
  readonly label: string;
  readonly requiredItem: boolean;
  readonly result: string;
  readonly resultLabel: string;
  readonly note: string;
}

export interface TaskDetailVm {
  readonly task: TaskView;
  readonly items: readonly TaskItemVm[];
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canStart: boolean;
  readonly canComplete: boolean;
  readonly canCancel: boolean;
  readonly startKey: string;
  readonly completeKey: string;
  readonly cancelKey: string;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly overdueNotice: string | null;
}

export function buildTaskDetailVm(task: TaskView, perms: { canWrite: boolean }, keys: { startKey: string; completeKey: string; cancelKey: string }): TaskDetailVm {
  const s = task.status;
  const canWrite = perms.canWrite;
  const canStart = canWrite && s === 'pending';
  const canComplete = canWrite && s === 'in_progress';
  const canCancel = canWrite && (s === 'pending' || s === 'in_progress');
  const terminal = s === 'completed' || s === 'cancelled';
  return {
    task,
    items: task.items.map((it) => ({
      seq: it.seq,
      label: it.label,
      requiredItem: it.requiredItem,
      result: it.result,
      resultLabel: it.resultLabel,
      note: it.note,
    })),
    statusTone: taskStatusTone(s),
    canWrite,
    canStart,
    canComplete,
    canCancel,
    startKey: keys.startKey,
    completeKey: keys.completeKey,
    cancelKey: keys.cancelKey,
    backHref: '/inspections/tasks',
    readOnlyNotice: terminal
      ? s === 'completed'
        ? '巡检任务已完成，只读。'
        : '巡检任务已取消，只读。'
      : canWrite
        ? null
        : '当前账号仅可查看巡检任务，不可执行或取消。',
    overdueNotice: null,
  };
}
