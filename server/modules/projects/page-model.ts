/**
 * projects SSR 视图模型（项目台账 / 重点项目监控部分，纯函数，无 SQL）：项目列表行/筛选/分页、项目表单。
 * 项目详情/里程碑/周报 VM 见 page-model-detail.ts；招标部分见 page-model-tender.ts。模板只做展示循环（for/each）。
 */
import {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPES,
  PROJECT_TYPE_LABELS,
} from './constants.js';
import type { ProjectView } from './schema.js';
import { projectStatusTone, riskTone, warningTone } from './view-model.js';
export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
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

export interface LinkTabVm {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
}

export function buildProjectTabs(active: 'projects' | 'key-projects' | 'tenders'): LinkTabVm[] {
  return [
    { key: 'projects', label: '项目台账', href: '/projects', active: active === 'projects' },
    { key: 'key-projects', label: '重点项目监控', href: '/key-projects', active: active === 'key-projects' },
    { key: 'tenders', label: '招标项目', href: '/tenders', active: active === 'tenders' },
  ];
}

export interface FormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'textarea' | 'select' | 'number' | 'date';
  readonly value: string;
  readonly required: boolean;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly hint: string;
  readonly options: SelectOptionVm[];
}

function fld(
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
    maxLength: opts.maxLength ?? 0,
    placeholder: opts.placeholder ?? '',
    hint: opts.hint ?? '',
    options: opts.options ?? [],
  };
}

function selectOptions(values: readonly string[], labels: Record<string, string>, current: string): SelectOptionVm[] {
  return values.map((v) => ({ value: v, label: labels[v] ?? v, selected: v === current }));
}

function moneyLabel(v: string): string {
  return `¥${v}`;
}

