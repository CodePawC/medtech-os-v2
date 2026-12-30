/**
 * workorders 视图模型（纯函数，无 SQL）：行 → API 视图、状态/优先级/动作文案、时间格式化（Asia/Shanghai 固定 +08:00）。
 * 模板只展示预计算值（蓝图 §3.6）。
 */
import {
  WORKORDER_ACTION_LABELS,
  WORKORDER_PRIORITY_LABELS,
  WORKORDER_STATUS_LABELS,
  type WorkorderHistoryAction,
  type WorkorderPriority,
  type WorkorderStatus,
} from './constants.js';
import type { WorkorderHistoryRow, WorkorderRow } from './repository.js';
import type { WorkorderHistoryItem, WorkorderView } from './schema.js';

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

export function priorityLabel(priority: string): string {
  return (WORKORDER_PRIORITY_LABELS as Record<string, string>)[priority] ?? priority;
}

export function statusLabel(status: string): string {
  return (WORKORDER_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function actionLabel(action: string): string {
  return (WORKORDER_ACTION_LABELS as Record<string, string>)[action] ?? action;
}

/** 优先级 → 徽标色调（模板用 badge-<tone> 展示，不在模板中判断）。 */
export function priorityTone(priority: string): 'danger' | 'warn' | 'muted' {
  if (priority === 'urgent') return 'danger';
  if (priority === 'high') return 'warn';
  return 'muted';
}

/** 状态 → 徽标色调。 */
export function statusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' {
  if (status === 'closed' || status === 'clinically_accepted') return 'ok';
  if (status === 'cancelled') return 'muted';
  if (status === 'completed' || status === 'arrived' || status === 'accepted') return 'ok';
  return 'warn';
}

export function toWorkorderView(r: WorkorderRow): WorkorderView {
  return {
    id: r.id,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    reporterId: r.reporter_id,
    reporterName: r.reporter_name,
    department: r.department,
    contactPhone: r.contact_phone,
    title: r.title,
    description: r.description,
    priority: r.priority,
    priorityLabel: priorityLabel(r.priority),
    status: r.status,
    statusLabel: statusLabel(r.status),
    assignedTo: r.assigned_to,
    assignedToName: r.assigned_to_name,
    dispatchNote: r.dispatch_note,
    dispatchedAt: r.dispatched_at ? formatDateTime(r.dispatched_at) : null,
    acceptedAt: r.accepted_at ? formatDateTime(r.accepted_at) : null,
    arrivedAt: r.arrived_at ? formatDateTime(r.arrived_at) : null,
    completedAt: r.completed_at ? formatDateTime(r.completed_at) : null,
    completionNote: r.completion_note,
    clinicallyAcceptedAt: r.clinically_accepted_at ? formatDateTime(r.clinically_accepted_at) : null,
    clinicalNote: r.clinical_note,
    closedAt: r.closed_at ? formatDateTime(r.closed_at) : null,
    cancelledAt: r.cancelled_at ? formatDateTime(r.cancelled_at) : null,
    cancelReason: r.cancel_reason,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toWorkorderHistoryItem(r: WorkorderHistoryRow): WorkorderHistoryItem {
  return {
    id: String(r.id),
    workorderId: r.workorder_id,
    workorderVersion: r.workorder_version,
    action: r.action,
    actionLabel: actionLabel(r.action),
    fromStatus: r.from_status,
    fromStatusLabel: r.from_status ? statusLabel(r.from_status) : '—',
    toStatus: r.to_status,
    toStatusLabel: statusLabel(r.to_status),
    operatorId: r.operator_id,
    operatorName: r.operator_name,
    comment: r.comment,
    decidedAt: formatDateTime(r.decided_at),
  };
}

export type { WorkorderHistoryAction, WorkorderPriority, WorkorderStatus };
