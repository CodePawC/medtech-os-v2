/**
 * 数据库迁移：0020_fixed_asset_allocations_and_import_mode
 * P7-D 固定资产台账增强（不改已合并的 0016/0019）：
 * 1) finance_fixed_asset_changes 增加 allocated_amount（NUMERIC(14,2) 非负）与 allocation_ratio（NUMERIC(5,2) 0..100）：
 *    拆分/合并时记录分摊金额与占源卡原值比例（ratio = allocated_amount / 源卡原值 × 100，2 位小数）；历史行默认 0。
 * 2) finance_fixed_asset_import_batches 增加 import_mode（TEXT，仅允许 'merge_by_card_no'）：
 *    固定资产导入只支持按卡片号合并（命中卡片挂接/更新，未命中行落 error，不新建卡片）；replace_all 在 API/表单层拒绝。
 * down：先删除 schema_versions 0020，再按列逆序 DROP CONSTRAINT IF EXISTS + DROP COLUMN IF EXISTS（可逆）。
 */
export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  pgm.sql(`
    ALTER TABLE finance_fixed_asset_changes
      ADD COLUMN allocated_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
      ADD COLUMN allocation_ratio NUMERIC(5, 2) NOT NULL DEFAULT 0;
    ALTER TABLE finance_fixed_asset_changes
      ADD CONSTRAINT finance_fixed_asset_changes_allocated_amount_non_negative CHECK (allocated_amount >= 0),
      ADD CONSTRAINT finance_fixed_asset_changes_allocation_ratio_range CHECK (allocation_ratio >= 0 AND allocation_ratio <= 100);
    ALTER TABLE finance_fixed_asset_import_batches
      ADD COLUMN import_mode TEXT NOT NULL DEFAULT 'merge_by_card_no';
    ALTER TABLE finance_fixed_asset_import_batches
      ADD CONSTRAINT finance_fixed_asset_import_batches_import_mode_valid CHECK (import_mode IN ('merge_by_card_no'));
    INSERT INTO schema_versions (version, description) VALUES ('0020', 'fixed-asset allocations (split/merge) and import mode (merge_by_card_no only)');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0020';
    ALTER TABLE finance_fixed_asset_import_batches
      DROP CONSTRAINT IF EXISTS finance_fixed_asset_import_batches_import_mode_valid;
    ALTER TABLE finance_fixed_asset_import_batches
      DROP COLUMN IF EXISTS import_mode;
    ALTER TABLE finance_fixed_asset_changes
      DROP CONSTRAINT IF EXISTS finance_fixed_asset_changes_allocation_ratio_range,
      DROP CONSTRAINT IF EXISTS finance_fixed_asset_changes_allocated_amount_non_negative;
    ALTER TABLE finance_fixed_asset_changes
      DROP COLUMN IF EXISTS allocation_ratio,
      DROP COLUMN IF EXISTS allocated_amount;
  `);
};
