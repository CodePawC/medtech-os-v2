/**
 * incentive 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 IncentiveService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）+ IncentivePageService，
 * 并注册 API 路由（rules/points/rewards/redemptions/leaderboard）与 SSR 页面（/incentive 及子页面）。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { IncentiveService } from './service.js';
import { IncentivePageService } from './page-service.js';
import { registerRuleRoutes } from './routes-rules.js';
import { registerPointRoutes } from './routes-points.js';
import { registerRewardRoutes } from './routes-rewards.js';
import { registerRedemptionRoutes } from './routes-redemptions.js';
import { registerLeaderboardRoutes } from './routes-leaderboard.js';
import { registerIncentiveCorePages } from './pages-core.js';
import { registerIncentivePointPages } from './pages-points.js';
import { registerIncentiveRewardPages } from './pages-rewards.js';

export interface IncentiveModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly incentiveService?: IncentiveService;
}

export async function registerIncentiveModule(app: AppInstance, deps: IncentiveModuleDeps): Promise<IncentiveService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const incentiveService =
    deps.incentiveService ??
    new IncentiveService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  const pagesService = new IncentivePageService(incentiveService, deps.pool as pg.Pool);
  const routeDeps = { incentiveService };
  const pageDeps = { pagesService };
  await registerRuleRoutes(app, routeDeps);
  await registerPointRoutes(app, routeDeps);
  await registerRewardRoutes(app, routeDeps);
  await registerRedemptionRoutes(app, routeDeps);
  await registerLeaderboardRoutes(app, routeDeps);
  await registerIncentiveCorePages(app, pageDeps);
  await registerIncentivePointPages(app, pageDeps);
  await registerIncentiveRewardPages(app, pageDeps);
  return incentiveService;
}

export type { IncentiveService };
