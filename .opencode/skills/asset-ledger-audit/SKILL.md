---
name: asset-ledger-audit
description: MEDTECH OS v2 四类台账（医械 medical_equipment / 非医设备 non_medical_equipment / 终端 terminal_devices / 固定资产 finance_fixed_assets）的留痕、履历、批次、盘点、对账审计规范与验收清单。Use when implementing or reviewing asset ledger modules, history/change/inventory/intake/import/reconciliation flows, audit actions, or permission/acceptance checks for asset ledgers.
---

# 资产台账审计（留痕 / 履历 / 批次 / 盘点 / 对账）

先读 `docs/ERP-DATA-CODING-STANDARDS.md` §1、§3、§6 与 `AGENTS.md`。建表迁移用 `erp-data-modeling`，模块脚手架用 `erp-module-scaffold`。

## 四类台账与边界

| 台账 | 主表 | 履历表 | 变动单 | 盘点 | 入库/导入批次 | 对账 |
|---|---|---|---|---|---|---|
| 医械 | `medical_equipment`（`EQ-`） | `medical_equipment_history` | —（状态变更在履历 `status_change`） | — | `medical_equipment_intake_batches`（`MEB-`） | — |
| 非医设备 | `non_medical_equipment`（`NME-`） | `non_medical_equipment_history` | `non_medical_equipment_changes`（`NEC-`） | `non_medical_equipment_inventories`（`NEI-`）+ `*_inventory_items` | `non_medical_equipment_intake_batches`（`NEB-`） | — |
| 终端 | `terminal_devices`（`TRM-`） | `terminal_devices_history` | `terminal_changes`（`TEC-`） | `terminal_inventories`（`TEI-`）+ `*_inventory_items` | `terminal_intake_batches`（`TEB-`） | — |
| 固定资产 | `finance_fixed_assets`（`FA-`） | `finance_fixed_asset_history` | `finance_fixed_asset_changes`（`FAC-`） | `finance_fixed_asset_inventories`（`FAI-`）+ `*_inventory_items` | 导入：`finance_fixed_asset_import_batches`（`FIM-`）+ `*_import_rows` | `finance_fixed_asset_reconciliations`（`FAR-`） |

- 一账一表：不得混表；共享主数据只用 `asset_categories`（带 `ledger_type`）、`departments`、`staff`、`suppliers`、`dictionaries`。
- 权限点：`equipment:read/write`（医械）、`non_medical_equipment:read/write`、`terminal:read/write`、`fixed_asset:read/write`；路由前缀 `/equipment`、`/non-medical-equipment`、`/terminals`、`/fixed-assets`；导航统一在 `server/shared/nav.ts`「设备资产」组。
- 医械模块不提供 `asset_kind` 读写；`EQUIPMENT_READONLY_ASSET` 常量保留在 `errors.ts` 但不再抛出（注释标注废弃）。

## 留痕规范（全部同事务）

1. **主表写命令**（新增/编辑/状态变更）：`runCommand` → 锁行 → 版本比对 → 更新主表（`version + 1`）→ 同事务 `INSERT` 履历（`<主表>_history`，`version` 列 = 新版本，`action` = `create` / `update` / `status_change`）→ `tx.audit({ action: '<entity>.<verb>' })` → `tx.outbox({ eventType: '<entity>.<past>' })`。
2. **变动单**（非医/终端/固定资产）：申请 `pending` → 审批 `approved` / `rejected` 或取消 `cancelled`；审批通过同事务更新主表（调部门/调人/状态/金额等）并写履历（`action='change'` 或 `status_change`）；`decided_by` / `decided_at` / `decision_comment` 必填；状态 CHECK `(status IN ('pending','cancelled') OR decided_by IS NOT NULL)`。
3. **盘点**：`draft → in_progress → completed`（或 `cancelled`）；明细 `result` 由 `pending` 变为 `matched` / `mismatch` / `missing` / `surplus`；登记 `checked_by` / `checked_at`；完成盘点时差异（mismatch/missing/surplus）写审计与 outbox，必要时生成变动单，不直接改主表状态。
4. **入库批次**：`draft → completed`（或 `cancelled`）；主表 `intake_batch_id` 关联批次；完成批次更新 `item_count` / `total_amount` 并写审计；已关联的主表不允许删除批次（`ON DELETE SET NULL` 仅用于主表被删场景）。
5. **导入批次**（固定资产）：`draft → processing → completed`（或 `cancelled`）；行 `status` 由 `pending` → `matched` / `created` / `error` / `skipped`；`matched_asset_id` / `created_asset_id` 关联卡片；重复导入同 `card_no` 标记 `matched` 不重复建卡；提交导入同事务写审计与 outbox。
6. **对账**（固定资产）：`draft → in_progress → balanced/unbalanced → closed`；`ledger_count` / `ledger_total` 与 `finance_count` / `finance_total` 由台账/财务数据汇总；`difference = ledger_total - finance_total`（PG CHECK）；`balanced` 仅当差额为 0；关闭记录 `closed_by` / `closed_at` 并写审计。
7. **审计命名**：`<entity>.<verb>`，例如 `equipment.create`、`equipment.update`、`equipment.status_change`、`non_medical_equipment.change.approve`、`terminal.inventory.complete`、`fixed_asset.import.commit`、`fixed_asset.reconciliation.close`；`entity` 与 `audit_logs.entity` 一致。
8. **只追加**：履历表、明细行、审计日志不做业务 UPDATE/DELETE；敏感信息（明文手机号/身份证/密码/密钥）不入库、不入审计 detail、不入日志；附件走 `attachments` + MinIO 适配器。

