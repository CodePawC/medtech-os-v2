import type pg from 'pg';

/** 健康检查服务：DB SELECT 1 探测（SQL 只出现在 repository/service 层，routes 不写 SQL）。 */
export async function probeDatabase(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

/** 健康检查服务：DB 不可用时抛出（供 /api/health 返回 503）。 */
export async function assertDatabase(pool: pg.Pool): Promise<void> {
  await pool.query('SELECT 1');
}
