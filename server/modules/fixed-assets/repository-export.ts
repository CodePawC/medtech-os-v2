/**
 * fixed-assets 数据访问层（CSV 导出，从 repository-cards.ts 拆出以保持单文件 ≤400 行）：
 * 卡片导出口径与列表/汇总共用 buildAssetWhere（q/分类/状态/使用科室）与 ASSET_SELECT（含关联设备名称）。
 */
import { ASSET_SELECT, buildAssetWhere, type AssetRow, type Db, type ListAssetsFilter } from './repository-cards.js';

/**
 * 卡片 CSV 导出：与 listAssets 相同筛选与排序（updated_at DESC, id DESC），不分页，返回全量卡片行。
 * 与列表/汇总条共用 buildAssetWhere，保证「列表看到什么、导出就是什么」口径一致。
 */
export async function listAssetsForExport(db: Db, f: Omit<ListAssetsFilter, 'limit' | 'offset'>): Promise<AssetRow[]> {
  const { clause, params } = buildAssetWhere(f);
  const res = await db.query<AssetRow>(`${ASSET_SELECT} ${clause} ORDER BY a.updated_at DESC, a.id DESC`, params);
  return res.rows;
}
