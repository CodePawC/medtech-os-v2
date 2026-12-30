/**
 * multipart 上传解析（@fastify/multipart）：单文件 + 可选 ownerType/ownerId 字段。
 * 大小上限/文件数/字段数/分片数显式限制；超限映射为 413 ATTACHMENT_TOO_LARGE（不泄露底层细节）。
 */
import type { FastifyRequest } from 'fastify';
import { AppError, ERROR_CODES, payloadTooLarge } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { ATTACHMENT_MAX_BYTES, normalizeContentType } from '../../shared/attachment-validation.js';

export interface MultipartUpload {
  readonly buffer: Buffer;
  readonly filename: string;
  readonly contentType: string;
  readonly ownerType?: string;
  readonly ownerId?: string;
}

function tooLarge(): AppError {
  return payloadTooLarge(ERROR_CODES.ATTACHMENT_TOO_LARGE, '附件大小超过上限（10MB）');
}

function mapMultipartError(err: unknown): unknown {
  if (err instanceof AppError) return err;
  const code = (err as { code?: string } | null)?.code ?? '';
  if (code === 'FST_REQ_FILE_TOO_LARGE') return tooLarge();
  if (code === 'FST_FILES_LIMIT' || code === 'FST_PARTS_LIMIT' || code === 'FST_FIELDS_LIMIT') {
    return payloadTooLarge(ERROR_CODES.ATTACHMENT_TOO_LARGE, '上传内容超出限制（仅允许单个文件）');
  }
  if (code === 'FST_PROTO_VIOLATION' || code === 'FST_INVALID_JSON_FIELD_ERROR' || code === 'FST_INVALID_MULTIPART_CONTENT_TYPE' || code === 'FST_PREMATURE_CLOSE') {
    return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '上传请求格式不正确');
  }
  return err;
}

export async function parseMultipartUpload(req: FastifyRequest): Promise<MultipartUpload> {
  let file: { buffer: Buffer; filename: string; contentType: string } | undefined;
  const fields: Record<string, string> = {};
  try {
    for await (const part of req.parts({
      limits: { fileSize: ATTACHMENT_MAX_BYTES, files: 1, fields: 8, parts: 10 },
    })) {
      if (part.type === 'file') {
        if (file) throw payloadTooLarge(ERROR_CODES.ATTACHMENT_TOO_LARGE, '仅允许上传单个文件');
        const buffer = await part.toBuffer();
        if (part.file.truncated) throw tooLarge();
        file = { buffer, filename: part.filename, contentType: normalizeContentType(part.mimetype) };
      } else if (typeof part.value === 'string') {
        fields[part.fieldname] = part.value;
      }
    }
  } catch (err) {
    throw mapMultipartError(err);
  }
  if (!file) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少上传文件（file 字段）', { field: 'file' });
  const upload: { buffer: Buffer; filename: string; contentType: string; ownerType?: string; ownerId?: string } = {
    buffer: file.buffer,
    filename: file.filename,
    contentType: file.contentType,
  };
  if (fields.ownerType !== undefined) upload.ownerType = fields.ownerType;
  if (fields.ownerId !== undefined) upload.ownerId = fields.ownerId;
  return upload;
}
