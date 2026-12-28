import type pg from 'pg';
import { pingDatabase } from './repository.js';

/** 健康检查服务：DB SELECT 1 探测（SQL 在 repository.ts，service 不写 SQL）。 */
export async function probeDatabase(pool: pg.Pool): Promise<boolean> {
  try {
    await pingDatabase(pool);
    return true;
  } catch {
    return false;
  }
}

/** 健康检查服务：DB 不可用时抛出（供 /api/health 返回 503）。 */
export async function assertDatabase(pool: pg.Pool): Promise<void> {
  await pingDatabase(pool);
}
