/**
 * approvals 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 ApprovalService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由 + SSR 页面。
 */
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import type pg from 'pg';
import { ApprovalService } from './service.js';
import { registerApprovalRoutes } from './routes.js';
import { registerApprovalPages } from './pages.js';

export interface ApprovalModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly approvalService?: ApprovalService;
}

export async function registerApprovalModule(app: AppInstance, deps: ApprovalModuleDeps): Promise<ApprovalService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const approvalService =
    deps.approvalService ??
    new ApprovalService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
    });
  await registerApprovalRoutes(app, { approvalService });
  await registerApprovalPages(app, { approvalService });
  return approvalService;
}
