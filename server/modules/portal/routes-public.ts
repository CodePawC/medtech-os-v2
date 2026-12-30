/**
 * portal 公开门户只读 API（PUBLIC_PERMISSION，匿名可读；只返回已发布内容/公告与启用联系渠道；无个人隐私字段；无写路由）。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PUBLIC_PERMISSION } from '../../shared/rbac.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  announcementIdParamSchema,
  contactListResponseSchema,
  emptyQuerySchema,
  errorResponses,
  publicAnnouncementListResponseSchema,
  publicAnnouncementResponseSchema,
  publicAnnouncementsQuerySchema,
  publicContentListResponseSchema,
  publicContentResponseSchema,
  publicContentsQuerySchema,
  publicContentSlugParamSchema,
} from './schema.js';
import type { PortalService } from './service.js';

export interface PortalPublicRouteDeps {
  readonly portalService: PortalService;
}

const TAGS = ['public-portal'];
const EMPTY_QUERY = emptyQuerySchema;

export async function registerPortalPublicRoutes(app: AppServer, deps: PortalPublicRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.portalService;

  typed.get(
    `${API_PREFIX}/public/contents`,
    {
      config: { permission: PUBLIC_PERMISSION },
      schema: {
        tags: TAGS,
        summary: '公开门户内容列表（已发布；按 section 筛选：hospital_intro/equipment_intro/service_guide）',
        querystring: publicContentsQuerySchema,
        response: { 200: publicContentListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const items = await svc.publicContents(req.query.section);
      return ok({ items });
    },
  );

  typed.get(
    `${API_PREFIX}/public/contents/:slug`,
    {
      config: { permission: PUBLIC_PERMISSION },
      schema: {
        tags: TAGS,
        summary: '公开门户内容详情（按 slug；仅已发布）',
        params: publicContentSlugParamSchema,
        querystring: EMPTY_QUERY,
        response: { 200: publicContentResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.publicContentBySlug(req.params.slug);
      return ok({ item });
    },
  );

  typed.get(
    `${API_PREFIX}/public/announcements`,
    {
      config: { permission: PUBLIC_PERMISSION },
      schema: {
        tags: TAGS,
        summary: '公开门户公告列表（仅 public 受众、已发布且在有效窗口内；支持搜索/分类/置顶筛选 + 分页）',
        querystring: publicAnnouncementsQuerySchema,
        response: { 200: publicAnnouncementListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.publicAnnouncements({
        q: q.q,
        category: q.category,
        pinnedOnly: q.pinned === 'true',
        limit: q.pageSize,
        offset: (q.page - 1) * q.pageSize,
      });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/public/announcements/:id`,
    {
      config: { permission: PUBLIC_PERMISSION },
      schema: {
        tags: TAGS,
        summary: '公开门户公告详情（仅 public 受众、已发布且在有效窗口内）',
        params: announcementIdParamSchema,
        querystring: EMPTY_QUERY,
        response: { 200: publicAnnouncementResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.publicAnnouncement(req.params.id);
      return ok({ item });
    },
  );

  typed.get(
    `${API_PREFIX}/public/contacts`,
    {
      config: { permission: PUBLIC_PERMISSION },
      schema: {
        tags: TAGS,
        summary: '公开门户联系渠道（启用中的服务窗口；仅公开办公信息，无个人隐私）',
        querystring: EMPTY_QUERY,
        response: { 200: contactListResponseSchema, ...errorResponses },
      },
    },
    async () => {
      const items = await svc.publicContacts();
      return ok({ items });
    },
  );
}
