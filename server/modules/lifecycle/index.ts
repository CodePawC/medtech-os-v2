/**
 * lifecycle 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 LifecycleService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由 + SSR 页面。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { LifecycleService } from './service.js';
import { registerLifecycleRoutes } from './routes.js';
import { registerLifecyclePages } from './pages.js';

export interface LifecycleModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly lifecycleService?: LifecycleService;
}

export async function registerLifecycleModule(app: AppInstance, deps: LifecycleModuleDeps): Promise<LifecycleService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const lifecycleService =
    deps.lifecycleService ??
    new LifecycleService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  await registerLifecycleRoutes(app, { lifecycleService });
  await registerLifecyclePages(app, { lifecycleService });
  return lifecycleService;
}

export type { LifecycleService };
