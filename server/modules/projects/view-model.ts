/**
 * projects 视图模型（纯函数，无 SQL）：行 → API 视图、文案/色调映射、时间与日期格式化（Asia/Shanghai 固定 +08:00）、
 * 项目进度与预警级别（重点项目监控）的纯函数计算（单测覆盖边界）。
 */
import {
  BID_STATUS_LABELS,
  MILESTONE_STATUS_LABELS,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_LABELS,
  RISK_LEVEL_LABELS,
  TENDER_METHOD_LABELS,
  TENDER_STATUS_LABELS,
  WARNING_LEVEL_LABELS,
  type BidStatus,
  type MilestoneStatus,
  type ProjectStatus,
  type ProjectType,
  type RiskLevel,
  type TenderMethod,
  type TenderStatus,
  type WarningLevel,
} from './constants.js';
import type { MilestoneRow, ProjectRow, WeeklyReportRow } from './repository.js';
import type { BidderRow, TenderRow } from './repository-tender.js';
import type { MilestoneView, ProjectView, WeeklyReportView } from './schema.js';
import type { BidderView, TenderView } from './schema-tender.js';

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

/** Asia/Shanghai 当日日期 YYYY-MM-DD（用于逾期/预警判断）。 */
export function shanghaiToday(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())}`;
}

export function projectTypeLabel(v: string): string {
  return (PROJECT_TYPE_LABELS as Record<string, string>)[v] ?? v;
}
export function projectStatusLabel(v: string): string {
  return (PROJECT_STATUS_LABELS as Record<string, string>)[v] ?? v;
}
export function milestoneStatusLabel(v: string): string {
  return (MILESTONE_STATUS_LABELS as Record<string, string>)[v] ?? v;
}
export function riskLabel(v: string): string {
  return (RISK_LEVEL_LABELS as Record<string, string>)[v] ?? v;
}
export function warningLabel(v: string): string {
  return (WARNING_LEVEL_LABELS as Record<string, string>)[v] ?? v;
}
export function tenderMethodLabel(v: string): string {
  return (TENDER_METHOD_LABELS as Record<string, string>)[v] ?? v;
}
export function tenderStatusLabel(v: string): string {
  return (TENDER_STATUS_LABELS as Record<string, string>)[v] ?? v;
}
export function bidStatusLabel(v: string): string {
  return (BID_STATUS_LABELS as Record<string, string>)[v] ?? v;
}

export function projectStatusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' | 'info' {
  if (status === 'completed') return 'ok';
  if (status === 'in_progress') return 'info';
  if (status === 'paused') return 'warn';
  if (status === 'cancelled') return 'danger';
  return 'muted';
}

export function milestoneStatusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' | 'info' {
  if (status === 'done') return 'ok';
  if (status === 'in_progress') return 'info';
  if (status === 'blocked') return 'danger';
  return 'muted';
}

export function riskTone(risk: string): 'ok' | 'warn' | 'danger' | 'muted' {
  if (risk === 'high') return 'danger';
  if (risk === 'medium') return 'warn';
  return 'ok';
}

export function warningTone(level: string): 'ok' | 'warn' | 'danger' | 'muted' | 'info' {
  if (level === 'danger') return 'danger';
  if (level === 'warn') return 'warn';
  if (level === 'info') return 'info';
  return 'muted';
}

export function tenderStatusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' | 'info' {
  if (status === 'awarded') return 'ok';
  if (status === 'announced' || status === 'opening' || status === 'evaluating') return 'info';
  if (status === 'planned') return 'warn';
  return 'danger';
}

export function bidStatusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' | 'info' {
  if (status === 'won') return 'ok';
  if (status === 'shortlisted' || status === 'submitted') return 'info';
  if (status === 'invited') return 'warn';
  if (status === 'disqualified') return 'danger';
  return 'muted';
}

/** 项目进度（0..100）：已完成=100；已取消=0；有周报取最新周报进度；否则按里程碑完成比例；无数据=0。 */
export function computeProjectProgress(p: {
  status: string;
  latestProgress?: number | null;
  milestoneTotal?: number;
  milestoneDone?: number;
}): number {
  if (p.status === 'completed') return 100;
  if (p.status === 'cancelled') return 0;
  if (typeof p.latestProgress === 'number' && Number.isFinite(p.latestProgress)) {
    return Math.max(0, Math.min(100, Math.round(p.latestProgress)));
  }
  const total = p.milestoneTotal ?? 0;
  const done = p.milestoneDone ?? 0;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

export interface ProjectWarning {
  readonly level: WarningLevel;
  readonly label: string;
  readonly reason: string;
}

/** 重点项目预警（纯函数）：已结束 → 正常；高风险 → 告警；里程碑逾期 → 预警；中风险 → 预警；超期 → 预警；实施中无周报 → 关注。 */
export function computeProjectWarning(
  p: {
    status: string;
    endDate: string | null;
    latestRisk?: string | null;
    latestReportWeek?: string | null;
    overdueMilestones?: number;
    isKeyProject?: boolean;
  },
  today: string,
): ProjectWarning {
  const mk = (level: WarningLevel, reason: string): ProjectWarning => ({ level, label: warningLabel(level), reason });
  if (p.status === 'completed' || p.status === 'cancelled') return mk('none', '');
  if (p.isKeyProject === false) return mk('none', '');
  if (p.latestRisk === 'high') return mk('danger', '最新周报为高风险');
  const overdue = p.overdueMilestones ?? 0;
  if (overdue > 0) return mk('warn', `有 ${overdue} 个里程碑逾期未完成`);
  if (p.latestRisk === 'medium') return mk('warn', '最新周报为中风险');
  if (p.endDate && p.endDate < today) return mk('warn', `已超过计划结束日期 ${p.endDate}`);
  if (p.status === 'in_progress' && !p.latestReportWeek) return mk('info', '实施中尚无周报');
  return mk('none', '');
}

export function toProjectView(r: ProjectRow, today: string = shanghaiToday()): ProjectView {
  const progress = computeProjectProgress({
    status: r.status,
    latestProgress: r.latest_progress ?? null,
    milestoneTotal: r.milestone_total ?? 0,
    milestoneDone: r.milestone_done ?? 0,
  });
  const risk = r.latest_risk ?? 'low';
  const warning = computeProjectWarning(
    {
      status: r.status,
      endDate: r.end_date,
      latestRisk: r.latest_risk ?? null,
      latestReportWeek: r.latest_report_week ?? null,
      overdueMilestones: r.overdue_milestones ?? 0,
      isKeyProject: r.is_key_project,
    },
    today,
  );
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    projectType: r.project_type,
    projectTypeLabel: projectTypeLabel(r.project_type),
    budget: r.budget,
    managerName: r.manager_name,
    department: r.department,
    status: r.status,
    statusLabel: projectStatusLabel(r.status),
    isKeyProject: r.is_key_project,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? null,
    approvalId: r.approval_id,
    startDate: r.start_date,
    endDate: r.end_date,
    description: r.description,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    progress,
    riskLevel: risk,
    riskLabel: riskLabel(risk),
    warningLevel: warning.level,
    warningLabel: warning.label,
    warningReason: warning.reason,
    milestoneTotal: r.milestone_total ?? 0,
    milestoneDone: r.milestone_done ?? 0,
    latestReportWeek: r.latest_report_week ?? null,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toMilestoneView(r: MilestoneRow, today: string = shanghaiToday()): MilestoneView {
  return {
    id: r.id,
    projectId: r.project_id,
    title: r.title,
    dueDate: r.due_date,
    status: r.status,
    statusLabel: milestoneStatusLabel(r.status),
    progress: r.progress,
    note: r.note,
    overdue: r.status !== 'done' && r.due_date !== null && r.due_date < today,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toWeeklyReportView(r: WeeklyReportRow): WeeklyReportView {
  return {
    id: r.id,
    projectId: r.project_id,
    weekStart: r.week_start,
    progress: r.progress,
    riskLevel: r.risk_level,
    riskLabel: riskLabel(r.risk_level),
    summary: r.summary,
    issues: r.issues,
    nextPlan: r.next_plan,
    reportedBy: r.reported_by,
    reportedByName: r.reported_by_name ?? r.reported_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toTenderView(r: TenderRow): TenderView {
  return {
    id: r.id,
    code: r.code,
    title: r.title,
    projectId: r.project_id,
    projectName: r.project_name ?? null,
    method: r.method,
    methodLabel: tenderMethodLabel(r.method),
    budget: r.budget,
    announcementDate: r.announcement_date,
    bidDeadline: r.bid_deadline,
    bidOpeningDate: r.bid_opening_date,
    status: r.status,
    statusLabel: tenderStatusLabel(r.status),
    awardWinnerName: r.award_winner_name,
    awardAmount: r.award_amount,
    awardDate: r.award_date,
    resultNote: r.result_note,
    description: r.description,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    bidderCount: r.bidder_count ?? 0,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toBidderView(r: BidderRow): BidderView {
  return {
    id: r.id,
    tenderId: r.tender_id,
    supplierName: r.supplier_name,
    quoteAmount: r.quote_amount,
    contactName: r.contact_name,
    contactPhone: r.contact_phone,
    bidStatus: r.bid_status,
    bidStatusLabel: bidStatusLabel(r.bid_status),
    score: r.score,
    remark: r.remark,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export type { BidStatus, MilestoneStatus, ProjectStatus, ProjectType, RiskLevel, TenderMethod, TenderStatus, WarningLevel };
