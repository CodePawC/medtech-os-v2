/**
 * attachments 视图模型（纯函数，无 SQL）：API 视图、文案与时间格式化（Asia/Shanghai 固定 +08:00）。
 * 模板只展示预计算值（蓝图 §3.6）。
 */
import {
  ATTACHMENT_MIME_LABELS,
  ATTACHMENT_OWNER_TYPE_LABELS,
  ATTACHMENT_STATUS_LABELS,
  type AttachmentOwnerType,
  type AttachmentStatus,
} from './constants.js';
import type { AttachmentRow } from './repository.js';
import type { AttachmentView } from './schema.js';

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

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ownerTypeLabel(ownerType: string): string {
  return (ATTACHMENT_OWNER_TYPE_LABELS as Record<string, string>)[ownerType] ?? ownerType;
}

export function contentTypeLabel(contentType: string): string {
  return ATTACHMENT_MIME_LABELS[contentType] ?? contentType;
}

export function statusLabel(status: string): string {
  return (ATTACHMENT_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function toAttachmentView(r: AttachmentRow): AttachmentView {
  const sizeBytes = Number(r.size_bytes);
  return {
    id: r.id,
    ownerType: r.owner_type,
    ownerTypeLabel: ownerTypeLabel(r.owner_type),
    ownerId: r.owner_id,
    filename: r.filename,
    contentType: r.content_type,
    contentTypeLabel: contentTypeLabel(r.content_type),
    sizeBytes,
    sizeLabel: formatBytes(sizeBytes),
    sha256: r.sha256,
    uploadedBy: r.uploaded_by,
    uploadedByName: r.uploaded_by_name ?? r.uploaded_by,
    status: r.status,
    statusLabel: statusLabel(r.status),
    version: r.version,
    downloadUrl: r.status === 'active' ? `/api/v2/attachments/${r.id}/download` : null,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export type { AttachmentOwnerType, AttachmentStatus };
