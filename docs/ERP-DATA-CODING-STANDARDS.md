# MEDTECH OS v2 — ERP 数据建模与前后端编码规范

> 适用范围：本仓库全部模块（`server/modules/*`）、迁移（`server/db/migrations/*`）、视图（`server/views/*`）、前端资源（`public/*`）与测试（`tests/*`）。
> 定位：在 `docs/medtech-os-v2-spec-blueprint.md`（蓝图宪法）与根目录 `AGENTS.md` 之下，把「参考成熟 ERP 的数据库与前后端配置/编码」落成**可执行、可检查**的条款。与 `AGENTS.md` 冲突时以 `AGENTS.md` 硬约束为准。
> 配套项目 skill：`.opencode/skills/erp-data-modeling/SKILL.md`、`.opencode/skills/erp-module-scaffold/SKILL.md`、`.opencode/skills/asset-ledger-audit/SKILL.md`。

## 0. 一页速查

| 领域 | 硬规则 | 检查方式 |
|---|---|---|
| 一账一表 | 医械 / 非医设备 / 终端 / 固定资产各自独立主表，**不混用模块表** | 代码评审 + 迁移清单 |
| 主表 + 履历 | 主表带 `version` 乐观锁；履历表每版本一条 `UNIQUE(主表id, version)`，只追加 | `migration-drill.test.ts` FK/CHECK/UNIQUE |
| 单据表 | 变动单 / 盘点单 / 入库批次 / 导入批次 / 对账各自独立表，状态机 + 审批人/时间列 | 迁移 CHECK 约束 |
| 共享主数据 | `asset_categories`（带 `ledger_type`）、`departments`、`staff`、`suppliers`、`dictionaries` 可共用 | `asset_categories_ledger_type_valid` |
| 列即字段 | 禁止 JSONB 业务列；禁止 `payload` 列；`JSONB_WHITELIST` 仅 3 个既有例外 | `migration-drill.test.ts` 无 `payload` 断言 |
| 金额与时间 | 金额 `NUMERIC(14,2)`；比例 `NUMERIC(5,2)`；时间 `TIMESTAMPTZ DEFAULT now()` | 迁移 DDL |
| 约束下沉 PG | PK / NOT NULL / CHECK / UNIQUE / FK 全部在迁移里声明 | 集成测试 FK/CHECK 断言 |
| 迁移可逆 | `up → down → up` 演练通过；`down` 逆序；`schema_versions` 增删一致 | `npm run db:drill` + `migration-drill.test.ts` |
| 分层 | routes（薄）→ service → commands（`runCommand`）→ repository（唯一 SQL）→ page-model/view-model（纯函数）→ pages（SSR 薄） | `depcruise` + `check-routes.mjs` |
| 留痕 | 写命令同事务 `tx.audit` + `tx.outbox`；audit action 命名 `<entity>.<verb>` | 集成测试 + 代码评审 |
| 前端 | Eta SSR + htmx + 原生 CSS；Chrome 109；CSP 零内联；首屏 ≤100KB gzip | `check:compat` / `check:budget` / `check-templates` |
| 行数 | 单文件 ≤400 行（硬 600；`server/app.ts` ≤150、`server/server.ts` ≤80；迁移/定义豁免） | `node scripts/check-lines.mjs` |
| RBAC | 新权限点同时登记目录、角色种子、迁移种子、权限矩阵、OpenAPI 快照 | `npm test` + `test:integration` |
| 命名 | 仓库/文档/包 `medtech-os-v2`；容器 `medtech-v2-*`；PG 库/角色 `medtech_v2*` | `npm run check:naming` |

## 1. 数据建模规范

### 1.1 一账一表（四类台账独立主表）

成熟 ERP 的资产/设备域按**业务对象建主表**，不把不同生命周期、不同字段集、不同权限的资产塞进一张「通用资产表 + kind 列」。本仓库四类台账：

