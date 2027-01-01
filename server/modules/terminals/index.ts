/**
 * terminals 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 TerminalsService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由 + SSR 页面。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { TerminalsService } from './service.js';
import { registerTerminalsRoutes } from './routes.js';
import { registerTerminalsPages } from './pages.js';

export interface TerminalsModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly terminalsService?: TerminalsService;
}

export async function registerTerminalsModule(app: AppInstance, deps: TerminalsModuleDeps): Promise<TerminalsService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const terminalsService =
    deps.terminalsService ??
    new TerminalsService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  await registerTerminalsRoutes(app, { terminalsService });
  await registerTerminalsPages(app, { terminalsService });
  return terminalsService;
}

export type { TerminalsService };
