/**
 * projects SSR 视图模型（项目详情 / 里程碑 / 周报部分，纯函数，无 SQL）：详情 VM（状态动作、里程碑、周报表单按状态与权限预计算）。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import {
  MILESTONE_STATUSES,
  MILESTONE_STATUS_LABELS,
  RISK_LEVELS,
  RISK_LEVEL_LABELS,
} from './constants.js';
import type { MilestoneView, ProjectView, WeeklyReportView } from './schema.js';
import { milestoneStatusTone, projectStatusTone, riskTone, warningTone } from './view-model.js';
import type { FormFieldVm, SelectOptionVm } from './page-model.js';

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
export interface MilestoneRowVm extends MilestoneView {
  readonly statusTone: string;
  readonly progressLabel: string;
  readonly dueDateLabel: string;
  readonly overdueLabel: string;
  readonly editKey: string;
  readonly statusOptions: SelectOptionVm[];
}

export function toMilestoneRowVm(m: MilestoneView, keys: { editKey: string }): MilestoneRowVm {
  return {
    ...m,
    statusTone: milestoneStatusTone(m.status),
    progressLabel: `${m.progress}%`,
    dueDateLabel: m.dueDate ?? '—',
    overdueLabel: m.overdue ? '已逾期' : '',
    editKey: keys.editKey,
    statusOptions: selectOptions(MILESTONE_STATUSES, MILESTONE_STATUS_LABELS, m.status),
  };
}

export interface WeeklyReportVm extends WeeklyReportView {
  readonly riskTone: string;
  readonly progressLabel: string;
}

export function toWeeklyReportVm(r: WeeklyReportView): WeeklyReportVm {
  return { ...r, riskTone: riskTone(r.riskLevel), progressLabel: `${r.progress}%` };
}

export interface StatusActionVm {
  readonly action: string;
  readonly label: string;
  readonly key: string;
  readonly primary: boolean;
}

export interface ProjectDetailVm {
  readonly project: ProjectView;
  readonly statusTone: string;
  readonly warningTone: string;
  readonly progressLabel: string;
  readonly budgetLabel: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly isKey: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly milestones: MilestoneRowVm[];
  readonly reports: WeeklyReportVm[];
  readonly milestoneForm: MilestoneFormVm;
  readonly weeklyForm: WeeklyFormVm;
  readonly canAddMilestone: boolean;
  readonly canAddWeekly: boolean;
  readonly statusActions: StatusActionVm[];
  readonly keyProjectHref: string;
  readonly tendersHref: string;
}

export function buildProjectDetailVm(
  project: ProjectView,
  milestones: MilestoneView[],
  reports: WeeklyReportView[],
  canWrite: boolean,
  keys: {
    statusKeys: Record<string, string>;
    milestoneEditKeys: Record<string, string>;
    milestoneCreateKey: string;
    weeklyCreateKey: string;
    today: string;
  },
): ProjectDetailVm {
  const terminal = project.status === 'completed' || project.status === 'cancelled';
  const actions: { action: string; label: string; primary: boolean }[] = [];
  if (canWrite && project.status === 'planning') actions.push({ action: 'start', label: '启动实施', primary: true });
  if (canWrite && project.status === 'in_progress') actions.push({ action: 'pause', label: '暂停项目', primary: false }, { action: 'complete', label: '完成项目', primary: true });
  if (canWrite && project.status === 'paused') actions.push({ action: 'resume', label: '恢复实施', primary: true });
  if (canWrite && !terminal) actions.push({ action: 'cancel', label: '取消项目', primary: false });
  return {
    project,
    statusTone: projectStatusTone(project.status),
    warningTone: warningTone(project.warningLevel),
    progressLabel: `${project.progress}%`,
    budgetLabel: moneyLabel(project.budget),
    canWrite,
    canEdit: canWrite && project.status !== 'cancelled',
    isKey: project.isKeyProject,
    editHref: canWrite && project.status !== 'cancelled' ? `/projects/${project.id}/edit` : null,
    backHref: '/projects',
    readOnlyNotice: project.status === 'cancelled' ? '项目已取消，资料只读。' : project.status === 'completed' ? '项目已完成，里程碑与周报不可再变更。' : null,
    milestones: milestones.map((m) => toMilestoneRowVm(m, { editKey: keys.milestoneEditKeys[m.id] ?? '' })),
    reports: reports.map(toWeeklyReportVm),
    milestoneForm: buildMilestoneForm('create', null, keys.milestoneCreateKey, project.id),
    weeklyForm: buildWeeklyForm(keys.weeklyCreateKey, project.id, project.progress, keys.today),
    canAddMilestone: canWrite && !terminal,
    canAddWeekly: canWrite && !terminal && project.isKeyProject,
    statusActions: actions.map((a) => ({ ...a, key: keys.statusKeys[a.action] ?? '' })),
    keyProjectHref: '/key-projects',
    tendersHref: '/tenders',
  };
}

export interface MilestoneFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

export function buildMilestoneForm(mode: 'create' | 'edit', rec: MilestoneView | null, idempotencyKey: string, projectId: string): MilestoneFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const status = v?.status ?? 'pending';
  const fields: FormFieldVm[] = [
    fld('title', '里程碑名称', 'text', v?.title ?? '', { required: true, maxLength: 200, placeholder: '如 设备到货验收' }),
    fld('dueDate', '截止日期', 'date', v?.dueDate ?? '', { hint: '可留空；逾期未完成将触发预警' }),
    fld('status', '状态', 'select', status, { required: true, options: selectOptions(MILESTONE_STATUSES, MILESTONE_STATUS_LABELS, status) }),
    fld('progress', '进度（%）', 'number', String(v?.progress ?? 0), { hint: '0–100；已完成自动记 100，待开始记 0' }),
    fld('note', '备注', 'textarea', v?.note ?? '', { maxLength: 1000, placeholder: '交付物、依赖或阻塞说明' }),
  ];
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑里程碑：${v.title}` : '新增里程碑',
    action: edit ? `/projects/${projectId}/milestones/${v.id}` : `/projects/${projectId}/milestones`,
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存里程碑' : '新增里程碑',
    cancelHref: `/projects/${projectId}`,
  };
}

export interface WeeklyFormVm {
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

export function buildWeeklyForm(idempotencyKey: string, projectId: string, currentProgress: number, today: string): WeeklyFormVm {
  const fields: FormFieldVm[] = [
    fld('weekStart', '周起始日（周一）', 'date', today, { required: true, hint: '同一项目同一周只能提交一份周报' }),
    fld('progress', '整体进度（%）', 'number', String(currentProgress), { required: true, hint: '0–100' }),
    fld('riskLevel', '风险级别', 'select', 'low', { required: true, options: selectOptions(RISK_LEVELS, RISK_LEVEL_LABELS, 'low') }),
    fld('summary', '本周总结', 'textarea', '', { required: true, maxLength: 2000, placeholder: '本周完成事项与进展' }),
    fld('issues', '存在问题', 'textarea', '', { maxLength: 2000, placeholder: '风险、阻塞与需协调事项（可选）' }),
    fld('nextPlan', '下周计划', 'textarea', '', { maxLength: 2000, placeholder: '下周计划与里程碑安排（可选）' }),
  ];
  return {
    title: '提交周报',
    action: `/projects/${projectId}/weekly-reports`,
    fields,
    idempotencyKey,
    submitLabel: '提交周报',
    cancelHref: `/projects/${projectId}`,
  };
}

/** 项目详情页的里程碑编辑表单：按当前里程碑记录构建（用于回显/测试）。 */
export function buildMilestoneEditForm(m: MilestoneView, projectId: string, idempotencyKey: string): MilestoneFormVm {
  return buildMilestoneForm('edit', m, idempotencyKey, projectId);
}