| 台账 | 主表 | 业务主键前缀 | 状态枚举 | 权限点 | 路由 |
|---|---|---|---|---|---|
| 医械台账 | `medical_equipment` | `EQ-` | `in_stock / in_use / under_repair / retired / borrowed` | `equipment:read/write` | `/equipment`、`/api/v2/equipment` |
| 非医设备台账 | `non_medical_equipment` | `NME-` | `in_stock / in_use / idle / under_repair / borrowed / retired / disposed` | `non_medical_equipment:read/write` | `/non-medical-equipment` |
| 终端台账 | `terminal_devices` | `TRM-` | 同非医设备 | `terminal:read/write` | `/terminals` |
| 固定资产台账 | `finance_fixed_assets`（既有卡片表，保留不改名） | `FA-` | `in_use / idle / pending_scrap / disposed` | `fixed_asset:read/write` | `/fixed-assets` |

规则：

1. **主表互不复用**：禁止新增 `asset_kind` / `ledger_type` 一类判别列把多类资产塞进同一主表；需要新台账就新建主表与迁移。
2. **业务主键 `TEXT` + 前缀**：`<PREFIX>-<随机/序号>`，迁移里用 CHECK 固定格式，例如 `^EQ-[A-Za-z0-9_-]{6,64}$`。
   - 批次：`MEB-`（医械入库）、`NEB-`（非医入库）、`TEB-`（终端入库）、`FIM-`（固定资产导入）。
   - 变动单：`NEC-`（非医）、`TEC-`（终端）、`FAC-`（固定资产）。
   - 盘点单：`NEI-`（非医）、`TEI-`（终端）、`FAI-`（固定资产）。
   - 对账：`FAR-`。
3. **既有兼容**：`medical_equipment` 由 0004 的 `equipment` 重命名而来（保留数据与 `EQ-` 前缀）；路由 `/equipment`、API `/api/v2/equipment`、权限 `equipment:read/write` 保持不变。`finance_fixed_assets` 不改名，只在其上追加履历/变动/盘点/导入/对账表。
4. **主表必备列**：`id TEXT PRIMARY KEY`、`asset_code TEXT NOT NULL`（唯一索引 `<table>_asset_code_key`）、`name`、`category_id`（FK `asset_categories`）、`department_id` / `supplier_id` / `responsible_staff_id`（可空 FK）、`status`（CHECK）、`location`、`purchase_amount NUMERIC(14,2)`、`purchased_at`、`warranty_until`、`intake_batch_id`（FK 批次表 `ON DELETE SET NULL`）、`remark`、`version INTEGER NOT NULL DEFAULT 1`、`created_at` / `updated_at TIMESTAMPTZ`。

### 1.2 主表 + 履历表（每版本一条，只追加）

每张主表配一张履历表（命名 `<主表>_history`），记录每一次版本变化：

- `id BIGSERIAL PRIMARY KEY`（流水类用 `BIGSERIAL`，不用业务前缀）。
- 主表外键：`<主表单数>_id TEXT NOT NULL REFERENCES <主表> (id) ON DELETE CASCADE ON UPDATE CASCADE`（如 `medical_equipment_history.medical_equipment_id`、`non_medical_equipment_history.non_medical_equipment_id`、`terminal_devices_history.terminal_device_id`、`finance_fixed_asset_history.asset_id`）。
- 版本列：`equipment_version` / `device_version` / `asset_version INTEGER NOT NULL`，`UNIQUE(主表id, 版本列)`（索引名 `<履历表>_<简写>_version_key`），CHECK `> 0`。
- 动作列 `action TEXT NOT NULL` + CHECK：医械仅 `('create','update','status_change')`；其余台账 `('create','update','status_change','change')`；固定资产额外允许 `('depreciation','disposal','split','merge','import')`。
- `from_status`（可空）/ `to_status`（CHECK 枚举）；`operator_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT`、`operator_name`、`comment`、`decided_at TIMESTAMPTZ NOT NULL DEFAULT now()`、`created_at` / `updated_at TIMESTAMPTZ`。
- **履历表不带 `version` 列**（它是只追加流水，不是可编辑聚合）；写入只允许 INSERT，禁止 UPDATE/DELETE 业务语义（回滚仅随主表 CASCADE）。
- 索引：`(主表id, decided_at, id)` 时间线、`(operator_id, decided_at DESC)` 操作人审计。

### 1.3 单据表（变动单 / 盘点 / 批次 / 导入 / 对账）

**变动单**（`non_medical_equipment_changes` / `terminal_changes` / `finance_fixed_asset_changes`）：

