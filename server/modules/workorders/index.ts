/**
 * workorders 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 WorkordersService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由 + SSR 页面。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { WorkordersService } from './service.js';
import { registerWorkordersRoutes } from './routes.js';
import { registerWorkordersPages } from './pages.js';

export interface WorkordersModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly workordersService?: WorkordersService;
}

export async function registerWorkordersModule(app: AppInstance, deps: WorkordersModuleDeps): Promise<WorkordersService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const workordersService =
    deps.workordersService ??
    new WorkordersService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  await registerWorkordersRoutes(app, { workordersService });
  await registerWorkordersPages(app, { workordersService });
  return workordersService;
}

export type { WorkordersService };
