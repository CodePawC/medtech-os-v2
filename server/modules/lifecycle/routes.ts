/**
 * lifecycle 模块 HTTP API 路由入口（/api/v2/lifecycle/*，薄入口：校验 → service → 统一响应包）：
 * 维保 plans/records → routes-maint.ts；强检/计量 → routes-med.ts；报废 → routes-scrap.ts；
 * 借用调配 → routes-loans.ts；备件库存 → routes-parts.ts。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { API_PREFIX } from '../../config/constants.js';
import { errorResponses, listMovementsQuerySchema, movementListResponseSchema } from './schema.js';
import type { LifecycleService } from './service.js';
import { EMPTY_QUERY, LIFECYCLE_TAGS, reqMeta } from './route-kit.js';
import { registerLifecycleMaintRoutes } from './routes-maint.js';
import { registerLifecycleMedRoutes } from './routes-med.js';
import { registerLifecycleScrapRoutes } from './routes-scrap.js';
import { registerLifecycleLoanRoutes } from './routes-loans.js';
import { registerLifecyclePartRoutes } from './routes-parts.js';

export interface LifecycleRouteDeps {
  readonly lifecycleService: LifecycleService;
}

export { EMPTY_QUERY, LIFECYCLE_TAGS, reqMeta };

export async function registerLifecycleRoutes(app: AppServer, deps: LifecycleRouteDeps): Promise<void> {
  const svc = deps.lifecycleService;
  await registerLifecycleMaintRoutes(app, svc);
  await registerLifecycleMedRoutes(app, svc);
  await registerLifecycleScrapRoutes(app, svc);
  await registerLifecycleLoanRoutes(app, svc);
  await registerLifecyclePartRoutes(app, svc);

  // 全局备件流水（跨备件，按时间倒序分页）
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(
    `${API_PREFIX}/lifecycle/spare-parts-movements`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: LIFECYCLE_TAGS,
        summary: '全部备件出入库流水（按时间倒序，服务端分页）',
        querystring: listMovementsQuerySchema,
        response: { 200: movementListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listMovements(undefined, q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );
}