- 业务主键 `NEC-` / `TEC-` / `FAC-`；`<主表>_id` FK `ON DELETE RESTRICT`；`change_type` CHECK（非医/终端：`transfer/assign/return/repair/scrap/dispose`；固定资产：`transfer/split/merge/append/dispose/revalue/adjust`）。
- 审批状态 `status IN ('pending','approved','rejected','cancelled') DEFAULT 'pending'`；`requested_by FK users RESTRICT`、`decided_by FK users SET NULL`、`decided_at`、`decision_comment`。
- 状态一致性 CHECK：`(status IN ('pending','cancelled') OR decided_by IS NOT NULL)`；`decided_at IS NULL OR decided_at >= created_at`；带 `version` 乐观锁。
- 固定资产变动单额外含 `target_asset_id FK finance_fixed_assets SET NULL`、`from_department/to_department/from_person/to_person TEXT`（与卡片 `using_department/responsible_person` 对齐）、`amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK >= 0`、`reason`。

**盘点**（主表 + 明细两张表）：

- 盘点主表（`non_medical_equipment_inventories` / `terminal_inventories` / `finance_fixed_asset_inventories`）：`NEI-` / `TEI-` / `FAI-`；`title`、`department_id`（非医/终端 `FK departments SET NULL`）、`status IN ('draft','in_progress','completed','cancelled') DEFAULT 'draft'`、`started_by FK users RESTRICT`、`completed_by FK users SET NULL`、`completed_at`、`remark`、`version`。
- 盘点明细（`*_inventory_items`）：`BIGSERIAL PK`、`inventory_id FK ... CASCADE`、`<主表>_id FK ... RESTRICT`、`expected_department_id FK departments SET NULL`、`actual_location`、`result IN ('pending','matched','mismatch','missing','surplus') DEFAULT 'pending'`、`checked_by FK users SET NULL`、`checked_at`、`remark`、`created_at/updated_at`；`UNIQUE(inventory_id, <主表>_id)`；明细不带 `version`。

**入库批次**（`medical_equipment_intake_batches` / `non_medical_equipment_intake_batches` / `terminal_intake_batches`）：

- `MEB-` / `NEB-` / `TEB-`；`batch_no UNIQUE`、`supplier_id FK suppliers RESTRICT`、`department_id FK departments RESTRICT`、`intake_date DATE NOT NULL`、`item_count INT NOT NULL DEFAULT 0 CHECK >= 0`、`total_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK >= 0`、`status IN ('draft','completed','cancelled') DEFAULT 'draft'`、`remark`、`created_by FK users RESTRICT`、`version`。
- 主表通过 `intake_batch_id TEXT REFERENCES <批次表> (id) ON DELETE SET NULL ON UPDATE CASCADE` 关联（**先建批次表再加列**）。

**导入批次 + 行表**（`finance_fixed_asset_import_batches` + `finance_fixed_asset_import_rows`）：

- 批次：`FIM-`、`batch_no UNIQUE`、`source_filename`、`total_rows/matched_count/created_count/error_count INT NOT NULL DEFAULT 0 CHECK >= 0`、`status IN ('draft','processing','completed','cancelled') DEFAULT 'draft'`、`remark`、`created_by`、`version`。
- 行：`BIGSERIAL PK`、`batch_id FK ... CASCADE`、`row_no INT NOT NULL CHECK > 0`、`card_no/asset_name/category/original_value/residual_rate/useful_life_years/depreciation_method/start_date/using_department/responsible_person`、`status IN ('pending','matched','created','error','skipped') DEFAULT 'pending'`、`match_type IN ('none','one_to_one','one_to_many','many_to_one') DEFAULT 'none'`、`matched_asset_id/created_asset_id FK finance_fixed_assets SET NULL`、`error_message`、`created_at/updated_at`；`UNIQUE(batch_id, row_no)`。

**对账**（`finance_fixed_asset_reconciliations`）：

- `FAR-`、`title`、`period TEXT CHECK ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`、`status IN ('draft','in_progress','balanced','unbalanced','closed') DEFAULT 'draft'`、`ledger_count/finance_count INT NOT NULL DEFAULT 0`、`ledger_total/finance_total/difference NUMERIC(14,2) NOT NULL DEFAULT 0`、`note`、`created_by FK users RESTRICT`、`closed_by FK users SET NULL`、`closed_at`、`version`；CHECK `difference = ledger_total - finance_total`。

### 1.4 共享主数据

