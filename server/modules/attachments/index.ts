/**
 * attachments 模块装配入口（app.ts 只调用本函数，保持 app.ts ≤150 行）：
 * 创建 AttachmentsService（构造不访问 DB/存储，pool 由调用方注入；单测不传 pool 也能 ready）并注册 API 路由。
 */
import type pg from 'pg';
import type { AppInstance } from '../../shared/types.js';
import type { EventBus } from '../../kernel/event-bus.js';
import type { ObjectStorageAdapter } from '../../adapters/minio/index.js';
import { AttachmentsService } from './service.js';
import { registerAttachmentsRoutes } from './routes.js';

export interface AttachmentsModuleDeps {
  readonly pool?: pg.Pool;
  readonly eventBus?: EventBus;
  readonly attachmentsService?: AttachmentsService;
  readonly storage?: ObjectStorageAdapter;
  readonly presignExpiresSeconds?: number;
}

export async function registerAttachmentsModule(app: AppInstance, deps: AttachmentsModuleDeps): Promise<AttachmentsService> {
  const eventBus = deps.eventBus ?? app.eventBus;
  const attachmentsService =
    deps.attachmentsService ??
    new AttachmentsService({
      pool: deps.pool as pg.Pool,
      broadcast: eventBus ? (ev) => { eventBus.publish(ev); } : undefined,
      storage: deps.storage,
      presignExpiresSeconds: deps.presignExpiresSeconds,
    });
  await registerAttachmentsRoutes(app, { attachmentsService });
  return attachmentsService;
}

export type { AttachmentsService };
