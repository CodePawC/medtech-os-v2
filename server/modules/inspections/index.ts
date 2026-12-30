/**
 * inspections 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 InspectionsService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由 + SSR 页面。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { InspectionsService } from './service.js';
import { registerInspectionsRoutes } from './routes.js';
import { registerInspectionsPages } from './pages.js';

export interface InspectionsModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly inspectionsService?: InspectionsService;
}

export async function registerInspectionsModule(app: AppInstance, deps: InspectionsModuleDeps): Promise<InspectionsService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const inspectionsService =
    deps.inspectionsService ??
    new InspectionsService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  await registerInspectionsRoutes(app, { inspectionsService });
  await registerInspectionsPages(app, { inspectionsService });
  return inspectionsService;
}

export type { InspectionsService };