- `asset_categories`（由 0004 `equipment_categories` 改名，保留数据）：`ledger_type TEXT NOT NULL DEFAULT 'medical'` + CHECK `ledger_type IN ('medical','non_medical','terminal')`；索引 `(ledger_type, sort_order, id)`；`id` 格式 CHECK 保持 `^[a-z][a-z0-9_]{1,48}$`。
  - 医械 5 类（`imaging` / `life_support` / `lab` / `treatment` / `other`，`ledger_type='medical'`）；非医 6 类（`nm_hvac` / `nm_power` / `nm_elevator` / `nm_water` / `nm_office` / `nm_other`）；终端 6 类（`term_desktop` / `term_laptop` / `term_printer` / `term_pda` / `term_network` / `term_other`）。
  - 种子常量：`server/db/seed-data.ts` 保留 `SEED_EQUIPMENT_CATEGORIES`（0004 迁移引用，**勿改 0004**），新增 `SEED_ASSET_CATEGORIES`（含全部 17 项或分 medical / 非医 / 终端三组）供 0016 使用。
- `departments`、`staff`、`suppliers`、`dictionaries` 为全站共享主数据，台账通过 FK 引用（`ON DELETE RESTRICT ON UPDATE CASCADE`，允许置空的关系用 `SET NULL`）。
- 主数据停用 = `is_active=false`，不物理删除。

### 1.5 列类型与约束（下沉 PG）

| 规则 | 要求 |
|---|---|
| 主键 | 业务实体 `TEXT`（前缀格式 CHECK）；流水/明细 `BIGSERIAL` |
| 外键 | 每张表的业务关联列必须有 FK；主表删除影响履历用 `CASCADE`，影响主数据/单据用 `RESTRICT`，可空关联用 `SET NULL` |
| 金额 | `NUMERIC(14,2)`；CHECK `>= 0`（可空列用 `IS NULL OR >= 0`） |
| 比例 | `NUMERIC(5,2)`；CHECK `BETWEEN 0 AND 100` |
| 时间 | `TIMESTAMPTZ`；日期 `DATE`；`created_at` / `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()` |
| 乐观锁 | 主表与单据表 `version INTEGER NOT NULL DEFAULT 1` + CHECK `version > 0`；履历/明细/行表**不带** `version` |
| 枚举 | 用 `TEXT` + 命名 CHECK（`<table>_<rule>`），不建 PostgreSQL ENUM（迁移可逆性差） |
| 唯一 | 业务唯一键用 `CREATE UNIQUE INDEX <table>_<col>_key`（如 `asset_code`、`batch_no`、`card_no`）；复合唯一同风格 |
| 长度 | `name` 1–120/200、`model/serial_no` ≤120、`manufacturer` ≤200、`location` ≤200、`remark` ≤2000（固定资产 ≤1000）、`comment` ≤2000、`operator_name` 1–100；均用 `length(btrim(...))` 或 `length(...)` CHECK |
| 禁止 | 业务表 JSONB 列、`payload` 列、整对象覆盖写、无 CHECK 的字符串状态、浮点金额 |
| 索引 | 命名 `<table>_<purpose>_idx`；外键列、状态、时间线、常用筛选（`updated_at DESC, id DESC`）建索引 |

### 1.6 新表登记清单（缺一不可）

新增/改名表必须同步以下 6 处，否则集成测试或 CI 失败：

1. `server/db/registry.ts`：`TABLES` 登记（`name` / `migration` / `backup` / `description`）；`MIGRATIONS` 追加（`version` / `file` / `tables`）。改名表更新 `name` 与 `description`，`migration` 保持 `0004_masterdata_equipment`。
2. `server/config/constants.ts`：`S4_TABLES` 更新为改名后表名；新增模块表清单（如 `ASSET_LEDGER_TABLES` 20 项）并并入 `S1_TABLES`。
3. `scripts/migration-drill-tables.ts`：`S4_CORE` 更新；新增 `ASSET_LEDGER_CORE`（20 项）、`LEDGER_0016`、`VERSIONS_0016`；`ALL_TABLES` 追加。
4. `scripts/migration-drill.ts`：up 后断言新表 + 账本 + `schema_versions` + 种子计数；紧接着做「down 1」可逆断言；全部 down 后再次 up 用最新账本常量。若 `migration-drill.ts` 超过 400 行，把该迁移的 up/down 断言抽到 `scripts/migration-drill-<version>.ts` 并在主文件调用。
5. `tests/integration/migration-drill.test.ts`：`ALL_TABLES` / `FK_COLS` / `CHECK_TABLES` 更新（新表名 + 新表 + 全部 FK 列）；新增 down 步骤期望字符串；种子计数断言更新；FK/CHECK 数量阈值保持。
6. `tests/unit/registry.test.ts`：S4 表名、`MIGRATIONS` 追加项（version / file / tables）。