## 代码清单

- `constants.ts`：状态/动作/变动类型/盘点结果/导入状态/对账状态枚举与中文文案；命令名 `<module>.<action>`；实体名；ID 前缀。
- `schema.ts`：zod `.strict()` 请求/响应；`errorResponses` 引用 `server/shared/errors.ts` 新错误码（`LEDGER_INVALID_STATE`、`MEDICAL_EQUIPMENT_BATCH_NOT_FOUND`、`NON_MEDICAL_EQUIPMENT_NOT_FOUND`、`NON_MEDICAL_EQUIPMENT_CHANGE_NOT_FOUND`、`NON_MEDICAL_EQUIPMENT_INVENTORY_NOT_FOUND`、`NON_MEDICAL_EQUIPMENT_BATCH_NOT_FOUND`、`TERMINAL_NOT_FOUND`、`TERMINAL_CHANGE_NOT_FOUND`、`TERMINAL_INVENTORY_NOT_FOUND`、`TERMINAL_BATCH_NOT_FOUND`、`FIXED_ASSET_CHANGE_NOT_FOUND`、`FIXED_ASSET_INVENTORY_NOT_FOUND`、`FIXED_ASSET_IMPORT_BATCH_NOT_FOUND`、`FIXED_ASSET_RECONCILIATION_NOT_FOUND`）。
- `commands*.ts`：全部经 `runCommand`；状态机非法流转抛 `unprocessable(ERROR_CODES.LEDGER_INVALID_STATE, ...)`；审批通过/驳回/取消用 `tx.lockById` + `tx.updateWithVersion`。
- `repository*.ts`：唯一 SQL；履历时间线 `ORDER BY decided_at, id`；列表默认 `ORDER BY updated_at DESC, id DESC`；汇总对账用 SQL 聚合，不拉全量到内存。
- `view-model.ts` / `page-model*.ts`：纯函数；状态/结果中文文案、金额格式化、`canCreate`/`canEdit`/`canApprove` 预计算；模板只展示。
- `pages*.ts`：SSR 薄入口；列表/详情/表单；`base.eta` 槽位按需加载模块 CSS。
- `server/shared/nav.ts`：「设备资产」组 6 项（医械 `/equipment`、非医 `/non-medical-equipment`、终端 `/terminals`、固定资产 `/fixed-assets`、生命周期 `/lifecycle`、报修积分 `/incentive`）；aria-current 前缀映射同步。

## 验收清单

- [ ] 四类台账各自主表与履历表存在；`UNIQUE(主表id, version)`、`action` CHECK、`from/to_status` CHECK、`operator_id` FK 齐全；履历无 `version` 列。
- [ ] 变动单/盘点/批次/导入/对账表与 CHECK 齐全（含 `(status IN ('pending','cancelled') OR decided_by IS NOT NULL)`、`decided_at >= created_at`、`difference = ledger_total - finance_total`）。
- [ ] 写命令全部 `runCommand` 且同事务 `tx.audit` + `tx.outbox` + 履历；非法状态流转返回 422 `LEDGER_INVALID_STATE`。
- [ ] 版本冲突返回 409 `VERSION_CONFLICT`；幂等重试返回首次结果（`replayed`）。
- [ ] 权限点 6 个已登记 rbac.ts + 迁移种子 + permission-matrix + rbac 测试 + migration-drill 计数 + OpenAPI 快照（permissions 58 / role_permissions 154 / asset_categories 17）。
- [ ] 单元/集成/e2e 覆盖：CRUD、权限、乐观锁、幂等、状态机、盘点差异、导入匹配、对账差额、审计/outbox。
- [ ] `npm run db:drill` 通过（up → down 1（0016）→ … → down 全部 → up again；down 后 `medical_equipment` 恢复为 `equipment`、`asset_categories` 恢复为 `equipment_categories`、权限回到 52/136）。
- [ ] `npm run check:all`、`npm test`、`npm run test:integration`、受影响 e2e 全绿；未改 `docs/PROGRESS.md`、未 `git stash`、未合并、未部署、未碰 `.30` 与 v1。
