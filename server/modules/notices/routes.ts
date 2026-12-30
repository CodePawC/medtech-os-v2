/**
 * notices 模块 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - GET  /api/v2/notices                    列表（q / category / level / status / readState / pinned + 分页；含当前用户已读标记）
 * - GET  /api/v2/notices/unread-count       当前用户未读数（已发布、未过期、未读）
 * - GET  /api/v2/notices/:id                公告详情（含发布人显示名与当前用户已读状态）
 * - POST /api/v2/notices                    新建公告草稿（version=1；同事务审计/outbox）
 * - PUT  /api/v2/notices/:id                编辑公告（expectedVersion 乐观锁；已归档 422 只读）
 * - POST /api/v2/notices/:id/publish        发布公告（仅 draft → published；expectedVersion）
 * - POST /api/v2/notices/:id/archive        归档公告（仅 published → archived；expectedVersion）
 * - POST /api/v2/notices/:id/read           标记已读（幂等：重复已读不改写 read_at；首次已读写审计/outbox）
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  archiveNoticeBodySchema,
  createNoticeBodySchema,
  emptyQuerySchema,
  errorResponses,
  listNoticesQuerySchema,
  noticeIdParamSchema,
  noticeListResponseSchema,
  noticeResponseSchema,
  publishNoticeBodySchema,
  unreadCountResponseSchema,
  updateNoticeBodySchema,
} from './schema.js';
import type { NoticesService, RequestCtx } from './service.js';

export interface NoticesRouteDeps {
  readonly noticesService: NoticesService;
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
const TAGS = ['notices'];

export async function registerNoticesRoutes(app: AppServer, deps: NoticesRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.noticesService;

  typed.get(
    `${API_PREFIX}/notices`,
    {
      config: { permission: PERMISSIONS.NOTICE_READ },
      schema: {
        tags: TAGS,
        summary: '公告列表（q 搜索 + 分类/级别/状态/已读/置顶筛选 + 服务端分页）',
        querystring: listNoticesQuerySchema,
        response: { 200: noticeListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.list(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/notices/unread-count`,
    {
      config: { permission: PERMISSIONS.NOTICE_READ },
      schema: {
        tags: TAGS,
        summary: '当前用户未读公告数（已发布、未过期、未读）',
        querystring: EMPTY_QUERY.querystring,
        response: { 200: unreadCountResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const unreadCount = await svc.unreadCount(requirePrincipal(req));
      return ok({ unreadCount });
    },
  );

  typed.get(
    `${API_PREFIX}/notices/:id`,
    {
      config: { permission: PERMISSIONS.NOTICE_READ },
      schema: {
        tags: TAGS,
        summary: '公告详情（含发布人显示名与当前用户已读状态）',
        params: noticeIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: noticeResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.get(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${API_PREFIX}/notices`,
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建公告草稿（version=1；同事务审计/outbox）',
        body: createNoticeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: noticeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.create(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/notices/:id`,
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑公告（expectedVersion 乐观锁；已归档 422 只读）',
        params: noticeIdParamSchema,
        body: updateNoticeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: noticeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.update(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/notices/:id/publish`,
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: {
        tags: TAGS,
        summary: '发布公告（仅草稿可发布；expectedVersion 乐观锁；同事务审计/outbox）',
        params: noticeIdParamSchema,
        body: publishNoticeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: noticeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.publish(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/notices/:id/archive`,
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: {
        tags: TAGS,
        summary: '归档公告（仅已发布可归档；expectedVersion 乐观锁；同事务审计/outbox）',
        params: noticeIdParamSchema,
        body: archiveNoticeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: noticeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.archive(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/notices/:id/read`,
    {
      config: { permission: PERMISSIONS.NOTICE_READ },
      schema: {
        tags: TAGS,
        summary: '标记公告已读（幂等：重复已读不改写 read_at；首次已读写审计/outbox）',
        params: noticeIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: noticeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.markRead(requirePrincipal(req), req.params.id, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