### 1.7 迁移规范（node-pg-migrate，`server/db/migrations/NNNN_name.ts`）

- 导出 `up` / `down` 两个函数（`pgm.sql()` 写 DDL/DML），文件头注释列明本迁移的表、约束、种子与回滚策略。
- 迁移文件豁免行数门禁，但必须**分块注释清晰**（按台账/表分组）；种子常量放 `server/db/seed-data.ts`，迁移只引用不内联长数据。
- `up` 末尾：`INSERT INTO schema_versions (version, description) VALUES ('NNNN', '...')`；`down` 开头：`DELETE FROM schema_versions WHERE version = 'NNNN'`。
- `down` 必须**逆序**可逆：先 DROP 新表（按依赖倒序），再删权限点与角色映射，再删新增列/FK，再恢复改名/删种子，最后删除 `schema_versions` 行。任何 `down` 后都必须能重新 `up`。
- 改名迁移的 `down` 要恢复原表名、原列名、原约束/索引名，使更早迁移（如 `0004_masterdata_equipment.ts`）的 `down` 仍能按旧名 `DROP TABLE equipment_history / equipment / equipment_categories` 成功。
- 权限种子与 0015 一致：`INSERT INTO permissions ... ON CONFLICT (key) DO NOTHING` + `INSERT INTO role_permissions ... ON CONFLICT (role_code, permission_key) DO NOTHING`，兼容既有库与空库新建。
- 禁止在迁移里改业务数据语义；重命名保留数据；不修改已合并迁移文件（0001–0015 只读，除迁移内引用的 `seed-data.ts` 常量须向后兼容）。
- 演练：`npm run db:drill`（owner `up → down → up`，app 角色 DML 冒烟 + 越权 DDL 42501 + 超时参数）；本地测试库重建后再跑 `test:integration`。

## 2. 后端模块分层规范

标准目录（`server/modules/<module>/`）：

```
constants.ts    # 枚举/文案/命令名/实体名/ID 前缀/错误码映射
schema.ts       # zod 请求/响应/表单 schema（strict；拒绝未知字段）
types.ts        # 模块内部依赖与结果类型
repository.ts   # 唯一允许写 SQL 的文件（pg 参数化查询；按域可拆 repository-*.ts）
commands.ts     # 写命令：全部经 kernel/command 的 runCommand
service.ts      # 编排：加载聚合 → 调命令/仓库 → 返回视图模型或结果（按域可拆 service-*.ts）
view-model.ts   # 纯函数：行 → API 视图；展示格式化/脱敏/权限预计算
page-model.ts   # 纯函数：列表行/表单/详情 KV 的页面 VM
pages.ts        # SSR 薄入口：解析请求 → page-service → 渲染 Eta（按域可拆 pages-*.ts）
routes.ts       # HTTP API 薄入口：zod + config.permission → service → 统一响应包
index.ts        # 模块装配（注册 routes / pages / 依赖注入）
```

职责边界（`depcruise` 强制）：

