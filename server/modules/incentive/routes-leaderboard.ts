/**
 * incentive 榜单 API 路由（薄入口）：个人榜/科室榜 × 月度/年度，服务端聚合 SQL + 分页。
 * 仅返回展示字段（姓名/科室/积分/笔数），不返回手机号/邮箱等敏感信息。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import { leaderboardQuerySchema, leaderboardResponseSchema } from './schema.js';
import { errorResponses } from './schema-common.js';
import type { IncentiveRouteDeps } from './routes-kit.js';

const TAGS = ['incentive'];

export async function registerLeaderboardRoutes(app: AppServer, deps: IncentiveRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.incentiveService;

  typed.get(
    `${API_PREFIX}/repair-incentive/leaderboard`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '积分榜单（scope=personal|department；period=month|year；periodKey=YYYY-MM|YYYY；服务端聚合分页）',
        querystring: leaderboardQuerySchema,
        response: { 200: leaderboardResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const data = await svc.leaderboard(requirePrincipal(req), q);
      return ok(
        {
          scope: data.scope,
          scopeLabel: data.scopeLabel,
          period: data.period,
          periodLabel: data.periodLabel,
          periodKey: data.periodKey,
          from: data.from,
          to: data.to,
          items: data.items,
        },
        { page: q.page, pageSize: q.pageSize, total: data.total },
      );
    },
  );
}
