/**
 * fixed-assets 数据访问层（选项 / 设备 / 盘点快照 / 对账聚合，从 repository-cards.ts 拆出，保持单文件 ≤400 行）。
 */
import type { Db } from './repository-cards.js';

// ---- 选项 / 设备 ----

export async function listAssetOptions(db: Db): Promise<{ id: string; cardNo: string; name: string }[]> {
  const res = await db.query<{ id: string; card_no: string; name: string }>(
    `SELECT id, card_no, name FROM finance_fixed_assets WHERE status <> 'disposed' ORDER BY card_no, id LIMIT 200`,
  );
  return res.rows.map((r) => ({ id: r.id, cardNo: r.card_no, name: r.name }));
}

export async function listAllAssetOptions(db: Db): Promise<{ id: string; cardNo: string; name: string; status: string }[]> {
  const res = await db.query<{ id: string; card_no: string; name: string; status: string }>(
    `SELECT id, card_no, name, status FROM finance_fixed_assets ORDER BY card_no, id LIMIT 500`,
  );
  return res.rows.map((r) => ({ id: r.id, cardNo: r.card_no, name: r.name, status: r.status }));
}

export async function equipmentExists(db: Db, id: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(`SELECT id FROM medical_equipment WHERE id = $1`, [id]);
  return res.rows.length > 0;
}

export async function listEquipmentOptions(db: Db): Promise<{ id: string; code: string; name: string }[]> {
  const res = await db.query<{ id: string; code: string; name: string }>(`SELECT id, asset_code AS code, name FROM medical_equipment ORDER BY name, id LIMIT 200`);
  return res.rows;
}

// ---- 盘点快照 / 对账聚合 ----

/** 盘点开始快照：全部未处置卡片（含在用/闲置/待报废）。 */
export async function listNonDisposedAssetsForSnapshot(
  db: Db,
): Promise<{ id: string; using_department: string }[]> {
  const res = await db.query<{ id: string; using_department: string }>(
    `SELECT id, using_department FROM finance_fixed_assets WHERE status <> 'disposed' ORDER BY id`,
  );
  return res.rows;
}

/** 对账口径（台账）：启用日期 <= 期末 且 非已处置 的卡片数量与原值合计。 */
export async function ledgerTotalsAsOf(
  db: Db,
  periodEnd: string,
): Promise<{ count: number; total: string }> {
  const res = await db.query<{ c: number; total: string }>(
    `SELECT count(*)::int AS c, COALESCE(sum(original_value), 0)::text AS total
       FROM finance_fixed_assets
      WHERE start_date <= $1::date AND status <> 'disposed'`,
    [periodEnd],
  );
  const row = res.rows[0];
  return { count: row?.c ?? 0, total: row?.total ?? '0' };
}

/**
 * 对账口径（财务）：同一批卡片按折旧明细还原「期末净值」= 原值 - 截至期末（period <= 对账期间）累计折旧。
 * 若该期间及之前无折旧记录则累计折旧按 0 计；已处置卡片同样排除（与台账口径一致）。
 */
export async function financeTotalsAsOf(
  db: Db,
  period: string,
  periodEnd: string,
): Promise<{ count: number; total: string }> {
  const res = await db.query<{ c: number; total: string }>(
    `SELECT count(*)::int AS c,
            COALESCE(sum(GREATEST(a.original_value - COALESCE(d.acc, 0), 0)), 0)::text AS total
       FROM finance_fixed_assets a
       LEFT JOIN (
         SELECT asset_id, sum(amount) AS acc FROM finance_depreciation_entries WHERE period <= $1 GROUP BY asset_id
       ) d ON d.asset_id = a.id
      WHERE a.start_date <= $2::date AND a.status <> 'disposed'`,
    [period, periodEnd],
  );
  const row = res.rows[0];
  return { count: row?.c ?? 0, total: row?.total ?? '0' };
}

export interface ReconciliationCardRow {
  id: string;
  card_no: string;
  name: string;
  category: string;
  status: string;
  start_date: string;
  original_value: string;
  accumulated_depreciation: string;
  net_book_value: string;
  /** 截至对账期间（period <= 对账期间）的累计折旧合计（无记录为 0）。 */
  period_accumulated: string;
}

/**
 * 对账按卡明细（复用 compute 口径：start_date <= 期末 且 status <> 'disposed' 纳入台账口径；
 * 财务口径期末净值 = 原值 - 截至对账期间的累计折旧，单卡下限 0）。
 * 返回全部卡片（含未纳入卡片，纳入标记由调用方按同一口径计算），按卡片编号升序。
 */
export async function reconciliationCardRowsAsOf(db: Db, period: string): Promise<ReconciliationCardRow[]> {
  const res = await db.query<ReconciliationCardRow>(
    `SELECT a.id, a.card_no, a.name, a.category, a.status, to_char(a.start_date, 'YYYY-MM-DD') AS start_date,
            a.original_value::text AS original_value, a.accumulated_depreciation::text AS accumulated_depreciation,
            a.net_book_value::text AS net_book_value, COALESCE(d.acc, 0)::text AS period_accumulated
       FROM finance_fixed_assets a
       LEFT JOIN (
         SELECT asset_id, sum(amount) AS acc FROM finance_depreciation_entries WHERE period <= $1 GROUP BY asset_id
       ) d ON d.asset_id = a.id
      ORDER BY a.card_no ASC, a.id ASC`,
    [period],
  );
  return res.rows;
}
