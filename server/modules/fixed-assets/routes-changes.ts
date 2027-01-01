/**
 * fixed-assets 变更申请 API 路由（薄入口）：列表 / 新建 / 详情 / 批准 / 驳回 / 撤销。
 * 注意：静态前缀 /changes 先于卡片 /:id 路由注册（见 index.ts）。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  changeDecisionBodySchema,
  changeIdParamSchema,
  changeListResponseSchema,
  changeResponseSchema,
  createChangeBodySchema,
  emptyQuerySchema,
  listChangesQuerySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FixedAssetsRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['fixed-assets'];

export async function registerChangeRoutes(app: AppServer, deps: FixedAssetsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.fixedAssetsService;

  typed.get(
    `${API_PREFIX}/fixed-assets/changes`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产变更申请列表（q 搜索 + 资产/类型/状态筛选 + 分页）',
        querystring: listChangesQuerySchema,
        response: { 200: changeListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listChanges(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/changes`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '发起固定资产变更申请（调拨/拆分/合并/追加/处置/重估/调整；pending；同事务写卡片履历 action=change）',
        body: createChangeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createChange(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/changes/:id`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产变更申请详情',
        params: changeIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getChange(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/changes/:id/approve`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '批准变更申请（pending→approved；同事务执行调拨/处置/重估/追加/调整/拆分/合并并写卡片履历）',
        params: changeIdParamSchema,
        body: changeDecisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.approveChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/changes/:id/reject`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '驳回变更申请（pending→rejected）',
        params: changeIdParamSchema,
        body: changeDecisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.rejectChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/changes/:id/cancel`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '撤销变更申请（pending→cancelled）',
        params: changeIdParamSchema,
        body: changeDecisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
