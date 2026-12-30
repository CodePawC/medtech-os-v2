/**
 * inspections SSR 视图模型（纯函数，无 SQL）：列表卡片行、筛选选项、分页链接、表单字段元数据、详情 VM。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import {
  INSPECTION_FREQUENCIES,
  INSPECTION_FREQUENCY_LABELS,
  INSPECTION_PLAN_STATUSES,
  INSPECTION_PLAN_STATUS_LABELS,
} from './constants.js';
import type { PlanView } from './schema.js';
import { frequencyTone, planStatusTone } from './view-model.js';

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface HiddenFieldVm {
  readonly name: string;
  readonly value: string;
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

export function buildPagination(basePath: string, params: Record<string, string | undefined>, page: number, pageSize: number, total: number): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number): string => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
    sp.set('page', String(p));
    return `${basePath}?${sp.toString()}`;
  };
  return {
    page,
    pageSize,
    totalPages,
    total,
    hasPrev: page > 1,
    hasNext: page < totalPages,
    prevHref: href(Math.max(1, page - 1)),
    nextHref: href(Math.min(totalPages, page + 1)),
  };
}

// ---------------- 巡检计划 ----------------

export interface PlanRowVm {
  readonly id: string;
  readonly name: string;
  readonly equipmentName: string;
  readonly equipmentAssetCode: string;
  readonly department: string;
  readonly frequencyLabel: string;
  readonly frequencyTone: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly itemCount: number;
  readonly updatedAt: string;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toPlanRowVm(v: PlanView, canWrite: boolean): PlanRowVm {
  return {
    id: v.id,
    name: v.name,
    equipmentName: v.equipmentName,
    equipmentAssetCode: v.equipmentAssetCode,
    department: v.departmentName || '—',
    frequencyLabel: v.frequencyLabel,
    frequencyTone: frequencyTone(v.frequency),
    statusLabel: v.statusLabel,
    statusTone: planStatusTone(v.status),
    itemCount: v.items.length,
    updatedAt: v.updatedAt,
    detailHref: `/inspections/plans/${v.id}`,
    editHref: canWrite ? `/inspections/plans/${v.id}/edit` : null,
  };
}

export interface PlanFilterInput {
  readonly q?: string;
  readonly status?: string;
  readonly frequency?: string;
}

export interface PlanFilterSelectsVm {
  readonly statusOptions: SelectOptionVm[];
  readonly frequencyOptions: SelectOptionVm[];
}

export function buildPlanFilterSelects(filter: PlanFilterInput): PlanFilterSelectsVm {
  return {
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...INSPECTION_PLAN_STATUSES.map((s) => ({ value: s, label: INSPECTION_PLAN_STATUS_LABELS[s], selected: s === filter.status })),
    ],
    frequencyOptions: [
      { value: '', label: '全部周期', selected: !filter.frequency },
      ...INSPECTION_FREQUENCIES.map((f) => ({ value: f, label: INSPECTION_FREQUENCY_LABELS[f], selected: f === filter.frequency })),
    ],
  };
}

export function buildPlanPagination(input: PlanFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  return buildPagination('/inspections/plans', { q: input.q, status: input.status, frequency: input.frequency }, input.page, input.pageSize, input.total);
}

export interface OptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected?: boolean;
}

export interface FormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'textarea' | 'select' | 'datetime';
  readonly value: string;
  readonly required: boolean;
  readonly readOnly: boolean;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly hint: string;
  readonly options: SelectOptionVm[];
}

export interface PlanFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly hiddenFields: HiddenFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
  readonly emptyEquipment: boolean;
}

export function fld(
  name: string,
  label: string,
  type: FormFieldVm['type'],
  value: string,
  opts: Partial<Pick<FormFieldVm, 'required' | 'readOnly' | 'maxLength' | 'placeholder' | 'hint' | 'options'>> = {},
): FormFieldVm {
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

export interface DepartmentOptionVm {
  readonly value: string;
  readonly label: string;
}

export interface UserOptionVm {
  readonly value: string;
  readonly label: string;
}

export function buildPlanForm(
  mode: 'create' | 'edit',
  rec: PlanView | null,
  idempotencyKey: string,
  equipmentOptions: readonly EquipmentOptionVm[],
  departmentOptions: readonly DepartmentOptionVm[],
): PlanFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const equipmentId = v?.equipmentId ?? (equipmentOptions[0]?.value ?? '');
  const departmentId = v?.departmentId ?? '';
  const frequency = v?.frequency ?? 'monthly';
  const deptOptions = [{ value: '', label: '不指定科室' }, ...departmentOptions];
  const fields: FormFieldVm[] = [
    fld('name', '计划名称', 'text', v?.name ?? '', { required: true, maxLength: 120, placeholder: '如 影像科 DR 月度巡检' }),
    fld('equipmentId', '巡检设备', 'select', equipmentId, {
      required: true,
      options: equipmentOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === equipmentId })),
      hint: equipmentOptions.length === 0 ? '暂无设备台账记录，请先维护设备台账' : '选择需要巡检的设备',
    }),
    fld('departmentId', '所属科室', 'select', departmentId, {
      options: deptOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === departmentId })),
    }),
    fld('frequency', '巡检周期', 'select', frequency, {
      required: true,
      options: INSPECTION_FREQUENCIES.map((f) => ({ value: f, label: INSPECTION_FREQUENCY_LABELS[f], selected: f === frequency })),
    }),
    fld('description', '计划说明', 'textarea', v?.description ?? '', { maxLength: 2000, placeholder: '巡检范围、注意事项' }),
    fld('itemsText', '巡检项（每行一项）', 'textarea', v ? v.items.map((it) => it.label).join('\n') : '', {
      required: true,
      maxLength: 5000,
      placeholder: '每行填写一个巡检项，例如：\n外观与附件完整\n电源与线缆正常',
      hint: '每行一个巡检项，最多 50 项，每项不超过 200 字',
    }),
  ];
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑巡检计划：${v.name}` : '新建巡检计划',
    action: edit ? `/inspections/plans/${v.id}` : '/inspections/plans',
    fields,
    hiddenFields: [],
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '创建计划',
    cancelHref: edit ? `/inspections/plans/${v.id}` : '/inspections/plans',
    emptyEquipment: equipmentOptions.length === 0,
  };
}

export interface PlanDetailVm {
  readonly plan: PlanView;
  readonly frequencyTone: string;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly editHref: string | null;
  readonly canToggleStatus: boolean;
  readonly toggleStatusLabel: string;
  readonly toggleAction: string;
  readonly toggleKey: string;
  readonly createTaskHref: string | null;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
}

export function buildPlanDetailVm(plan: PlanView, canWrite: boolean, toggleKey: string): PlanDetailVm {
  const active = plan.status === 'active';
  return {
    plan,
    frequencyTone: frequencyTone(plan.frequency),
    statusTone: planStatusTone(plan.status),
    canWrite,
    canEdit: canWrite,
    editHref: canWrite ? `/inspections/plans/${plan.id}/edit` : null,
    canToggleStatus: canWrite,
    toggleStatusLabel: active ? '停用计划' : '启用计划',
    toggleAction: active ? 'inactive' : 'active',
    toggleKey,
    createTaskHref: canWrite && active ? `/inspections/tasks/new?planId=${plan.id}` : null,
    backHref: '/inspections/plans',
    readOnlyNotice: canWrite ? null : '当前账号仅可查看巡检计划，不可编辑或启停。',
  };
}
