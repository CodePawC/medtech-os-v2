/**
 * attachments 模块共享常量与错误码（S3-e）：归属类型 / 状态 / 命令名 / 实体名。
 * 全局错误码登记在 shared/errors.ts（ATTACHMENT_NOT_FOUND / ATTACHMENT_TOO_LARGE / ATTACHMENT_TYPE_NOT_ALLOWED / STORAGE_UNAVAILABLE）。
 */
import { ERROR_CODES } from '../../shared/errors.js';
import { ATTACHMENT_MIME_WHITELIST, ATTACHMENT_OWNER_TYPES, type AttachmentMime, type AttachmentOwnerType } from '../../shared/attachment-validation.js';

export const ATTACHMENT_ERROR_CODES = {
  ATTACHMENT_NOT_FOUND: ERROR_CODES.ATTACHMENT_NOT_FOUND,
  ATTACHMENT_TOO_LARGE: ERROR_CODES.ATTACHMENT_TOO_LARGE,
  ATTACHMENT_TYPE_NOT_ALLOWED: ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED,
  STORAGE_UNAVAILABLE: ERROR_CODES.STORAGE_UNAVAILABLE,
} as const;

export const ATTACHMENT_OWNER_TYPE_VALUES = ATTACHMENT_OWNER_TYPES;
export type { AttachmentOwnerType, AttachmentMime };

export const ATTACHMENT_OWNER_TYPE_LABELS: Record<AttachmentOwnerType, string> = {
  general: '通用',
  approval: '审批',
  equipment: '设备',
  workorder: '工单',
  notice: '公告',
};

export const ATTACHMENT_MIME_VALUES = ATTACHMENT_MIME_WHITELIST;
export type { AttachmentMime as AttachmentContentType };

export const ATTACHMENT_MIME_LABELS: Record<string, string> = {
  'image/jpeg': 'JPEG 图片',
  'image/png': 'PNG 图片',
  'image/webp': 'WebP 图片',
  'application/pdf': 'PDF 文档',
};

export const ATTACHMENT_STATUSES = ['active', 'deleted'] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];

export const ATTACHMENT_STATUS_LABELS: Record<AttachmentStatus, string> = {
  active: '有效',
  deleted: '已删除',
};

/** 附件命令名（参与幂等指纹 key 哈希前缀）。 */
export const ATTACHMENT_COMMANDS = {
  REGISTER: 'attachments.register',
  DELETE: 'attachments.delete',
} as const;

export const ATTACHMENT_ENTITY = 'attachment';
export const ATTACHMENT_ID_PREFIX = 'ATT-';
