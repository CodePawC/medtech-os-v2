/**
 * notices 视图模型（纯函数，无 SQL）：行 → API 视图、状态/分类/级别文案、时间格式化（Asia/Shanghai 固定 +08:00）。
 * 模板只展示预计算值（蓝图 §3.6）。
 */
import {
  NOTICE_CATEGORY_LABELS,
  NOTICE_LEVEL_LABELS,
  NOTICE_STATUS_LABELS,
  type NoticeCategory,
  type NoticeLevel,
  type NoticeStatus,
} from './constants.js';
import type { NoticeRow } from './repository.js';
import type { NoticeView } from './schema.js';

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

export function categoryLabel(category: string): string {
  return (NOTICE_CATEGORY_LABELS as Record<string, string>)[category] ?? category;
}

export function levelLabel(level: string): string {
  return (NOTICE_LEVEL_LABELS as Record<string, string>)[level] ?? level;
}

export function statusLabel(status: string): string {
  return (NOTICE_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

/** 级别 → 徽标色调（模板用 badge-<tone> 展示，不在模板中判断）。 */
export function levelTone(level: string): 'danger' | 'warn' | 'muted' {
  if (level === 'urgent') return 'danger';
  if (level === 'important') return 'warn';
  return 'muted';
}

export function statusTone(status: string): 'ok' | 'warn' | 'muted' {
  if (status === 'published') return 'ok';
  if (status === 'draft') return 'warn';
  return 'muted';
}

export function toNoticeView(r: NoticeRow): NoticeView {
  return {
    id: r.id,
    title: r.title,
    category: r.category,
    categoryLabel: categoryLabel(r.category),
    level: r.level,
    levelLabel: levelLabel(r.level),
    content: r.content,
    isPinned: r.is_pinned,
    status: r.status,
    statusLabel: statusLabel(r.status),
    publishAt: r.publish_at ? formatDateTime(r.publish_at) : null,
    expireAt: r.expire_at ? formatDateTime(r.expire_at) : null,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    isRead: Boolean(r.is_read),
    readAt: r.read_at ? formatDateTime(r.read_at) : null,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export type { NoticeCategory, NoticeLevel, NoticeStatus };
