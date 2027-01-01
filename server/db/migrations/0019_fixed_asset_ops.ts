/**
 * 数据库迁移：0019_fixed_asset_ops
 * P5 固定资产台账补丁（不改已合并的 0016）：finance_fixed_asset_reconciliations.status 的 CHECK 允许 'cancelled'。
 * 依据：0016 建表时 status CHECK 为 draft/in_progress/balanced/unbalanced/closed，但固定资产对账 API/SSR 提供
 * POST .../reconciliations/:id/cancel（draft/in_progress/balanced/unbalanced → cancelled）；不放开该 CHECK 时取消恒被 PG 拒绝。
 * 仅重建一条 CHECK 约束，不改列/数据/索引。
 * down：先回滚已取消对账单状态（cancelled → draft），再恢复 0016 原 CHECK。
 */
export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  pgm.sql(`
    ALTER TABLE finance_fixed_asset_reconciliations
      DROP CONSTRAINT IF EXISTS finance_fixed_asset_reconciliations_status_valid;
    ALTER TABLE finance_fixed_asset_reconciliations
      ADD CONSTRAINT finance_fixed_asset_reconciliations_status_valid
      CHECK (status IN ('draft', 'in_progress', 'balanced', 'unbalanced', 'closed', 'cancelled'));
    INSERT INTO schema_versions (version, description) VALUES ('0019', 'fixed-asset reconciliation cancel: allow cancelled status');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0019';
    UPDATE finance_fixed_asset_reconciliations SET status = 'draft' WHERE status = 'cancelled';
    ALTER TABLE finance_fixed_asset_reconciliations
      DROP CONSTRAINT IF EXISTS finance_fixed_asset_reconciliations_status_valid;
    ALTER TABLE finance_fixed_asset_reconciliations
      ADD CONSTRAINT finance_fixed_asset_reconciliations_status_valid
      CHECK (status IN ('draft', 'in_progress', 'balanced', 'unbalanced', 'closed'));
  `);
};
