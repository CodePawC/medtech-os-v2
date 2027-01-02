/**
 * fixed-assets 数据访问层（批量折旧锁定 + 列表汇总条）：从 repository-cards.ts 拆出以保持单文件 ≤400 行。
 */
import type pg from 'pg';
import { buildAssetWhere, type AssetRow, type Db, type ListAssetsFilter } from './repository-cards.js';

/** 批量折旧：锁定全部未处置卡片（status <> 'disposed' ORDER BY id FOR UPDATE）。 */
export async function lockActiveAssetsForUpdate(client: pg.PoolClient): Promise<AssetRow[]> {
  const res = await client.query<AssetRow>(
    `SELECT * FROM finance_fixed_assets WHERE status <> 'disposed' ORDER BY id ASC FOR UPDATE`,
  );
  return res.rows;
}

export interface AssetsSummary {
  readonly count: number;
  readonly originalTotal: string;
  readonly accumulatedTotal: string;
  readonly netTotal: string;
}

/** 列表汇总条（与 listAssets 同筛选）：COUNT(*) + SUM(original_value/accumulated_depreciation/net_book_value)。 */
export async function summarizeAssets(
  db: Db,
  f: Omit<ListAssetsFilter, 'limit' | 'offset'>,
): Promise<AssetsSummary> {
  const { clause, params } = buildAssetWhere(f);
  const res = await db.query<{ c: string; o: string; acc: string; n: string }>(
    `SELECT count(*)::text AS c, COALESCE(sum(a.original_value), 0)::text AS o,
            COALESCE(sum(a.accumulated_depreciation), 0)::text AS acc, COALESCE(sum(a.net_book_value), 0)::text AS n
       FROM finance_fixed_assets a ${clause}`,
    params,
  );
  const row = res.rows[0];
  return { count: Number(row?.c ?? 0), originalTotal: row?.o ?? '0', accumulatedTotal: row?.acc ?? '0', netTotal: row?.n ?? '0' };
}
