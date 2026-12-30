/**
 * 附件校验纯函数（S3-e）：MIME 白名单 / 大小上限 / 文件名净化 / 路径穿越防护 / owner 归属 / 存储键 / 下载响应头。
 * 无 DB、无 I/O，供 attachments 模块与单元测试复用。
 */
import { createHash } from 'node:crypto';
import { ERROR_CODES } from './errors.js';

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_FILENAME_MAX = 255;
export const ATTACHMENT_STORAGE_KEY_MAX = 512;
export const ATTACHMENT_OWNER_ID_MAX = 128;

export const ATTACHMENT_MIME_WHITELIST = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export type AttachmentMime = (typeof ATTACHMENT_MIME_WHITELIST)[number];

export const ATTACHMENT_OWNER_TYPES = ['general', 'approval', 'equipment', 'workorder', 'notice'] as const;
export type AttachmentOwnerType = (typeof ATTACHMENT_OWNER_TYPES)[number];

const OWNER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const CONTROL_CHARS_RE = new RegExp('[\\u0000-\\u001f\\u007f]', 'g'); // eslint-disable-line no-control-regex
const CONTROL_CHAR_TEST_RE = new RegExp('[\\u0000-\\u001f\\u007f]'); // eslint-disable-line no-control-regex

/** 归一化 Content-Type：去参数、小写、去空白。 */
export function normalizeContentType(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return (raw.split(';')[0] ?? '').trim().toLowerCase();
}

export function isAllowedContentType(raw: string | null | undefined): boolean {
  return (ATTACHMENT_MIME_WHITELIST as readonly string[]).includes(normalizeContentType(raw));
}

/**
 * 文件名净化（防路径穿越/响应头注入/超长）：
 * - NFKC 归一化，统一分隔符后仅取 basename（剥离 ../、..\\、绝对路径）；
 * - 去除控制字符，替换 <>:"|?* 为下划线，折叠连续点，去除首尾点/空白；
 * - 超长时保留扩展名截断到 255 字符；无效返回空串由调用方拒绝。
 */
export function sanitizeFilename(raw: string): string {
  if (typeof raw !== 'string') return '';
  const unified = raw.normalize('NFKC').replace(/\\/g, '/');
  const base = unified.slice(unified.lastIndexOf('/') + 1);
  let out = base
    .replace(CONTROL_CHARS_RE, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\.\.+/g, '.')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');
  if (out === '') return '';
  if (out.length > ATTACHMENT_FILENAME_MAX) {
    const dot = out.lastIndexOf('.');
    const ext = dot > 0 && out.length - dot <= 16 ? out.slice(dot) : '';
    const stem = ext ? out.slice(0, dot) : out;
    out = `${stem.slice(0, ATTACHMENT_FILENAME_MAX - ext.length)}${ext}`;
  }
  return out;
}

export function isValidOwnerId(raw: string): boolean {
  const v = raw.trim();
  return v.length > 0 && v.length <= ATTACHMENT_OWNER_ID_MAX && OWNER_ID_RE.test(v);
}

/** 存储键安全检查：禁止路径穿越片段、反斜杠、控制字符、前后空白与超长。 */
export function isSafeStorageKey(key: string): boolean {
  if (typeof key !== 'string') return false;
  const v = key.trim();
  if (v !== key || v.length === 0 || v.length > ATTACHMENT_STORAGE_KEY_MAX) return false;
  if (v.startsWith('/') || v.includes('\\') || CONTROL_CHAR_TEST_RE.test(v)) return false;
  if (v.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return false;
  return true;
}

/** 服务端生成对象键：attachments/<ATT-id>/<payloadHash16>-<净化文件名>（不含用户可控目录）。 */
export function buildStorageKey(attachmentId: string, payloadHash: string, filename: string): string {
  const safeName = sanitizeFilename(filename);
  return `attachments/${attachmentId}/${payloadHash.slice(0, 16)}-${safeName}`;
}

export function sha256OfBuffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export interface AttachmentInput {
  readonly filename: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly ownerType?: string | null;
  readonly ownerId?: string | null;
  readonly sha256?: string | null;
}

export interface NormalizedAttachmentInput {
  readonly filename: string;
  readonly contentType: AttachmentMime;
  readonly sizeBytes: number;
  readonly ownerType: AttachmentOwnerType;
  readonly ownerId: string;
  readonly sha256: string | null;
}

export type AttachmentValidationFailure = {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly field?: string;
};

export type AttachmentValidationResult =
  | { readonly ok: true; readonly value: NormalizedAttachmentInput }
  | AttachmentValidationFailure;

/** 统一校验并归一化附件元数据；失败返回稳定错误码与字段（由 service 转 AppError）。 */
export function validateAttachmentInput(input: AttachmentInput): AttachmentValidationResult {
  const filename = sanitizeFilename(input.filename);
  if (filename === '') {
    return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, message: '文件名无效', field: 'filename' };
  }
  const contentType = normalizeContentType(input.contentType);
  if (!isAllowedContentType(contentType)) {
    return {
      ok: false,
      code: ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED,
      message: '不支持的附件类型（仅支持 JPEG/PNG/WebP/PDF）',
      field: 'contentType',
    };
  }
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 0) {
    return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, message: '附件大小无效', field: 'sizeBytes' };
  }
  if (input.sizeBytes > ATTACHMENT_MAX_BYTES) {
    return {
      ok: false,
      code: ERROR_CODES.ATTACHMENT_TOO_LARGE,
      message: '附件大小超过上限（10MB）',
      field: 'sizeBytes',
    };
  }
  const ownerTypeRaw = input.ownerType === undefined || input.ownerType === null || input.ownerType === '' ? 'general' : input.ownerType;
  if (!(ATTACHMENT_OWNER_TYPES as readonly string[]).includes(ownerTypeRaw)) {
    return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, message: '附件归属类型无效', field: 'ownerType' };
  }
  const ownerType = ownerTypeRaw as AttachmentOwnerType;
  const ownerIdRaw = input.ownerId === undefined || input.ownerId === null || input.ownerId === '' ? 'general' : input.ownerId;
  if (ownerType === 'general' && (input.ownerId === undefined || input.ownerId === null || input.ownerId === '')) {
    // general 归属默认 ownerId=general
  } else if (!isValidOwnerId(ownerIdRaw)) {
    return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, message: '附件归属编号无效', field: 'ownerId' };
  }
  if (ownerType !== 'general' && (input.ownerId === undefined || input.ownerId === null || input.ownerId === '')) {
    return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, message: '缺少附件归属编号', field: 'ownerId' };
  }
  const sha256 = input.sha256 === undefined || input.sha256 === null || input.sha256 === '' ? null : input.sha256;
  if (sha256 !== null && !SHA256_RE.test(sha256)) {
    return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, message: 'sha256 格式不正确', field: 'sha256' };
  }
  return {
    ok: true,
    value: { filename, contentType: contentType as AttachmentMime, sizeBytes: input.sizeBytes, ownerType, ownerId: ownerIdRaw.trim(), sha256 },
  };
}

function asciiFallbackFilename(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_').trim();
  return ascii === '' ? 'file' : ascii;
}

/** 下载响应头：attachment + ASCII 回退 + RFC 5987 UTF-8 文件名。 */
export function formatContentDisposition(filename: string): string {
  const safe = sanitizeFilename(filename) || 'file';
  return `attachment; filename="${asciiFallbackFilename(safe)}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}
