/**
 * negotiation 模块常量（S5-c 阳光议价；与迁移 0013_negotiation 的 CHECK 约束保持一一对应）。
 */
import { PERMISSIONS, type KnownPermission } from '../../shared/rbac.js';

export const NEGOTIATION_ENTITY = 'negotiation';
export const NEGOTIATION_QUOTE_ENTITY = 'negotiation_quote';
export const NEGOTIATION_PREFIX = 'NEG-';
export const NEGOTIATION_QUOTE_PREFIX = 'NQ-';
export const NEGOTIATION_RECORDING_PREFIX = 'NRC-';
export const NEGOTIATION_ID_REGEX = /^NEG-[A-Za-z0-9_-]{6,64}$/;
export const NEGOTIATION_QUOTE_ID_REGEX = /^NQ-[A-Za-z0-9_-]{6,64}$/;
export const NEGOTIATION_RECORDING_ID_REGEX = /^NRC-[A-Za-z0-9_-]{6,64}$/;

export const NEGOTIATION_STATUSES = ['draft', 'open', 'paused', 'signoff', 'archived'] as const;
export type NegotiationStatus = (typeof NEGOTIATION_STATUSES)[number];

export const NEGOTIATION_STATUS_LABELS: Readonly<Record<NegotiationStatus, string>> = {
  draft: '草稿',
  open: '进行中',
  paused: '已暂停',
  signoff: '会签中',
  archived: '已归档',
};

export const NEGOTIATION_STATUS_TONES: Readonly<Record<NegotiationStatus, string>> = {
  draft: 'info',
  open: 'ok',
  paused: 'warn',
  signoff: 'warn',
  archived: 'muted',
};

export const ROUND_STATUSES = ['open', 'closed'] as const;
export type RoundStatus = (typeof ROUND_STATUSES)[number];

export const QUOTE_STATUSES = ['submitted', 'returned'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_STATUS_LABELS: Readonly<Record<QuoteStatus, string>> = {
  submitted: '已提交',
  returned: '已退回',
};

export const LOG_VISIBILITIES = ['public', 'internal'] as const;
export type LogVisibility = (typeof LOG_VISIBILITIES)[number];

export const LOG_ACTIONS = [
  'create',
  'round_open',
  'round_close',
  'pause',
  'resume',
  'end',
  'archive',
  'register',
  'admit',
  'mute',
  'quote_submit',
  'quote_return',
  'signoff',
  'recording_start',
  'recording_stop',
] as const;
export type LogAction = (typeof LOG_ACTIONS)[number];

export const SIGN_OFF_DECISIONS = ['agree', 'reject', 'abstain'] as const;
export type SignOffDecision = (typeof SIGN_OFF_DECISIONS)[number];

export const SIGN_OFF_DECISION_LABELS: Readonly<Record<SignOffDecision, string>> = {
  agree: '同意',
  reject: '不同意',
  abstain: '弃权',
};

export const PARTICIPANT_ROLES = ['host', 'member', 'supplier'] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export const PARTICIPANT_STATUSES = ['checked_in', 'waiting', 'admitted', 'removed', 'left'] as const;
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number];

export const PARTICIPANT_STATUS_LABELS: Readonly<Record<ParticipantStatus, string>> = {
  checked_in: '已签到',
  waiting: '待准入',
  admitted: '已准入',
  removed: '已移除',
  left: '已离开',
};

export const RECORDING_STATUSES = ['pending', 'active', 'stopped', 'failed'] as const;
export type RecordingStatus = (typeof RECORDING_STATUSES)[number];

export const RECORDING_STATUS_LABELS: Readonly<Record<RecordingStatus, string>> = {
  pending: '启动中',
  active: '录制中',
  stopped: '已停止',
  failed: '失败',
};

/** 领域命令名（幂等键命名空间 negotiations.<command>；审计/outbox 同事务）。 */
export const NEGOTIATION_COMMANDS = {
  CREATE: 'negotiations.create',
  UPDATE: 'negotiations.update',
  REGISTER: 'negotiations.register',
  ADMIT: 'negotiations.admit',
  MUTE: 'negotiations.mute',
  OPEN_ROUND: 'negotiations.open-round',
  CLOSE_ROUND: 'negotiations.close-round',
  PAUSE: 'negotiations.pause',
  RESUME: 'negotiations.resume',
  QUOTE_SUBMIT: 'negotiations.quote-submit',
  QUOTE_RETURN: 'negotiations.quote-return',
  SIGNOFF: 'negotiations.signoff',
  END: 'negotiations.end',
  ARCHIVE: 'negotiations.archive',
  RECORDING_START: 'negotiations.recording-start',
  RECORDING_STOP: 'negotiations.recording-stop',
} as const;
export type NegotiationCommandName = (typeof NEGOTIATION_COMMANDS)[keyof typeof NEGOTIATION_COMMANDS];

/** 主持控制动作清单（危险操作二次确认）。 */
export const HOST_CONTROL_ACTIONS = ['admit', 'mute', 'pause', 'resume', 'open-round', 'close-round', 'quote-return', 'end'] as const;

/** 审计动作名（audit_logs.action）。 */
export const NEGOTIATION_AUDIT_ACTIONS = {
  CREATE: 'negotiation.create',
  UPDATE: 'negotiation.update',
  REGISTER: 'negotiation.register',
  ADMIT: 'negotiation.admit',
  MUTE: 'negotiation.mute',
  OPEN_ROUND: 'negotiation.open_round',
  CLOSE_ROUND: 'negotiation.close_round',
  PAUSE: 'negotiation.pause',
  RESUME: 'negotiation.resume',
  QUOTE_SUBMIT: 'negotiation.quote_submit',
  QUOTE_RETURN: 'negotiation.quote_return',
  SIGNOFF: 'negotiation.signoff',
  END: 'negotiation.end',
  ARCHIVE: 'negotiation.archive',
  RECORDING_START: 'negotiation.recording_start',
  RECORDING_STOP: 'negotiation.recording_stop',
} as const;

/** 本模块 6 个权限点（迁移 0013 种子写入，与 rbac.ts 目录一致）。 */
export const NEGOTIATION_PERMISSION_KEYS: readonly KnownPermission[] = [
  PERMISSIONS.NEGOTIATION_READ,
  PERMISSIONS.NEGOTIATION_CREATE,
  PERMISSIONS.NEGOTIATION_QUOTE,
  PERMISSIONS.NEGOTIATION_HOST,
  PERMISSIONS.NEGOTIATION_SIGNOFF,
  PERMISSIONS.NEGOTIATION_ARCHIVE,
];

/** 供应商/成员可在详情页看到的公开日志动作（internal 日志仅主持/内部角色可见）。 */
export const PUBLIC_LOG_ACTIONS: readonly LogAction[] = [
  'create',
  'round_open',
  'round_close',
  'pause',
  'resume',
  'end',
  'archive',
  'register',
  'admit',
  'quote_submit',
  'quote_return',
  'signoff',
  'recording_start',
  'recording_stop',
];

export const NEGOTIATION_PAGE_SIZE = 20;
export const MAX_TITLE_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 5000;
export const MAX_NOTE_LENGTH = 500;
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_AMOUNT = 999999999999.99;
