import type { Logger } from './shared/logger.js';

export interface ShutdownOptions {
  readonly logger: Logger;
  readonly graceMs: number;
  readonly close: () => Promise<void>;
}

/** 优雅停机：收到 SIGTERM/SIGINT 后限时 drain；超时强制退出（从 server.ts 拆出，保持 server.ts ≤80 行）。 */
export function installShutdownHandlers(opts: ShutdownOptions): void {
  const { logger, graceMs, close } = opts;
  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutdown signal received');
    const timer = setTimeout(() => {
      logger.error('graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, graceMs);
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
}
