/**
 * fixed-assets 导入批次 API 路由（薄入口）：列表 / 新建（JSON rows）/ 详情（含行）/ 处理 / 取消。
 * 不新增 multipart/CSV 依赖；SSR 页面提供 CSV 粘贴文本解析为 rows（见 schema-forms.ts parseImportCsv）。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createImportBatchBodySchema,
  emptyQuerySchema,
  importActionBodySchema,
  importBatchDetailResponseSchema,
  importBatchIdParamSchema,
  importBatchListResponseSchema,
  importBatchResponseSchema,
  listImportBatchesQuerySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FixedAssetsRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['fixed-assets'];

export async function registerImportRoutes(app: AppServer, deps: FixedAssetsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.fixedAssetsService;

  typed.get(
    `${API_PREFIX}/fixed-assets/import-batches`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产导入批次列表（q 搜索 + 状态筛选 + 分页；含行数/匹配/新建/错误计数）',
        querystring: listImportBatchesQuerySchema,
        response: { 200: importBatchListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listImportBatches(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/import-batches`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建导入批次（JSON rows 数组 1–500 行；importMode 仅支持 merge_by_card_no，缺省即该值，replace_all 等 400；row_no 从 1 起；draft；同事务写批次+行+审计/outbox）',
        body: createImportBatchBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: importBatchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createImportBatch(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/import-batches/:id`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产导入批次详情（含导入行列表）',
        params: importBatchIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: importBatchDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const detail = await svc.getImportBatchDetail(requirePrincipal(req), req.params.id);
      return ok(detail);
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/import-batches/:id/process`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '执行导入批次匹配处理（draft/processing→completed；仅 merge_by_card_no：按卡片号精确匹配，单行一对一 / 同卡多行多对一，未命中行落 error 不新建卡片，created_count 恒为 0；同事务）',
        params: importBatchIdParamSchema,
        body: importActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: importBatchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.processImportBatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/import-batches/:id/cancel`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '取消导入批次（draft/processing→cancelled）',
        params: importBatchIdParamSchema,
        body: importActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: importBatchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelImportBatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
