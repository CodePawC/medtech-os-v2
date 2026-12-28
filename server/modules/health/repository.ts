import type pg from 'pg';

/** 健康检查 repository：唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2：SQL 只允许出现在 repository.ts）。 */
export async function pingDatabase(pool: pg.Pool): Promise<void> {
  await pool.query('SELECT 1');
}
