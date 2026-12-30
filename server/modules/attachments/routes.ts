/**
 * attachments 模块 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - POST   /api/v2/attachments                上传附件（multipart/form-data 直传，或 application/json 预签名上传申请）
 * - GET    /api/v2/attachments/:id            附件元数据（按权限与归属校验；软删后 404）
 * - GET    /api/v2/attachments/:id/download   附件下载（默认流式 attachment + nosniff；?redirect=true 返回 302 预签名 URL）
 * - DELETE /api/v2/attachments/:id            软删附件（仅上传者或 admin；审计/outbox 同事务）
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX, HTTP_STATUS } from '../../config/constants.js';
import { formatContentDisposition } from '../../shared/attachment-validation.js';
import {
  attachmentIdParamSchema,
  attachmentResponseSchema,
  attachmentUploadResponseSchema,
  downloadQuerySchema,
  downloadStreamResponseSchema,
  emptyQuerySchema,
  errorResponses,
  presignBodySchema,
} from './schema.js';
import { parseMultipartUpload } from './multipart.js';
import type { AttachmentsService, RequestCtx } from './service.js';

export interface AttachmentsRouteDeps {
  readonly attachmentsService: AttachmentsService;
}

function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['attachments'];

export async function registerAttachmentsRoutes(app: AppServer, deps: AttachmentsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.attachmentsService;

  typed.post(
    `${API_PREFIX}/attachments`,
    {
      config: { permission: PERMISSIONS.ATTACHMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '上传附件（multipart 直传或 JSON 预签名申请；MIME 白名单/10MB 上限/文件名净化；存储未配置 503 STORAGE_UNAVAILABLE）',
        querystring: EMPTY_QUERY.querystring,
        response: { 200: attachmentUploadResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const principal = requirePrincipal(req);
      if (req.isMultipart()) {
        const upload = await parseMultipartUpload(req);
        const out = await svc.upload(principal, upload, reqMeta(req));
        reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
        return ok({ item: out.item });
      }
      const parsed = presignBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '请求参数校验失败', { issues: parsed.error.issues });
      }
      const out = await svc.presignUpload(principal, parsed.data, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item, upload: out.upload });
    },
  );

  typed.get(
    `${API_PREFIX}/attachments/:id`,
    {
      config: { permission: PERMISSIONS.ATTACHMENT_READ },
      schema: {
        tags: TAGS,
        summary: '附件元数据（按权限与归属校验；软删后 404 ATTACHMENT_NOT_FOUND）',
        params: attachmentIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: attachmentResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.get(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.get(
    `${API_PREFIX}/attachments/:id/download`,
    {
      config: { permission: PERMISSIONS.ATTACHMENT_READ },
      schema: {
        tags: TAGS,
        summary: '附件下载（默认流式 attachment + nosniff；?redirect=true 返回 302 预签名 URL；存储未配置 503 STORAGE_UNAVAILABLE）',
        params: attachmentIdParamSchema,
        querystring: downloadQuerySchema,
        response: { 200: downloadStreamResponseSchema, 302: z.string(), ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.download(requirePrincipal(req), req.params.id, { redirect: req.query.redirect === 'true' });
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
      if (out.kind === 'redirect') {
        reply.header('Location', out.url);
        return reply.status(HTTP_STATUS.movedTemporarily).send('');
      }
      reply.header('Content-Type', out.contentType);
      reply.header('Content-Length', String(out.contentLength));
      reply.header('Content-Disposition', formatContentDisposition(out.filename));
      return reply.send(out.body as never);
    },
  );

  typed.delete(
    `${API_PREFIX}/attachments/:id`,
    {
      config: { permission: PERMISSIONS.ATTACHMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '删除附件（软删 status=deleted；仅上传者或 admin；写操作走命令处理器 + 幂等 + 审计/outbox 同事务）',
        params: attachmentIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: attachmentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.remove(requirePrincipal(req), req.params.id, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
