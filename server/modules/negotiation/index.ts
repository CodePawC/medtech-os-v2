/**
 * negotiation 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 NegotiationService（构造不访问 DB，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由 + SSR 页面 + LiveKit Webhook。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { getLiveKitAdapter, configureLiveKitFromEnv } from '../../adapters/index.js';
import { NegotiationService } from './service.js';
import { registerNegotiationRoutes } from './routes.js';
import { registerNegotiationPages } from './pages.js';
import { registerNegotiationWebhook } from './webhook.js';

export interface NegotiationModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly negotiationService?: NegotiationService;
}

export async function registerNegotiationModule(app: AppInstance, deps: NegotiationModuleDeps): Promise<NegotiationService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  // 按本次 buildApp 的 env 实时装配 LiveKit 适配器（多 app/测试隔离：未配置/占位值 → 仅信令降级）
  if (app.env) configureLiveKitFromEnv(app.env);
  const adapter = getLiveKitAdapter();
  const negotiationService =
    deps.negotiationService ??
    new NegotiationService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
      livekitUrl: adapter.configured ? adapter.url : '',
    });
  await registerNegotiationRoutes(app, { negotiationService });
  await registerNegotiationPages(app, { negotiationService });
  await registerNegotiationWebhook(app, { pool: deps.pool });
  return negotiationService;
}

export type { NegotiationService };