1. **routes.ts**：只做 `config.permission` + zod schema 校验 → `service` → `ok()` / `err` 响应包；不写 SQL、不写业务规则、不 import `pg` 或 `repository.ts`。
2. **service.ts**：业务编排与权限/存在性校验；跨模块调用只能走对方 `service` 公开接口，禁止直接读对方表。
3. **commands.ts**：**所有写操作必须走 `runCommand`**（`server/kernel/command.ts`）：事务 + `SELECT ... FOR UPDATE` 行锁（`tx.lockById`）+ `version` 乐观锁（`tx.requireVersion` / `tx.updateWithVersion`）+ `idempotency_keys` 幂等 + `tx.audit` / `tx.outbox` 同事务。命令名 `'<module>.<action>'` 全局唯一（参与幂等指纹）。
4. **repository.ts**：**唯一 SQL 位置**；参数化查询；`SELECT ... FOR UPDATE` 辅助（`lockXxx`）；`insertXxx` / `updateXxxWithVersion` / `xxxFieldsSet` 返回 `{ setSql, params }`；不写业务判断。
5. **view-model.ts / page-model.ts**：纯函数、无 IO、无 DB；所有金额格式化、状态文案、权限预计算（`canCreate` / `readOnly` / `show*Nav`）、脱敏都在这里；模板只展示 VM。
6. **pages.ts**：SSR 薄入口；解析表单 → `page-service` → 渲染 Eta 模板；不写 SQL/规则；页面路由显式声明 `config.permission` 与 schema。
7. **constants.ts / schema.ts / index.ts**：常量与错误码映射；zod schema（`.strict()`）；模块装配。
8. **错误码**：统一登记 `server/shared/errors.ts` 的 `ERROR_CODES`（全局唯一），模块 `schema.ts` 的 `errorResponses` 引用；业务错误用 `badRequest` / `conflict` / `unprocessable` / `notFound` 等工厂，不泄露堆栈。
9. **写命令返回**：`{ id, version }`（`CommandResultRef`）；HTTP 层按需设置 `Idempotency-Replayed` 头；SSR 表单隐藏字段 `idempotencyKey` 与 `expectedVersion`。
10. **拆文件**：单文件软上限 400 行；超过时按 `*-routes.ts` / `*-service.ts` / `*-repository.ts` / `*-page-model.ts` 拆分，不压行、不把多个域塞一个文件。

## 3. 审计与留痕规范

- **audit action 命名**：`<entity>.<verb>`，如 `equipment.create`、`equipment.update`、`equipment.status_change`、`non_medical_equipment.change.approve`、`terminal.inventory.complete`、`fixed_asset.import.commit`、`fixed_asset.reconciliation.close`；实体名与 `entity` 字段一致（如 `equipment`、`non_medical_equipment`、`terminal_device`、`fixed_asset`）。
- **写命令必留痕**：状态机流转、主表新增/编辑/状态变更、变动单申请/审批/驳回/取消、盘点开始/登记/完成/取消、入库批次完成、导入批次处理/提交、对账完成/关闭——全部在同事务内 `tx.audit` + `tx.outbox`（事件类型 `<entity>.<past_tense>`）。
- **履历与审计只追加**：`*_history` 表与 `audit_logs` 只 INSERT；不允许 UPDATE/DELETE 业务记录；`audit_logs.detail` 只放必要元数据（id、状态前后值、金额摘要），不放敏感明文。
- **附件归属**：附件走 `attachments` 表 + MinIO 适配器；业务单据通过业务主键关联；对象键随机化、预签名 URL 短时效；上传类型白名单 + 大小限制。
- **敏感信息不入库**：密码只存 scrypt 哈希；不存明文手机号/身份证/银行卡（按权限 `maskPii`）；日志与审计 detail 禁止明文敏感字段；密钥/证书只放部署机 `.env` 与 `certs/`，仓库只保留 `.env.example` 占位。
- **outbox**：业务写入与事件同事务；事件 payload 只放 `{ entity, id, version, type }` 级别元数据，不推敏感数据；worker 至少一次投递 + 消费幂等。

## 4. 前端规范（Eta SSR + htmx + 原生 CSS）

