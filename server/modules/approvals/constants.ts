/** approvals 模块共享常量（避免循环依赖；错误码登记在 shared/errors.ts）。 */
import { ERROR_CODES } from '../../shared/errors.js';

export const APPROVAL_TYPE = 'procurement_increase' as const;

export const APPROVAL_ERROR_CODES = {
  APPROVAL_NOT_FOUND: ERROR_CODES.APPROVAL_NOT_FOUND,
} as const;

export const LIST_TABS = ['pending_me', 'my_submitted', 'in_progress', 'approved', 'rejected', 'all'] as const;
export type ListTab = (typeof LIST_TABS)[number];

export const LIST_TAB_LABELS: Record<ListTab, string> = {
  pending_me: '我的待办',
  my_submitted: '我发起的',
  in_progress: '流转中',
  approved: '已通过',
  rejected: '已驳回',
  all: '全部',
};

/** 审批命令名（参与幂等指纹 key 哈希前缀）。 */
export const APPROVAL_COMMANDS = {
  CREATE: 'approvals.create',
  UPDATE: 'approvals.update_draft',
  SUBMIT: 'approvals.submit',
  DECIDE: 'approvals.decide',
  ARCHIVE: 'approvals.archive',
  ATTACH: 'approvals.add_attachment',
} as const;

export const APPROVAL_ENTITY = 'approval_application';
export const APPROVAL_ATTACHMENT_ENTITY = 'approval_attachment';

/** 脱敏所需权限：具备 approval:decide（admin/engineer）可见明文金额/手机号；仅 approval:read 时脱敏。 */
export const SENSITIVE_VIEW_PERMISSION = 'approval:decide';
