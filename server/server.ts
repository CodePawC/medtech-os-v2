import { buildApp, type AppInstance } from './app.js';
import { loadEnv, dbRoleOf } from './config/env.js';
import { createAppPool, describeSession } from './db/pool.js';
import { loggerFromEnv } from './shared/logger.js';
import { EventBus } from './kernel/event-bus.js';
import { OutboxWorker } from './kernel/outbox-worker.js';

export interface RunningServer {
  readonly app: AppInstance;
  readonly close: () => Promise<void>;
}

/**
 * 启动入口（≤80 行）：加载配置 → 建连接池（仅 app 角色）→ 建 app → 启动 outbox worker → listen。
 * 不 import 迁移模块；优雅停机：停止接新连接 → drain → 停 worker → 关连接池。
 */
export async function start(): Promise<RunningServer> {
  const env = loadEnv(process.env);
  const logger = loggerFromEnv(env);
  const pool = createAppPool(env);
  const eventBus = new EventBus({ maxConnections: env.SSE_MAX_CONNECTIONS, logger });
  let app: AppInstance | null = null;
  let worker: OutboxWorker | null = null;

  try {
    const session = await describeSession(pool);
    logger.info(
      { role: session.role, dbRole: dbRoleOf(env.DATABASE_URL), statementTimeout: session.statementTimeout, lockTimeout: session.lockTimeout },
      'database pool ready (app role only)',
    );
    app = await buildApp({ env, logger, eventBus });
    app.decorate('pg', pool);
    if (env.OUTBOX_WORKER_ENABLED) {
      worker = new OutboxWorker({
        pool,
        logger,
        pollMs: env.OUTBOX_POLL_MS,
        batchSize: env.OUTBOX_BATCH_SIZE,
        maxAttempts: env.OUTBOX_MAX_ATTEMPTS,
        lockKey: env.OUTBOX_LOCK_KEY,
        broadcast: (ev) => eventBus.publish(ev),
      });
      worker.start();
    }
    await app.listen({ port: env.APP_PORT, host: env.APP_HOST });
    logger.info({ port: env.APP_PORT, env: env.APP_ENV }, 'medtech-os-v2 listening');
  } catch (err) {
    logger.fatal({ err: (err as Error).message }, 'startup failed');
    if (app) await app.close().catch(() => undefined);
    await pool.end().catch(() => undefined);
    throw err;
  }

  let closing = false;
  const close = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    eventBus.closeAll();
    if (worker) await worker.stop();
    if (app) await app.close();
    await pool.end();
  };

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutdown signal received');
    const timer = setTimeout(() => {
      logger.error('graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, env.SHUTDOWN_GRACE_MS);
    timer.unref?.();
    void close().then(
      () => process.exit(0),
      (err: unknown) => {
        logger.error({ err: (err as Error).message }, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
  return { app, close };
}
