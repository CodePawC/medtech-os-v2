/** negotiation 视图映射（纯函数：行 → API 视图；时间固定 Asia/Shanghai +08:00）。 */
import {
  NEGOTIATION_STATUS_LABELS,
  NEGOTIATION_STATUS_TONES,
  QUOTE_STATUS_LABELS,
  SIGN_OFF_DECISION_LABELS,
  PARTICIPANT_STATUS_LABELS,
  RECORDING_STATUS_LABELS,
  type NegotiationStatus,
  type QuoteStatus,
  type SignOffDecision,
  type ParticipantStatus,
  type RecordingStatus,
  type ParticipantRole,
} from './constants.js';
import type {
  LogRow,
  NegotiationRow,
  ParticipantRow,
  QuoteRow,
  RecordingRow,
  RoundRow,
  SignoffRow,
} from './types.js';
import type {
  LogView,
  NegotiationView,
  ParticipantView,
  QuoteView,
  RecordingView,
  RoundView,
  SignoffView,
} from './schema.js';

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const shifted = new Date(d.getTime() + TZ_OFFSET_MS);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

export function toNegotiationView(row: NegotiationRow): NegotiationView {
  const status = row.status as NegotiationStatus;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    statusLabel: NEGOTIATION_STATUS_LABELS[status] ?? row.status,
    hostId: row.hostId,
    hostName: row.hostName,
    roundOpen: row.roundOpen,
    currentRoundNo: row.currentRoundNo,
    pausedAt: row.pausedAt,
    endedAt: row.endedAt,
    archivedAt: row.archivedAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function statusTone(status: string): string {
  return NEGOTIATION_STATUS_TONES[status as NegotiationStatus] ?? 'muted';
}

export function quoteStatusTone(status: string): string {
  return status === 'submitted' ? 'ok' : 'warn';
}

export function participantStatusTone(status: string): string {
  return status === 'admitted' ? 'ok' : status === 'removed' ? 'danger' : 'warn';
}

export function recordingStatusTone(status: string): string {
  return status === 'active' ? 'ok' : status === 'failed' ? 'danger' : 'muted';
}

export function signoffDecisionTone(decision: string): string {
  return decision === 'agree' ? 'ok' : decision === 'reject' ? 'danger' : 'warn';
}

export function toRoundView(r: RoundRow): RoundView {
  return {
    id: r.id,
    roundNo: r.roundNo,
    status: r.status,
    openedByName: r.openedByName ?? '',
    closedByName: r.closedByName ?? '',
    openedAt: r.openedAt,
    closedAt: r.closedAt,
  };
}

export function toQuoteView(q: QuoteRow): QuoteView {
  return {
    id: q.id,
    negotiationId: q.negotiationId,
    roundId: q.roundId,
    roundNo: q.roundNo,
    supplierId: q.supplierId,
    supplierName: q.supplierName,
    amount: q.amount,
    note: q.note,
    status: q.status,
    statusLabel: QUOTE_STATUS_LABELS[q.status as QuoteStatus] ?? q.status,
    submittedByName: q.submittedByName ?? '',
    returnedByName: q.returnedByName ?? '',
    returnedReason: q.returnedReason ?? '',
    returnedAt: q.returnedAt,
    version: q.version,
    createdAt: q.createdAt,
    updatedAt: q.updatedAt,
  };
}

export function toLogView(l: LogRow): LogView {
  return {
    id: l.id,
    visibility: l.visibility,
    action: l.action,
    actorName: l.actorName,
    message: l.message,
    createdAt: l.createdAt,
  };
}

export function toSignoffView(s: SignoffRow): SignoffView {
  return {
    id: s.id,
    signerId: s.signerId,
    signerName: s.signerName,
    decision: s.decision,
    decisionLabel: SIGN_OFF_DECISION_LABELS[s.decision as SignOffDecision] ?? s.decision,
    comment: s.comment,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export function toParticipantView(p: ParticipantRow): ParticipantView {
  return {
    id: p.id,
    userId: p.userId,
    displayName: p.displayName,
    role: p.role,
    supplierId: p.supplierId,
    supplierName: p.supplierName ?? '',
    status: p.status,
    statusLabel: PARTICIPANT_STATUS_LABELS[p.status as ParticipantStatus] ?? p.status,
    micMuted: p.micMuted,
    cameraEnabled: p.cameraEnabled,
    checkedInAt: p.checkedInAt,
    admittedAt: p.admittedAt,
  };
}

export function toRecordingView(r: RecordingRow): RecordingView {
  return {
    id: r.id,
    egressId: r.egressId,
    status: r.status,
    statusLabel: RECORDING_STATUS_LABELS[r.status as RecordingStatus] ?? r.status,
    startedByName: r.startedByName ?? '',
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    errorMessage: r.errorMessage ?? '',
  };
}

export function participantRoleLabel(role: ParticipantRole | string): string {
  if (role === 'host') return '主持人';
  if (role === 'supplier') return '供应商';
  return '院内成员';
}

export function canHostStatus(status: NegotiationStatus): boolean {
  return status === 'open' || status === 'paused';
}

export function logActionLabel(action: string): string {
  const map: Record<string, string> = {
    create: '创建',
    round_open: '开启轮次',
    round_close: '关闭轮次',
    pause: '暂停',
    resume: '恢复',
    end: '结束',
    archive: '归档',
    register: '报名签到',
    admit: '准入',
    mute: '静音控制',
    quote_submit: '提交报价',
    quote_return: '退回报价',
    signoff: '会签',
    recording_start: '开始录制',
    recording_stop: '停止录制',
  };
  return map[action] ?? action;
}
