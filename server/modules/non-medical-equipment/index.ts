/**
 * non-medical-equipment 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 NonMedicalEquipmentService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）与 NmePageService，
 * 并注册 API 路由（设备/批次/变动单/盘点）与 SSR 页面（/non-medical-equipment 及子页面）。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { NonMedicalEquipmentService } from './service.js';
import { NmePageService } from './page-service-inventories.js';
import { registerNonMedicalEquipmentRoutes } from './routes-equipment.js';
import { registerNonMedicalEquipmentBatchRoutes } from './routes-batches.js';
import { registerNonMedicalEquipmentChangeRoutes } from './routes-changes.js';
import { registerNonMedicalEquipmentInventoryRoutes } from './routes-inventories.js';
import { registerNonMedicalEquipmentPages } from './pages-equipment.js';
import { registerNonMedicalEquipmentBatchPages } from './pages-batches.js';
import { registerNonMedicalEquipmentChangePages } from './pages-changes.js';
import { registerNonMedicalEquipmentInventoryPages } from './pages-inventories.js';

export interface NonMedicalEquipmentModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly nonMedicalEquipmentService?: NonMedicalEquipmentService;
}

export async function registerNonMedicalEquipmentModule(
  app: AppInstance,
  deps: NonMedicalEquipmentModuleDeps,
): Promise<NonMedicalEquipmentService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const nonMedicalEquipmentService =
    deps.nonMedicalEquipmentService ??
    new NonMedicalEquipmentService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  const pagesService = new NmePageService(nonMedicalEquipmentService);
  const routeDeps = { nonMedicalEquipmentService };
  await registerNonMedicalEquipmentRoutes(app, routeDeps);
  await registerNonMedicalEquipmentBatchRoutes(app, routeDeps);
  await registerNonMedicalEquipmentChangeRoutes(app, routeDeps);
  await registerNonMedicalEquipmentInventoryRoutes(app, routeDeps);
  await registerNonMedicalEquipmentPages(app, { pagesService });
  await registerNonMedicalEquipmentBatchPages(app, { pagesService });
  await registerNonMedicalEquipmentChangePages(app, { pagesService });
  await registerNonMedicalEquipmentInventoryPages(app, { pagesService });
  return nonMedicalEquipmentService;
}
