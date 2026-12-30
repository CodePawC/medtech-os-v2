/**
 * portal 院内管理 API（portal:read 读 / portal:write 写，portal:write 仅 admin）：
 * - 公开门户管理：内容页 / 公告 / 联系渠道 / 即将到期资质提醒；
 * - 供应商协同管理：档案列表/详情/新建、账号绑定、资质登记、订单/合同/发票、留言回复、反馈处理。
 * 路由只做校验 → service → 统一响应包；不写 SQL、不写业务规则；写请求幂等键来自 Idempotency-Key 头。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  announcementIdParamSchema,
  announcementListResponseSchema,
  announcementResponseSchema,
  contactListResponseSchema,
  emptyQuerySchema,
  errorResponses,
  publicContentListResponseSchema,
  publicContentResponseSchema,
} from './schema.js';
import {
  contentIdParamSchema,
  createAnnouncementBodySchema,
  createContactBodySchema,
  createContentBodySchema,
  listAnnouncementsQuerySchema,
  listContentsQuerySchema,
  updateAnnouncementBodySchema,
  updateContentBodySchema,
  versionBodySchema,
} from './schema-admin.js';

import type { PortalService, RequestCtx } from './service.js';

export interface PortalAdminRouteDeps {
  readonly portalService: PortalService;
}

function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

const TAGS = ['portal'];
const EMPTY_QUERY = emptyQuerySchema;

export async function registerPortalAdminRoutes(app: AppServer, deps: PortalAdminRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.portalService;

  // ================= 公开门户管理：内容页 =================
  typed.get(
    `${API_PREFIX}/portal/contents`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '门户内容列表（portal:write 可见草稿；否则仅已发布；支持 section 筛选 + 分页）',
        querystring: listContentsQuerySchema,
        response: { 200: publicContentListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listContents(requirePrincipal(req), { section: q.section, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/contents`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建公开门户内容（草稿；slug 唯一；同事务审计/outbox）',
        body: createContentBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: publicContentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createContent(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/contents/:id`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '门户内容详情（草稿仅 portal:write 可见）',
        params: contentIdParamSchema,
        querystring: EMPTY_QUERY,
        response: { 200: publicContentResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getContent(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/portal/contents/:id`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑门户内容（expectedVersion 乐观锁）',
        params: contentIdParamSchema,
        body: updateContentBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: publicContentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateContent(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/contents/:id/publish`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '发布门户内容（草稿 → 已发布；expectedVersion 乐观锁）',
        params: contentIdParamSchema,
        body: versionBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: publicContentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.publishContent(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  // ================= 公开门户管理：公告 =================
  typed.get(
    `${API_PREFIX}/portal/announcements`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '门户公告列表（portal:write 可见草稿；支持 q/audience/category/status 筛选 + 分页）',
        querystring: listAnnouncementsQuerySchema,
        response: { 200: announcementListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listAnnouncements(requirePrincipal(req), {
        q: q.q,
        audience: q.audience,
        category: q.category,
        status: q.status,
        limit: q.pageSize,
        offset: (q.page - 1) * q.pageSize,
      });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/announcements`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建门户公告草稿（audience=public|supplier；同事务审计/outbox）',
        body: createAnnouncementBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: announcementResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createAnnouncement(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/announcements/:id`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '门户公告详情（草稿仅 portal:write 可见）',
        params: announcementIdParamSchema,
        querystring: EMPTY_QUERY,
        response: { 200: announcementResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getAnnouncement(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/portal/announcements/:id`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑门户公告（expectedVersion 乐观锁；已归档只读 422）',
        params: announcementIdParamSchema,
        body: updateAnnouncementBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: announcementResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateAnnouncement(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/announcements/:id/publish`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '发布门户公告（仅草稿；expectedVersion 乐观锁）',
        params: announcementIdParamSchema,
        body: versionBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: announcementResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.publishAnnouncement(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/announcements/:id/archive`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '归档门户公告（仅已发布；expectedVersion 乐观锁）',
        params: announcementIdParamSchema,
        body: versionBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: announcementResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.archiveAnnouncement(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  // ================= 公开门户管理：联系渠道 =================
  typed.get(
    `${API_PREFIX}/portal/contacts`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '公开联系渠道列表（含停用；公开门户 API 仅返回启用项）',
        querystring: EMPTY_QUERY,
        response: { 200: contactListResponseSchema, ...errorResponses },
      },
    },
    async () => {
      const items = await svc.listContactsAdmin();
      return ok({ items });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/contacts`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建公开联系渠道（仅公开办公信息，无个人隐私）',
        body: createContactBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: contactListResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createContact(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ items: [out.item] });
    },
  );
}
