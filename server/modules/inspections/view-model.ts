/**
 * inspections 视图模型（纯函数，无 SQL）：行 → API 视图、周期/结果/状态/严重级别/动作文案、徽标色调、时间格式化（Asia/Shanghai 固定 +08:00）。
 * 模板只展示预计算值（蓝图 §3.6）。
 */
import {
  INSPECTION_FREQUENCY_LABELS,
  INSPECTION_ITEM_RESULT_LABELS,
  INSPECTION_PLAN_STATUS_LABELS,
  INSPECTION_RISK_ACTION_LABELS,
  INSPECTION_RISK_SEVERITY_LABELS,
  INSPECTION_RISK_STATUS_LABELS,
  INSPECTION_TASK_ACTION_LABELS,
  INSPECTION_TASK_STATUS_LABELS,
  type InspectionFrequency,
  type InspectionItemResult,
  type InspectionPlanStatus,
  type InspectionRiskAction,
  type InspectionRiskSeverity,
  type InspectionRiskStatus,
  type InspectionTaskAction,
  type InspectionTaskStatus,
} from './constants.js';
import type { PlanItemRow, PlanRow, TaskItemRow, TaskRow } from './repository.js';
import type { RiskLogRow, RiskRow } from './risk-repository.js';
import type { PlanView, RiskLogItem, RiskView, TaskView } from './schema.js';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 时间格式化为 Asia/Shanghai 的 YYYY-MM-DD HH:mm（无夏令时，固定 +08:00）。 */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())} ${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}`;
}

export function frequencyLabel(frequency: string): string {
  return (INSPECTION_FREQUENCY_LABELS as Record<string, string>)[frequency] ?? frequency;
}

export function planStatusLabel(status: string): string {
  return (INSPECTION_PLAN_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function itemResultLabel(result: string | null): string {
  if (!result) return '未检查';
  return (INSPECTION_ITEM_RESULT_LABELS as Record<string, string>)[result] ?? result;
}

export function taskStatusLabel(status: string): string {
  return (INSPECTION_TASK_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function riskSeverityLabel(severity: string): string {
  return (INSPECTION_RISK_SEVERITY_LABELS as Record<string, string>)[severity] ?? severity;
}

export function riskStatusLabel(status: string): string {
  return (INSPECTION_RISK_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function taskActionLabel(action: string): string {
  return (INSPECTION_TASK_ACTION_LABELS as Record<string, string>)[action] ?? action;
}

export function riskActionLabel(action: string): string {
  return (INSPECTION_RISK_ACTION_LABELS as Record<string, string>)[action] ?? action;
}

/** 巡检周期 → 徽标色调。 */
export function frequencyTone(frequency: string): 'ok' | 'warn' | 'muted' {
  if (frequency === 'daily') return 'warn';
  if (frequency === 'weekly') return 'ok';
  return 'muted';
}

/** 巡检计划状态 → 徽标色调。 */
export function planStatusTone(status: string): 'ok' | 'muted' {
  return status === 'active' ? 'ok' : 'muted';
}

/** 巡检任务状态 → 徽标色调。 */
export function taskStatusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' {
  if (status === 'completed') return 'ok';
  if (status === 'cancelled') return 'muted';
  if (status === 'in_progress') return 'warn';
  return 'muted';
}

/** 巡检项结果 → 徽标色调。 */
export function itemResultTone(result: string | null): 'ok' | 'danger' | 'muted' {
  if (result === 'ok') return 'ok';
  if (result === 'abnormal') return 'danger';
  return 'muted';
}

/** 风险等级 → 徽标色调。 */
export function riskSeverityTone(severity: string): 'danger' | 'warn' | 'muted' {
  if (severity === 'critical' || severity === 'high') return 'danger';
  if (severity === 'medium') return 'warn';
  return 'muted';
}

/** 风险待办状态 → 徽标色调。 */
export function riskStatusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' {
  if (status === 'verified' || status === 'closed') return 'ok';
  if (status === 'rectified') return 'warn';
  if (status === 'processing') return 'warn';
  return 'danger';
}

export function toPlanView(r: PlanRow, items: readonly PlanItemRow[]): PlanView {
  return {
    id: r.id,
    name: r.name,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    departmentId: r.department_id,
    departmentName: r.department_name ?? '',
    frequency: r.frequency,
    frequencyLabel: frequencyLabel(r.frequency),
    description: r.description,
    status: r.status,
    statusLabel: planStatusLabel(r.status),
    items: items.map((it) => ({ seq: it.seq, label: it.label, requiredItem: it.required_item })),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toTaskView(r: TaskRow, items: readonly TaskItemRow[]): TaskView {
  return {
    id: r.id,
    planId: r.plan_id,
    planName: r.plan_name ?? '',
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    departmentId: r.department_id,
    departmentName: r.department_name ?? '',
    assigneeId: r.assignee_id,
    assigneeName: r.assignee_name,
    title: r.title,
    dueAt: formatDateTime(r.due_at),
    status: r.status,
    statusLabel: taskStatusLabel(r.status),
    startedAt: r.started_at ? formatDateTime(r.started_at) : null,
    completedAt: r.completed_at ? formatDateTime(r.completed_at) : null,
    cancelledAt: r.cancelled_at ? formatDateTime(r.cancelled_at) : null,
    cancelReason: r.cancel_reason,
    summary: r.summary,
    items: items.map((it) => ({
      seq: it.seq,
      label: it.label,
      requiredItem: it.required_item,
      result: it.result ?? '',
      resultLabel: itemResultLabel(it.result),
      note: it.note,
    })),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toRiskView(r: RiskRow, now: Date = new Date()): RiskView {
  const overdue = r.due_at !== null && r.status !== 'verified' && r.status !== 'closed' && new Date(r.due_at).getTime() < now.getTime();
  return {
    id: r.id,
    taskId: r.task_id,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    departmentId: r.department_id,
    departmentName: r.department_name ?? '',
    title: r.title,
    description: r.description,
    severity: r.severity,
    severityLabel: riskSeverityLabel(r.severity),
    status: r.status,
    statusLabel: riskStatusLabel(r.status),
    assigneeId: r.assignee_id,
    assigneeName: r.assignee_name,
    dueAt: r.due_at ? formatDateTime(r.due_at) : null,
    overdue,
    processingAt: r.processing_at ? formatDateTime(r.processing_at) : null,
    processingNote: r.processing_note,
    rectifiedAt: r.rectified_at ? formatDateTime(r.rectified_at) : null,
    rectificationNote: r.rectification_note,
    rectifiedBy: r.rectified_by,
    rectifiedByName: r.rectified_by_name,
    verifiedAt: r.verified_at ? formatDateTime(r.verified_at) : null,
    verifiedBy: r.verified_by,
    verifiedByName: r.verified_by_name,
    verifyNote: r.verify_note,
    closedAt: r.closed_at ? formatDateTime(r.closed_at) : null,
    createdBy: r.created_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toRiskLogItem(r: RiskLogRow): RiskLogItem {
  return {
    id: String(r.id),
    riskId: r.risk_id,
    riskVersion: r.risk_version,
    action: r.action,
    actionLabel: riskActionLabel(r.action),
    fromStatus: r.from_status,
    fromStatusLabel: r.from_status ? riskStatusLabel(r.from_status) : '—',
    toStatus: r.to_status,
    toStatusLabel: riskStatusLabel(r.to_status),
    operatorId: r.operator_id,
    operatorName: r.operator_name,
    comment: r.comment,
    decidedAt: formatDateTime(r.decided_at),
  };
}

export type {
  InspectionFrequency,
  InspectionItemResult,
  InspectionPlanStatus,
  InspectionRiskAction,
  InspectionRiskSeverity,
  InspectionRiskStatus,
  InspectionTaskAction,
  InspectionTaskStatus,
};
