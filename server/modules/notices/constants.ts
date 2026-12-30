/**
 * notices 模块共享常量：公告分类 / 级别 / 状态 / 阅读状态 的枚举与中文文案；
 * 错误码登记在 shared/errors.ts（NOTICE_NOT_FOUND）。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const NOTICE_ERROR_CODES = {
  NOTICE_NOT_FOUND: ERROR_CODES.NOTICE_NOT_FOUND,
} as const;

export const NOTICE_CATEGORIES = ['announcement', 'policy', 'maintenance', 'safety', 'other'] as const;
export type NoticeCategory = (typeof NOTICE_CATEGORIES)[number];

export const NOTICE_CATEGORY_LABELS: Record<NoticeCategory, string> = {
  announcement: '通知',
  policy: '制度',
  maintenance: '维护',
  safety: '安全',
  other: '其他',
};

export const NOTICE_LEVELS = ['normal', 'important', 'urgent'] as const;
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];

export const NOTICE_LEVEL_LABELS: Record<NoticeLevel, string> = {
  normal: '普通',
  important: '重要',
  urgent: '紧急',
};

export const NOTICE_STATUSES = ['draft', 'published', 'archived'] as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[number];

export const NOTICE_STATUS_LABELS: Record<NoticeStatus, string> = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
};

export const NOTICE_READ_STATES = ['all', 'unread', 'read'] as const;
export type NoticeReadState = (typeof NOTICE_READ_STATES)[number];

export const NOTICE_READ_STATE_LABELS: Record<NoticeReadState, string> = {
  all: '全部',
  unread: '未读',
  read: '已读',
};

/** 公告命令名（参与幂等指纹 key 哈希前缀）。 */
export const NOTICE_COMMANDS = {
  CREATE: 'notices.create',
  UPDATE: 'notices.update',
  PUBLISH: 'notices.publish',
  ARCHIVE: 'notices.archive',
  READ: 'notices.read',
} as const;

export const NOTICE_ENTITY = 'notice';
export const NOTICE_ID_PREFIX = 'NT-';
