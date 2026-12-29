/**
 * equipment 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 EquipmentService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由 + SSR 页面。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { EquipmentService } from './service.js';
import { registerEquipmentRoutes } from './routes.js';
import { registerEquipmentPages } from './pages.js';

export interface EquipmentModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly equipmentService?: EquipmentService;
}

export async function registerEquipmentModule(app: AppInstance, deps: EquipmentModuleDeps): Promise<EquipmentService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const equipmentService =
    deps.equipmentService ??
    new EquipmentService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  await registerEquipmentRoutes(app, { equipmentService });
  await registerEquipmentPages(app, { equipmentService });
  return equipmentService;
}

export type { EquipmentService };