1. **技术栈**：Eta 4 SSR（`server/views/layouts/base.eta` 外壳 + `pages/*.eta` + `partials/*.eta`）+ htmx 1.9.12 + 原生 CSS；**不引入** Tailwind、React/Vue 等 SPA 框架、shadcn、新依赖。
2. **Chrome 109 兼容**：禁 `:has()`、CSS 嵌套、`color-mix()`、`oklch/oklab/lch`、`@layer`、`@property`、`dvh/svh/lvh`、`backdrop-filter`、`text-wrap: balance`、`field-sizing`、`subgrid`、`@view-transition`；`npm run check:compat` 必须通过。
3. **CSP 零内联**：模板禁内联 `<script>`、`style=""`、`on*=`、`hx-on`、`hx-vals="js:"`；脚本只走外链（`/public/htmx/htmx.min.js` → `/public/js/htmx-init.js` → `/public/js/app.js`，`defer` 顺序）；`htmx` 配置固定 `allowEval=false`、`allowScriptTags=false`、`selfRequestsOnly=true`。
4. **模板只展示 VM**：禁 `switch(`、`new Date`、`Date.now`、`.map(` / `.filter(` / `.reduce(`、权限/金额/状态比较（`scripts/check-templates.mjs`）；金额比较、状态判断、格式化、权限可见性一律放 view-model / page-model / service。
5. **首屏预算**：`npm run check:budget` 首屏 gzip ≤ 100KB；`tokens.css` 是首屏 CSS，不往里堆页面样式；模块差异样式放 `public/css/<module>.css`，通过 `base.eta` 的可选槽按页加载（`<% if (it.assets.<module>Css) { %>` + `<link rel="stylesheet" href="<%= it.assets.<module>Css %>">`）。
6. **颜色与令牌**：颜色只用 `var(--color-*)`；透明用现代写法 `rgb(16 42 51 / 0.06)`；不新增硬编码 hex/rgb（新增令牌属 `tokens.css` 维护会话）；沿用 `DESIGN.md` 已声明令牌与共享原语（`.button` / `.card` / `.panel` / `.badge` / `.table-wrap` / `.form` / `.filters` / `.hero` / `.empty` / `.pagination` 等）。
7. **触控与响应式**：按钮/链接/输入移动端 ≥44px（`--touch-min`）；360 / 390 / 768 无横向溢出；底部导航 ≤768px 固定显示。
8. **行数门禁**：`server/public/scripts/tests` 下 `.ts/.js/.mjs/.cjs/.eta/.css/.sql` 单文件 ≤400 行（硬 600；`server/app.ts` ≤150、`server/server.ts` ≤80；迁移/定义文件豁免）。
9. **导航**：唯一数据源 `server/shared/nav.ts`（分组/菜单/权限/图标/aria-current 前缀映射）；新增页面必须登记导航项与图标（`nav-icon.eta` 现有 16 个命名图标，不随意新增）；模板只展示 `nav` VM。
10. **页面清单**：新模块至少提供列表页、详情/表单页（若可写）、空态/错误态/加载态；危险操作需确认；状态词表沿用 `DESIGN.md`。

## 5. RBAC 与权限点规范

新增权限点必须一次完成以下 5 处，缺一不可：

1. `server/shared/rbac.ts`：`PERMISSIONS` 增加常量（`<module>:read` / `<module>:write`）；`PERMISSION_CATALOG` 登记 `{ key, module, description }`；`ROLE_PERMISSION_SEED` 写入角色映射（约定：read → `admin` / `auditor` / `engineer` / `viewer`；write → `admin` / `engineer`）。
2. 迁移种子：在新迁移里用 `ON CONFLICT DO NOTHING` 写 `permissions` 与 `role_permissions`；`down` 中按权限点 key 删除映射与权限点。
3. 权限矩阵：`tests/helpers/permission-matrix.ts`（接近 400 行时按模块拆子文件，导出仍合并为 `PERMISSION_MATRIX`；台账相关路由放 `tests/helpers/permission-matrix-ledgers.ts`）；必要时扩展 `tests/integration/rbac-matrix-probes.ts`（同样按模块拆分）。
4. 测试计数：`tests/unit/rbac.test.ts`（权限总数与角色边界）、`tests/unit/permission-matrix.test.ts`（矩阵与路由源码一致）、`tests/integration/rbac-matrix.test.ts`、`scripts/migration-drill.ts` 与 `tests/integration/migration-drill.test.ts` 的种子计数断言（permissions / role_permissions 总数）。
5. OpenAPI 快照：路由 schema（tags / summary / response）变化时，更新 `server/app-plugins.ts` 的 `info.version` 与描述，并用 `app.inject('/api/v2/docs/json')` 重新生成 `tests/fixtures/openapi-s1.snapshot.json`（结构见 `tests/unit/openapi-contract.test.ts`）。

补充：

- 权限点只增不改语义；既有 `equipment:*`、`finance:*` 不因新台账而改名或删除。
- 路由 `config.permission` 必须为 `PERMISSIONS.*` 字面量或 `PUBLIC_PERMISSION`（`scripts/check-routes.mjs`）。
- 匿名可访问页面仅限公开门户与登录/健康检查；匿名访问 `/` 由路由层 302 到 `/login`。

## 6. 测试矩阵与门禁

