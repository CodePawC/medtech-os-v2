/**
 * portal 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 PortalService / PortalSupplierService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready），
 * 注册院内管理 API、公开门户 API、供应商协同管理 API、供应商协同单据 API、供应商自助 API 与 SSR 页面。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { PortalService } from './service.js';
import { PortalSupplierService } from './service-supplier.js';
import { registerPortalAdminRoutes } from './routes.js';
import { registerPortalPublicRoutes } from './routes-public.js';
import { registerPortalSupplierAdminRoutes } from './routes-supplier-admin.js';
import { registerPortalSupplierDocsRoutes } from './routes-supplier-docs.js';
import { registerPortalSupplierRoutes } from './routes-supplier.js';
import { registerPortalPages } from './pages.js';

export interface PortalModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly portalService?: PortalService;
  readonly portalSupplierService?: PortalSupplierService;
}

export async function registerPortalModule(app: AppInstance, deps: PortalModuleDeps): Promise<PortalService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const broadcast = eventBus ? (ev: { entity: string; id: string; version: number; type: string }): void => { eventBus.publish(ev); } : undefined;
  const portalService = deps.portalService ?? new PortalService({ pool: deps.pool as pg.Pool, broadcast });
  const portalSupplierService = deps.portalSupplierService ?? new PortalSupplierService({ pool: deps.pool as pg.Pool, broadcast });
  await registerPortalAdminRoutes(app, { portalService });
  await registerPortalPublicRoutes(app, { portalService });
  await registerPortalSupplierAdminRoutes(app, { portalService, portalSupplierService });
  await registerPortalSupplierDocsRoutes(app, { portalSupplierService });
  await registerPortalSupplierRoutes(app, { portalService, portalSupplierService });
  await registerPortalPages(app, { portalService, portalSupplierService });
  return portalService;
}

export type { PortalService, PortalSupplierService };
