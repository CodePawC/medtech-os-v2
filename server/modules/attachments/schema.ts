/**
 * attachments 模块 HTTP API 契约（zod .strict()）与响应包工厂（OpenAPI 契约用）。
 * - POST /api/v2/attachments：multipart/form-data（file + ownerType/ownerId）直传，或 application/json 申请预签名上传；
 * - GET  /api/v2/attachments/:id：元数据（按权限与归属校验）；
 * - GET  /api/v2/attachments/:id/download：流式下载（默认）或 ?redirect=true 返回 302 预签名 URL；
 * - DELETE /api/v2/attachments/:id：软删（status=deleted；仅上传者或 admin）。
 */
import { z } from 'zod';
import { ATTACHMENT_MIME_WHITELIST, ATTACHMENT_OWNER_TYPES } from '../../shared/attachment-validation.js';

export const emptyQuerySchema = z.object({}).strict();

export function okEnvelope<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data });
}

export const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

/** 标准错误响应（含 413 大小超限与 503 存储不可用）。 */
export const errorResponses = {
  400: errorEnvelopeSchema,
  401: errorEnvelopeSchema,
  403: errorEnvelopeSchema,
  404: errorEnvelopeSchema,
  409: errorEnvelopeSchema,
  413: errorEnvelopeSchema,
  415: errorEnvelopeSchema,
  422: errorEnvelopeSchema,
  429: errorEnvelopeSchema,
  503: errorEnvelopeSchema,
} as const;

export function itemEnvelope<T extends z.ZodType>(item: T) {
  return okEnvelope(z.object({ item }));
}

export const attachmentIdParamSchema = z
  .object({ id: z.string().trim().regex(/^ATT-[A-Za-z0-9_-]{6,64}$/, '附件编号格式不正确') })
  .strict();

const ownerTypeSchema = z.enum(ATTACHMENT_OWNER_TYPES);
const contentTypeSchema = z.enum(ATTACHMENT_MIME_WHITELIST);
const ownerIdSchema = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/, '附件归属编号格式不正确');

/** 预签名上传申请（JSON）：元数据先登记（sha256 可空），文件由客户端 PUT 直传预签名 URL。 */
export const presignBodySchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    contentType: contentTypeSchema,
    sizeBytes: z.number().int().min(0).max(10485760),
    ownerType: ownerTypeSchema.default('general'),
    ownerId: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.ownerType !== 'general' && (v.ownerId === undefined || v.ownerId === '')) {
      ctx.addIssue({ code: 'custom', path: ['ownerId'], message: '缺少附件归属编号' });
      return;
    }
    if (v.ownerType === 'general' && v.ownerId !== undefined && v.ownerId !== '') {
      const ok = ownerIdSchema.safeParse(v.ownerId).success;
      if (!ok) ctx.addIssue({ code: 'custom', path: ['ownerId'], message: '附件归属编号格式不正确' });
    }
  });
export type PresignBody = z.infer<typeof presignBodySchema>;

/** multipart 表单字段（除 file 外的可选字段）。 */
export const multipartFieldsSchema = z
  .object({
    ownerType: ownerTypeSchema.optional(),
    ownerId: z.string().trim().max(128).optional(),
  })
  .strict();
export type MultipartFields = z.infer<typeof multipartFieldsSchema>;

export const downloadQuerySchema = z
  .object({ redirect: z.enum(['true', 'false']).optional() })
  .strict();
export type DownloadQuery = z.infer<typeof downloadQuerySchema>;

// ---- 视图（API 输出） ----
export const attachmentViewSchema = z.object({
  id: z.string(),
  ownerType: z.string(),
  ownerTypeLabel: z.string(),
  ownerId: z.string(),
  filename: z.string(),
  contentType: z.string(),
  contentTypeLabel: z.string(),
  sizeBytes: z.number(),
  sizeLabel: z.string(),
  sha256: z.string().nullable(),
  uploadedBy: z.string(),
  uploadedByName: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  version: z.number(),
  downloadUrl: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AttachmentView = z.infer<typeof attachmentViewSchema>;

export const attachmentResponseSchema = itemEnvelope(attachmentViewSchema);

export const presignUploadSchema = z.object({
  url: z.string(),
  method: z.literal('PUT'),
  expiresIn: z.number(),
});

export const attachmentUploadResponseSchema = okEnvelope(
  z.object({
    item: attachmentViewSchema,
    upload: presignUploadSchema.optional(),
  }),
);

/** 下载：200 为流（text/plain 占位 schema；实际响应由 reply.send(stream) 直出）；302 为预签名重定向。 */
export const downloadStreamResponseSchema = z.string();