export interface ProjectRowVm {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly projectTypeLabel: string;
  readonly budgetLabel: string;
  readonly managerName: string;
  readonly department: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly isKeyProject: boolean;
  readonly progressLabel: string;
  readonly progress: number;
  readonly milestoneLabel: string;
  readonly warningLabel: string;
  readonly warningTone: string;
  readonly warningReason: string;
  readonly hasWarning: boolean;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toProjectRowVm(v: ProjectView, canWrite: boolean): ProjectRowVm {
  return {
    id: v.id,
    code: v.code,
    name: v.name,
    projectTypeLabel: v.projectTypeLabel,
    budgetLabel: moneyLabel(v.budget),
    managerName: v.managerName || '—',
    department: v.department || '—',
    statusLabel: v.statusLabel,
    statusTone: projectStatusTone(v.status),
    isKeyProject: v.isKeyProject,
    progressLabel: `${v.progress}%`,
    progress: v.progress,
    milestoneLabel: `${v.milestoneDone}/${v.milestoneTotal}`,
    warningLabel: v.warningLabel,
    warningTone: warningTone(v.warningLevel),
    warningReason: v.warningReason,
    hasWarning: v.warningLevel !== 'none',
    detailHref: `/projects/${v.id}`,
    editHref: canWrite && v.status !== 'cancelled' ? `/projects/${v.id}/edit` : null,
  };
}

/** 重点项目监控卡片：在列表行基础上附加最新周报与风险信息。 */
export interface KeyProjectCardVm extends ProjectRowVm {
  readonly riskLabel: string;
  readonly riskTone: string;
  readonly latestReportWeek: string;
  readonly latestReportLabel: string;
  readonly monitorHref: string;
}

export function toKeyProjectCardVm(v: ProjectView, canWrite: boolean): KeyProjectCardVm {
  const row = toProjectRowVm(v, canWrite);
  return {
    ...row,
    riskLabel: v.riskLabel,
    riskTone: riskTone(v.riskLevel),
    latestReportWeek: v.latestReportWeek ?? '—',
    latestReportLabel: v.latestReportWeek ? `最新周报 ${v.latestReportWeek}` : '尚无周报',
    monitorHref: `/projects/${v.id}`,
  };
}

export interface ProjectFilterInput {
  readonly q?: string;
  readonly projectType?: string;
  readonly status?: string;
  readonly isKeyProject?: boolean;
}

export function buildProjectPagination(input: ProjectFilterInput & { basePath: string; page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    if (input.q) p.set('q', input.q);
    if (input.projectType) p.set('projectType', input.projectType);
    if (input.status) p.set('status', input.status);
    if (input.isKeyProject !== undefined) p.set('isKeyProject', String(input.isKeyProject));
    p.set('page', String(page));
    return `${input.basePath}?${p.toString()}`;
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

export interface ProjectFilterSelectsVm {
  readonly typeOptions: SelectOptionVm[];
  readonly statusOptions: SelectOptionVm[];
  readonly keyOptions: SelectOptionVm[];
}

export function buildProjectFilterSelects(filter: ProjectFilterInput): ProjectFilterSelectsVm {
  const keyValue = filter.isKeyProject === undefined ? '' : String(filter.isKeyProject);
  return {
    typeOptions: [
      { value: '', label: '全部类型', selected: !filter.projectType },
      ...PROJECT_TYPES.map((t) => ({ value: t, label: PROJECT_TYPE_LABELS[t], selected: t === filter.projectType })),
    ],
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...PROJECT_STATUSES.map((s) => ({ value: s, label: PROJECT_STATUS_LABELS[s], selected: s === filter.status })),
    ],
    keyOptions: [
      { value: '', label: '全部项目', selected: keyValue === '' },
      { value: 'true', label: '仅重点项目', selected: keyValue === 'true' },
      { value: 'false', label: '仅普通项目', selected: keyValue === 'false' },
    ],
  };
}

export interface ProjectFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

export function buildProjectForm(
  mode: 'create' | 'edit',
  rec: ProjectView | null,
  idempotencyKey: string,
  equipmentOptions: readonly { value: string; label: string }[] = [],
): ProjectFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const type = v?.projectType ?? 'equipment';
  const status = v?.status ?? 'planning';
  const keyValue = v?.isKeyProject ? 'true' : 'false';
  const equipmentId = v?.equipmentId ?? '';
  const eqOptions: SelectOptionVm[] = [
    { value: '', label: '不关联设备', selected: equipmentId === '' },
    ...equipmentOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === equipmentId })),
  ];
  const fields: FormFieldVm[] = [
    fld('code', '项目编号', 'text', v?.code ?? '', { required: true, maxLength: 32, placeholder: '如 PRJ-2026-001' }),
    fld('name', '项目名称', 'text', v?.name ?? '', { required: true, maxLength: 200, placeholder: '如 影像设备更新项目' }),
    fld('projectType', '项目类型', 'select', type, { required: true, options: selectOptions(PROJECT_TYPES, PROJECT_TYPE_LABELS, type) }),
    fld('budget', '预算（元）', 'text', v?.budget ?? '0', { required: true, maxLength: 15, placeholder: '0.00', hint: '金额字符串，最多 2 位小数' }),
    fld('managerName', '负责人', 'text', v?.managerName ?? '', { maxLength: 100, placeholder: '项目负责人姓名' }),
    fld('department', '牵头部门', 'text', v?.department ?? '', { maxLength: 100, placeholder: '如 设备科' }),
    fld('isKeyProject', '重点项目', 'select', keyValue, {
      required: true,
      options: [
        { value: 'false', label: '否', selected: keyValue === 'false' },
        { value: 'true', label: '是（纳入重点项目监控）', selected: keyValue === 'true' },
      ],
    }),
    fld('equipmentId', '关联设备', 'select', equipmentId, { options: eqOptions, hint: '可选：从设备台账选择' }),
    fld('approvalId', '关联审批单', 'text', v?.approvalId ?? '', { maxLength: 72, placeholder: 'APR-xxxx（可选）', hint: '填写审批单编号，仅记录关联' }),
    fld('startDate', '开始日期', 'date', v?.startDate ?? '', { hint: '可留空；YYYY-MM-DD' }),
    fld('endDate', '结束日期', 'date', v?.endDate ?? '', { hint: '不得早于开始日期' }),
    fld('description', '项目说明', 'textarea', v?.description ?? '', { maxLength: 2000, placeholder: '项目背景、目标与范围' }),
  ];
  if (!edit) {
    fields.splice(6, 0, fld('status', '初始状态', 'select', status, { required: true, options: selectOptions(PROJECT_STATUSES, PROJECT_STATUS_LABELS, status) }));
  }
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑项目：${v.name}` : '新建项目',
    action: edit ? `/projects/${v.id}` : '/projects',
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '创建项目',
    cancelHref: edit ? `/projects/${v.id}` : '/projects',
  };
}

