/**
 * finance 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 FinanceService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）+ FinancePageService，
 * 并注册 API 路由（contracts/invoices/budgets/fixed-assets/depreciation）与 SSR 页面（/finance 及子页面）。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { FinanceService } from './service.js';
import { FinancePageService } from './page-service.js';
import { registerContractRoutes } from './routes-contracts.js';
import { registerInvoiceRoutes } from './routes-invoices.js';
import { registerBudgetRoutes } from './routes-budgets.js';
import { registerAssetRoutes } from './routes-assets.js';
import { registerDepreciationRoutes } from './routes-depreciation.js';
import { registerContractPages } from './pages-contracts.js';
import { registerInvoicePages } from './pages-invoices.js';
import { registerBudgetPages } from './pages-budgets.js';
import { registerAssetPages } from './pages-assets.js';

export interface FinanceModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly financeService?: FinanceService;
}

export async function registerFinanceModule(app: AppInstance, deps: FinanceModuleDeps): Promise<FinanceService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const financeService =
    deps.financeService ??
    new FinanceService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  const pagesService = new FinancePageService(financeService, deps.pool as pg.Pool);
  const routeDeps = { financeService };
  const pageDeps = { pagesService };
  await registerContractRoutes(app, routeDeps);
  await registerInvoiceRoutes(app, routeDeps);
  await registerBudgetRoutes(app, routeDeps);
  await registerAssetRoutes(app, routeDeps);
  await registerDepreciationRoutes(app, routeDeps);
  await registerContractPages(app, pageDeps);
  await registerInvoicePages(app, pageDeps);
  await registerBudgetPages(app, pageDeps);
  await registerAssetPages(app, pageDeps);
  return financeService;
}

export type { FinanceService };
