/**
 * workorders 模块共享常量：工单状态 / 优先级 / 状态机流转 / 命令名 / 中文文案；
 * 错误码登记在 shared/errors.ts（WORKORDER_NOT_FOUND）。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const WORKORDER_ERROR_CODES = {
  WORKORDER_NOT_FOUND: ERROR_CODES.WORKORDER_NOT_FOUND,
} as const;

export const WORKORDER_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type WorkorderPriority = (typeof WORKORDER_PRIORITIES)[number];

export const WORKORDER_PRIORITY_LABELS: Record<WorkorderPriority, string> = {
  low: '低',
  normal: '普通',
  high: '高',
  urgent: '紧急',
};

export const WORKORDER_STATUSES = [
  'pending_dispatch',
  'dispatched',
  'accepted',
  'arrived',
  'completed',
  'clinically_accepted',
  'closed',
  'cancelled',
] as const;
export type WorkorderStatus = (typeof WORKORDER_STATUSES)[number];

export const WORKORDER_STATUS_LABELS: Record<WorkorderStatus, string> = {
  pending_dispatch: '待派工',
  dispatched: '已派工',
  accepted: '已接单',
  arrived: '已到场',
  completed: '已完工',
  clinically_accepted: '临床已验收',
  closed: '已关闭',
  cancelled: '已取消',
};

/** 状态机合法流转（驳回/取消：待派工/已派工/已接单/已到场可取消）。 */
export const WORKORDER_TRANSITIONS: Record<WorkorderStatus, readonly WorkorderStatus[]> = {
  pending_dispatch: ['dispatched', 'cancelled'],
  dispatched: ['accepted', 'cancelled'],
  accepted: ['arrived', 'cancelled'],
  arrived: ['completed', 'cancelled'],
  completed: ['clinically_accepted'],
  clinically_accepted: ['closed'],
  closed: [],
  cancelled: [],
};

export const WORKORDER_HISTORY_ACTIONS = [
  'create',
  'update',
  'dispatch',
  'accept',
  'arrive',
  'complete',
  'clinical_accept',
  'close',
  'cancel',
] as const;
export type WorkorderHistoryAction = (typeof WORKORDER_HISTORY_ACTIONS)[number];

export const WORKORDER_ACTION_LABELS: Record<WorkorderHistoryAction, string> = {
  create: '报修',
  update: '编辑',
  dispatch: '派工',
  accept: '接单',
  arrive: '到场',
  complete: '完工',
  clinical_accept: '临床验收',
  close: '关闭',
  cancel: '取消',
};

/** 工单命令名（参与幂等指纹 key 哈希前缀）。 */
export const WORKORDER_COMMANDS = {
  CREATE: 'workorders.create',
  UPDATE: 'workorders.update',
  DISPATCH: 'workorders.dispatch',
  ACCEPT: 'workorders.accept',
  ARRIVE: 'workorders.arrive',
  COMPLETE: 'workorders.complete',
  CLINICAL_ACCEPT: 'workorders.clinical_accept',
  CLOSE: 'workorders.close',
  CANCEL: 'workorders.cancel',
} as const;

export const WORKORDER_ENTITY = 'workorder';
export const WORKORDER_ID_PREFIX = 'WO-';
