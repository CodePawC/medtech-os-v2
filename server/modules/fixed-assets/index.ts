/**
 * fixed-assets 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 FixedAssetsService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）+ FixedAssetsPageService，
 * 并注册 API 路由（变更/盘点/导入/对账/卡片，静态前缀先于卡片 /:id）与 SSR 页面（/fixed-assets 及子页面）。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { FixedAssetsService } from './service.js';
import { FixedAssetsPageService } from './page-service.js';
import { registerChangeRoutes } from './routes-changes.js';
import { registerInventoryRoutes } from './routes-inventories.js';
import { registerImportRoutes } from './routes-imports.js';
import { registerReconciliationRoutes } from './routes-reconciliations.js';
import { registerCardRoutes } from './routes-cards.js';
import { registerCardPages } from './pages-cards.js';
import { registerDepreciationBatchPages } from './pages-depreciations.js';
import { registerChangeInvPages } from './pages-changes.js';
import { registerImportPages } from './pages-imports.js';
import { registerReconciliationPages } from './pages-reconciliations.js';

export interface FixedAssetsModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly fixedAssetsService?: FixedAssetsService;
}

export async function registerFixedAssetsModule(app: AppInstance, deps: FixedAssetsModuleDeps): Promise<FixedAssetsService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const fixedAssetsService =
    deps.fixedAssetsService ??
    new FixedAssetsService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  const pagesService = new FixedAssetsPageService(fixedAssetsService, deps.pool as pg.Pool);
  const routeDeps = { fixedAssetsService };
  const pageDeps = { pagesService };
  await registerChangeRoutes(app, routeDeps);
  await registerInventoryRoutes(app, routeDeps);
  await registerImportRoutes(app, routeDeps);
  await registerReconciliationRoutes(app, routeDeps);
  await registerCardRoutes(app, routeDeps);
  await registerDepreciationBatchPages(app, pageDeps);
  await registerCardPages(app, pageDeps);
  await registerChangeInvPages(app, pageDeps);
  await registerImportPages(app, pageDeps);
  await registerReconciliationPages(app, pageDeps);
  return fixedAssetsService;
}

export type { FixedAssetsService };
