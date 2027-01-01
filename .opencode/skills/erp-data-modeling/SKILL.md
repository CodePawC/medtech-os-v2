---
name: erp-data-modeling
description: MEDTECH OS v2 的 ERP 式数据建模、建表迁移、登记与可逆演练规范。Use when creating or altering tables, writing node-pg-migrate migrations, registering tables in registry.ts/constants.ts/migration-drill*, adding CHECK/UNIQUE/FK constraints, or planning multi-ledger schemas (asset ledgers).
---

# ERP 数据建模（建表 / 迁移 / 登记 / 可逆演练）

先读 `docs/ERP-DATA-CODING-STANDARDS.md` §1 与 `AGENTS.md` 硬约束。本 skill 只覆盖「表结构 + 迁移 + 登记 + 演练」；模块分层与权限见 `erp-module-scaffold`，台账留痕与验收见 `asset-ledger-audit`。

## 决策顺序

1. **一账一表**：四类台账（医械 `medical_equipment` / 非医 `non_medical_equipment` / 终端 `terminal_devices` / 固定资产 `finance_fixed_assets`）各自独立主表，禁止用 `asset_kind` 类判别列混表。新台账 → 新主表 + 新迁移。
2. **主表 + 履历**：主表带 `version INTEGER NOT NULL DEFAULT 1`；履历表 `<主表>_history` 每版本一条 `UNIQUE(主表id, version列)`、只追加、不带 `version`；`action` 用 CHECK 固定枚举。
3. **单据表**：变动单 `*_changes`、盘点主表 `*_inventories` + 明细 `*_inventory_items`、入库批次 `*_intake_batches`、导入批次 `finance_fixed_asset_import_batches` + 行表、对账 `finance_fixed_asset_reconciliations`，全部关系型独立表，状态/审批人/时间 CHECK 下沉 PG。
4. **共享主数据**：`asset_categories`（`ledger_type IN ('medical','non_medical','terminal')`）、`departments`、`staff`、`suppliers`、`dictionaries` 可共用；停用用 `is_active=false`。
5. **列即字段**：禁 JSONB 业务列与 `payload` 列；金额 `NUMERIC(14,2)`、比例 `NUMERIC(5,2)`、时间 `TIMESTAMPTZ`；每表 `created_at` / `updated_at`；业务主键 `TEXT` + 前缀 CHECK（`EQ-` / `NME-` / `TRM-` / `FA-` / `MEB-` / `NEB-` / `TEB-` / `NEC-` / `TEC-` / `FAC-` / `NEI-` / `TEI-` / `FAI-` / `FIM-` / `FAR-`）。

## 迁移步骤（`server/db/migrations/NNNN_name.ts`）

1. 文件头注释：本迁移的表清单、约束、种子、`down` 回滚顺序。
2. 种子常量放 `server/db/seed-data.ts`（如 `SEED_ASSET_CATEGORIES`；**不要改** `SEED_EQUIPMENT_CATEGORIES` 与已合并的 0004）。
3. `up`：按依赖顺序 `CREATE TABLE`（先主数据/批次表，再加 FK 列）→ 约束内联（PK / NOT NULL / CHECK / UNIQUE / FK）→ `CREATE [UNIQUE] INDEX <table>_*` → 权限种子（`ON CONFLICT DO NOTHING`）→ `INSERT INTO schema_versions`。
4. `down`：**严格逆序** `DROP TABLE IF EXISTS`（按依赖倒序）→ 删角色映射与权限点 → 删新增列/FK → 恢复改名/删种子 → `DELETE FROM schema_versions`。确保 `down` 后能重新 `up`，且更早迁移（如 0004）的 `down` 仍按旧表名可过。
5. 改名保留数据：`ALTER TABLE ... RENAME TO`、`ALTER TABLE ... RENAME COLUMN`、`ALTER TABLE ... RENAME CONSTRAINT`、`ALTER INDEX ... RENAME TO`；删旧 CHECK/索引后再建新名。

## 登记清单（缺一不可）

- [ ] `server/db/registry.ts`：`TABLES` 登记 `name/migration/backup/description`；`MIGRATIONS` 追加 `version/file/tables`；改名表更新 `name/description`（`migration` 保持 `0004_masterdata_equipment`）。
- [ ] `server/config/constants.ts`：`S4_TABLES` 更新为改名后表名；新增模块表清单（如 `ASSET_LEDGER_TABLES`）并并入 `S1_TABLES`。
- [ ] `scripts/migration-drill-tables.ts`：`S4_CORE` 更新；新增 `*_CORE`、`LEDGER_NNNN`、`VERSIONS_NNNN`；`ALL_TABLES` 追加。
- [ ] `scripts/migration-drill.ts`：up 后断言新表 + 账本 + `schema_versions` + 种子计数；紧接「down 1」可逆断言；全部 down 后再 up 用最新账本。**超过 400 行时抽到 `scripts/migration-drill-NNNN.ts`** 并在主文件调用。
- [ ] `tests/integration/migration-drill.test.ts`：`ALL_TABLES` / `FK_COLS` / `CHECK_TABLES` 更新；新增 down 步骤期望字符串；种子计数（permissions / role_permissions）更新；FK/CHECK 阈值保持。
- [ ] `tests/unit/registry.test.ts`：S4 表名、`MIGRATIONS` 追加项（version / file / tables）。

## 约束与命名核对

- 主键：实体 `TEXT PRIMARY KEY`（格式 CHECK）；流水/明细 `BIGSERIAL PRIMARY KEY`。
- 外键：业务关联列必须有 FK；履历 `ON DELETE CASCADE`，主数据/单据引用 `ON DELETE RESTRICT`，可空关联 `ON DELETE SET NULL`，统一 `ON UPDATE CASCADE`。
- 唯一：`CREATE UNIQUE INDEX <table>_<col>_key`；复合唯一同风格（如 `<table>_version_key`、`<table>_row_key`）。
- CHECK：命名 `<table>_<rule>`；金额 `>= 0`；比例 `BETWEEN 0 AND 100`；`version > 0`；状态/动作/枚举用 `IN (...)`；日期先后用 `x IS NULL OR y IS NULL OR x >= y`。
- 索引：`<table>_<purpose>_idx`；外键列、状态、时间线 `(主表id, decided_at, id)`、`(operator_id, decided_at DESC)`、常用列表 `(updated_at DESC, id DESC)`。
- 长度：`name` 1–120/200；`model/serial_no` ≤120；`manufacturer` ≤200；`location` ≤200；`remark` ≤2000（固定资产 ≤1000）；`comment` ≤2000；`operator_name` 1–100。
- 禁止：JSONB 业务列、`payload` 列、PostgreSQL ENUM、浮点金额、无 CHECK 状态、无 `created_at/updated_at` 的表。

## 验证

```powershell
npm run db:drill              # owner up → down → up + app DML 冒烟 + DDL 42501 + 超时
npx vitest run tests/unit/registry.test.ts
npm run test:integration      # 含 migration-drill.test.ts（真实本地 PG medtech_v2_test）
node scripts/check-lines.mjs
npm run check:naming
```

完成标准：`db:drill` 全绿、`migration-drill.test.ts` 通过、`registry.test.ts` 通过、行数与命名门禁通过。
