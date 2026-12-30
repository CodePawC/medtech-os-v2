/**
 * inspections SSR 视图模型（风险待办）：风险列表行、筛选选项、分页、登记表单、详情 VM。
 * 纯函数，无 SQL；模板只做展示循环（for/each）。
 */
import {
  INSPECTION_RISK_SEVERITIES,
  INSPECTION_RISK_SEVERITY_LABELS,
  INSPECTION_RISK_STATUSES,
  INSPECTION_RISK_STATUS_LABELS,
} from './constants.js';
import type { RiskLogItem, RiskView } from './schema.js';
import { riskSeverityTone, riskStatusTone } from './view-model.js';
import {
  buildPagination,
  fld,
  type DepartmentOptionVm,
  type EquipmentOptionVm,
  type FormFieldVm,
  type PaginationVm,
  type SelectOptionVm,
  type UserOptionVm,
} from './vm-forms.js';

// ---------------- 风险待办 ----------------

export interface RiskRowVm {
  readonly id: string;
  readonly title: string;
  readonly equipmentName: string;
  readonly equipmentAssetCode: string;
  readonly assigneeName: string;
  readonly severityLabel: string;
  readonly severityTone: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly dueAt: string;
  readonly overdue: boolean;
  readonly overdueLabel: string;
  readonly detailHref: string;
}

export function toRiskRowVm(v: RiskView): RiskRowVm {
  return {
    id: v.id,
    title: v.title,
    equipmentName: v.equipmentName,
    equipmentAssetCode: v.equipmentAssetCode,
    assigneeName: v.assigneeName,
    severityLabel: v.severityLabel,
    severityTone: riskSeverityTone(v.severity),
    statusLabel: v.statusLabel,
    statusTone: riskStatusTone(v.status),
    dueAt: v.dueAt ?? '未设置',
    overdue: v.overdue,
    overdueLabel: v.overdue ? '已超期' : '',
    detailHref: `/inspection-risks/${v.id}`,
  };
}

export interface RiskFilterInput {
  readonly q?: string;
  readonly status?: string;
  readonly severity?: string;
  readonly overdue?: string;
}

export interface RiskFilterSelectsVm {
  readonly statusOptions: SelectOptionVm[];
  readonly severityOptions: SelectOptionVm[];
}

export function buildRiskFilterSelects(filter: RiskFilterInput): RiskFilterSelectsVm {
  return {
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...INSPECTION_RISK_STATUSES.map((s) => ({ value: s, label: INSPECTION_RISK_STATUS_LABELS[s], selected: s === filter.status })),
    ],
    severityOptions: [
      { value: '', label: '全部等级', selected: !filter.severity },
      ...INSPECTION_RISK_SEVERITIES.map((s) => ({ value: s, label: INSPECTION_RISK_SEVERITY_LABELS[s], selected: s === filter.severity })),
    ],
  };
}

export function buildRiskPagination(input: RiskFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  return buildPagination('/inspection-risks', { q: input.q, status: input.status, severity: input.severity, overdue: input.overdue }, input.page, input.pageSize, input.total);
}

export interface HiddenFieldVm {
  readonly name: string;
  readonly value: string;
}

export interface RiskFormVm {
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

export function buildRiskForm(
  idempotencyKey: string,
  equipmentOptions: readonly EquipmentOptionVm[],
  departmentOptions: readonly DepartmentOptionVm[],
  assigneeOptions: readonly UserOptionVm[],
  preset: { equipmentId?: string; taskId?: string; title?: string } = {},
): RiskFormVm {
  const equipmentId = preset.equipmentId ?? (equipmentOptions[0]?.value ?? '');
  const assigneeId = assigneeOptions[0]?.value ?? '';
  const severity = 'medium';
  const deptOptions = [{ value: '', label: '不指定科室' }, ...departmentOptions];
  const fields: FormFieldVm[] = [
    fld('equipmentId', '关联设备', 'select', equipmentId, {
      required: true,
      options: equipmentOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === equipmentId })),
      hint: equipmentOptions.length === 0 ? '暂无设备台账记录，请先维护设备台账' : '选择存在风险隐患的设备',
    }),
    fld('departmentId', '所属科室', 'select', '', {
      options: deptOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === '' })),
    }),
    fld('title', '风险标题', 'text', preset.title ?? '', { required: true, maxLength: 200, placeholder: '如 球管温度异常偏高' }),
    fld('severity', '风险等级', 'select', severity, {
      required: true,
      options: INSPECTION_RISK_SEVERITIES.map((s) => ({ value: s, label: INSPECTION_RISK_SEVERITY_LABELS[s], selected: s === severity })),
    }),
    fld('assigneeId', '处理人', 'select', assigneeId, {
      required: true,
      options: assigneeOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === assigneeId })),
      hint: assigneeOptions.length === 0 ? '暂无可指派处理人（需 admin/engineer 角色）' : '指派负责整改的处理人',
    }),
    fld('dueAt', '整改期限（可选）', 'datetime', '', { placeholder: '如 2026-12-31T18:00', hint: '超过期限未验证/关闭将标记超期预警' }),
    fld('description', '风险描述', 'textarea', '', { maxLength: 5000, placeholder: '描述风险现象、可能影响与建议措施' }),
  ];
  const hiddenFields: HiddenFieldVm[] = preset.taskId ? [{ name: 'taskId', value: preset.taskId }] : [];
  return {
    title: '登记风险待办',
    action: '/inspection-risks',
    fields,
    hiddenFields,
    idempotencyKey,
    submitLabel: '登记风险',
    cancelHref: '/inspection-risks',
    emptyEquipment: equipmentOptions.length === 0,
    emptyAssignee: assigneeOptions.length === 0,
  };
}

export interface RiskDetailVm {
  readonly risk: RiskView;
  readonly severityTone: string;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canVerify: boolean;
  readonly canStart: boolean;
  readonly canRectify: boolean;
  readonly canVerifyAction: boolean;
  readonly canClose: boolean;
  readonly startKey: string;
  readonly rectifyKey: string;
  readonly verifyKey: string;
  readonly closeKey: string;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly logs: readonly RiskLogItem[];
}

export interface RiskDetailPermissions {
  readonly canWrite: boolean;
  readonly canVerify: boolean;
}

export function buildRiskDetailVm(
  risk: RiskView,
  perms: RiskDetailPermissions,
  keys: { startKey: string; rectifyKey: string; verifyKey: string; closeKey: string },
  logs: readonly RiskLogItem[],
): RiskDetailVm {
  const s = risk.status;
  const canStart = perms.canWrite && s === 'open';
  const canRectify = perms.canWrite && (s === 'open' || s === 'processing');
  const canVerifyAction = perms.canVerify && s === 'rectified';
  const canClose = perms.canVerify && s === 'verified';
  const terminal = s === 'closed';
  return {
    risk,
    severityTone: riskSeverityTone(risk.severity),
    statusTone: riskStatusTone(s),
    canWrite: perms.canWrite,
    canVerify: perms.canVerify,
    canStart,
    canRectify,
    canVerifyAction,
    canClose,
    startKey: keys.startKey,
    rectifyKey: keys.rectifyKey,
    verifyKey: keys.verifyKey,
    closeKey: keys.closeKey,
    backHref: '/inspection-risks',
    readOnlyNotice: terminal
      ? '风险待办已关闭，只读。'
      : perms.canWrite
        ? null
        : perms.canVerify
          ? null
          : '当前账号仅可查看风险待办，不可处理或验证。',
    logs,
  };
}
