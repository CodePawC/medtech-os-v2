/**
 * incentive SSR 页面：积分账户（/incentive/points）与积分流水（/incentive/points/ledger 列表/详情）与积分榜单（/incentive/leaderboard）。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  emptyQuerySchema,
  leaderboardPageQuerySchema,
  ledgerListPageQuerySchema,
  pointListPageQuerySchema,
  type LeaderboardPageQuery,
  type LedgerListPageQuery,
  type PointListPageQuery,
} from './schema.js';
import { dropEmptyStrings } from './schema-common.js';
import {
  baseVm,
  makeIncentivePageKit,
  messageOf,
  statusOf,
  type FormRequest,
} from './pages-helpers.js';
import type { IncentivePagesDeps } from './pages-core.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_POINT_QUERY: PointListPageQuery = { page: 1, pageSize: 20 };
const DEFAULT_LEDGER_QUERY: LedgerListPageQuery = { page: 1, pageSize: 20 };
const DEFAULT_BOARD_QUERY: LeaderboardPageQuery = { scope: 'personal', period: 'month', page: 1, pageSize: 20 };

export async function registerIncentivePointPages(app: AppInstance, deps: IncentivePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView } = makeIncentivePageKit(env);

  // ---------- 积分账户 ----------

  app.get(
    '/incentive/points',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 积分账户汇总列表（搜索 + 科室筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = pointListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_POINT_QUERY;
      const vm = await svc.pointListPage(principal, query);
      return viewPage(reply, 'pages/incentive-points-list', { ...baseVm(env, '积分账户 · MEDTECH OS v2'), ...vm });
    },
  );

  // ---------- 积分流水 ----------

  app.get(
    '/incentive/points/ledger',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 积分流水列表（用户/类型/日期区间筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = ledgerListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_LEDGER_QUERY;
      const vm = await svc.ledgerListPage(principal, query);
      return viewPage(reply, 'pages/incentive-ledger-list', { ...baseVm(env, '积分流水 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/incentive/points/ledger/:id',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 积分流水详情（只追加记录）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.ledgerDetailPage(principal, id);
        return viewPage(reply, 'pages/incentive-ledger-detail', { ...baseVm(env, '积分流水详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '积分流水不存在 · MEDTECH OS v2', messageOf(err, '积分流水不存在'), '/incentive/points/ledger');
        throw err;
      }
    },
  );

  // ---------- 榜单 ----------

  app.get(
    '/incentive/leaderboard',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 积分榜单（个人/科室 × 月度/年度 + 周期筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = leaderboardPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_BOARD_QUERY;
      try {
        const vm = await svc.leaderboardPage(principal, query);
        return viewPage(reply, 'pages/incentive-leaderboard', { ...baseVm(env, '积分榜单 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 422) === 422) return notFoundView(reply, 422, '榜单查询失败 · MEDTECH OS v2', messageOf(err, '榜单周期格式不正确'), '/incentive/leaderboard');
        throw err;
      }
    },
  );
}

export type { FormRequest };
