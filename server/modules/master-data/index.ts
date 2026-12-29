/**
 * master-data 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 MasterService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由 + SSR 页面。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { MasterService } from './service.js';
import { registerMasterRoutes } from './routes.js';
import { registerMasterPages } from './pages.js';

export interface MasterModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly masterService?: MasterService;
}

export async function registerMasterDataModule(app: AppInstance, deps: MasterModuleDeps): Promise<MasterService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const masterService =
    deps.masterService ??
    new MasterService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  await registerMasterRoutes(app, { masterService });
  await registerMasterPages(app, { masterService });
  return masterService;
}

export type { MasterService };