| 层级 | 命令 / 文件 | 必须覆盖 |
|---|---|---|
| 类型 + Lint | `npm run typecheck`、`npm run lint` | tsc、eslint、`check-templates`、`check-routes`、`check-nginx`、`check-naming` |
| 单元 | `npm test`（`tests/unit/*.test.ts`） | view-model / page-model 纯函数、schema、rbac、registry、nav、openapi 契约、frontend-baseline |
| 集成 | `npm run test:integration`（真实本地 PG `medtech_v2_test`） | 每模块 CRUD + 权限 + 错误码 + 乐观锁/幂等 + 审计/outbox + 迁移演练 + 权限矩阵 |
| 迁移演练 | `npm run db:drill`、`tests/integration/migration-drill.test.ts` | `up → down → up`；每表 PK / FK / CHECK / 无 payload / `created_at`+`updated_at`；app DDL 42501；超时参数；种子计数 |
| 权限矩阵 | `tests/unit/permission-matrix.test.ts`、`tests/integration/rbac-matrix.test.ts` | 每个 API × 角色（admin/auditor/engineer/viewer/匿名）允许/拒绝；与路由源码 `config.permission` 一致 |
| OpenAPI 快照 | `tests/unit/openapi-contract.test.ts` | `/api/v2/docs/json` 与 `tests/fixtures/openapi-s1.snapshot.json` 一致 |
| e2e | `npx playwright test`（`E2E_PORT` 指定端口；必要时 `--workers=1`） | 登录 → 工作台 → 各模块主路径；360/390/768 响应式；控制台零错误；CSP 生效 |
| 行数 / 依赖边界 / 兼容 / 预算 | `node scripts/check-lines.mjs`、`npm run depcruise`、`npm run check:compat`、`npm run check:budget` | 单文件 ≤400；无跨模块内部导入/前端反向导入；Chrome 109；首屏 ≤100KB gzip |
| 聚合门禁 | `npm run check:all` | 上述类型 + lint + lines + depcruise + compat + budget 一次跑通 |
| e2e 类型 | `npx tsc -p tsconfig.e2e.json --noEmit` | e2e 用例类型检查 |

交付前最低要求：`npm run check:all`、`npm test`、`npm run test:integration`、受影响的 e2e spec 全部通过，并在 PR 描述贴结果；涉及迁移时必须跑 `npm run db:drill` 并贴 up/down 断言。

## 7. 代码评审检查清单（可直接勾选）

- [ ] 一账一表：新台账独立主表，无 `asset_kind` 类判别列混表。
- [ ] 主表带 `version`；履历表 `UNIQUE(主表id, version)`、只追加、不带 `version`。
- [ ] 变动单/盘点/批次/导入/对账均为关系型独立表，状态 CHECK、审批人/时间 CHECK 齐全。
- [ ] 无 JSONB 业务列、无 `payload` 列；金额 `NUMERIC(14,2)`；时间 `TIMESTAMPTZ`；每表 `created_at/updated_at`。
- [ ] 业务主键前缀与格式 CHECK 符合约定；约束/索引命名符合 `<table>_*`。
- [ ] 新表已同步 `registry.ts`、`constants.ts`、`migration-drill-tables.ts`、`migration-drill.ts`、`migration-drill.test.ts`、`registry.test.ts`。
- [ ] 迁移 `up/down` 可逆，`down` 逆序；`schema_versions` 增删一致；`npm run db:drill` 通过。
- [ ] 写操作全部 `runCommand`（事务/行锁/乐观锁/幂等/audit/outbox 同事务）；SQL 只在 `repository.ts`。
- [ ] 错误码登记在 `server/shared/errors.ts`；zod schema `.strict()`；路由 `config.permission` + schema 齐全。
- [ ] audit action 命名 `<entity>.<verb>`；敏感信息未入库/未入日志。
- [ ] 模板无内联脚本/样式/事件；只展示 VM；无 `check-templates` 违规。
- [ ] Chrome 109 兼容；首屏预算 ≤100KB；行数 ≤400；颜色只用 `var(--color-*)`；移动端热区 ≥44px。
- [ ] 新权限点已同步 rbac.ts、迁移种子、permission-matrix、rbac 测试、migration-drill 计数与 OpenAPI 快照。
- [ ] 未改 `docs/PROGRESS.md`、未 `git stash`、未合并、未部署、未碰 `.30` 与 v1。
