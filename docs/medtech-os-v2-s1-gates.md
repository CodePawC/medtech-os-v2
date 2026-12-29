# S1 开工前钉死的 3 个细节风险门禁（补充规范）

> 版本：2026-12-28 · 状态：已确认，S1 起纳入 CI 与验收
> 上位文件：`docs/medtech-os-v2-spec-blueprint.md`（路径 A 定稿版）。本文件细化 §2.2 硬规则 2/3/5/8、§2.5 CSP、§2.6 门禁 4/6，与蓝图冲突时以蓝图为准，本文件更严时以本文件为准。

## 1. dependency-cruiser 边界规则（S1 即写死）

在 S1 的 `dependency-cruiser` 配置中必须包含以下 `forbidden` 规则，CI 命中即失败：

| 规则 ID | from | to | 说明 |
|---|---|---|---|
| `no-server-to-frontend` | `^server/` | `^src/`、`^public/js/`、`^client/` | 禁止 server 导入前端代码（沿用 v1 实测 59 个前端模块被后端引用） |
| `no-cross-module-internal` | `^server/modules/([^/]+)/` | `^server/modules/(?!$1/)` 的非 `service/index.ts` 入口 | 跨模块只能走对方 `service` 公开入口，禁止读对方 `repository`/内部文件 |
| `no-routes-to-db` | `^server/modules/[^/]+/routes/`、`^server/modules/[^/]+/routes\.ts$` | `(^|/)pg(/|$)`、`^pg$`、`(^|/)repository(\.ts)?$`、`(^|/)db/` | **routes 禁止 import `pg` 或 `repository.ts`（以及任何 `db/` 路径），只能调 `service`**；SQL 只允许出现在 `repository.ts` |
| `no-module-to-external-sdk` | `^server/modules/` | `(^|/)livekit-client$`、`(^|/)livekit-server-sdk$`、`(^|/)minio$` | **modules 禁止直接 import `livekit-client` / `livekit-server-sdk` / `minio`，只能走 `adapters/`**；`livekit-client` 仅允许 `public/js/` 的议价房间动态 `import()` 入口 |
| `no-business-to-adapter-internal` | `^server/(kernel|modules)/` | `^server/adapters/(?!index\.ts$|livekit/index\.ts$|minio/index\.ts$|notification/index\.ts$|pda-api/index\.ts$)` | 业务模块只能通过适配器公开入口调用，不得深入适配器内部实现 |
| `no-kernel-to-modules` | `^server/kernel/` | `^server/modules/` | 内核不反向依赖业务模块（依赖倒置由调用方注入） |

**执行要求**：

- 规则配置文件随 S1 首次提交入库（`dependency-cruiser` 配置），`npm run depcruise` 纳入 CI 门禁 6；S1 用**故意违规的临时文件**做一次反向验证（规则确实会失败），验证后删除。
- 例外必须在配置中显式 `pathNot` 白名单并附注释说明理由，禁止用全局关闭规则绕过。
- `routes` 目录内的文件即使 import `type` 也不允许 import `repository.ts`（类型从 `service` 导出）。

**“模板不算状态”的守住方式（代码评审 + 模板禁用清单）**：

- 代码评审 checklist 固定项：模板/htmx 片段是否计算状态、决定权限、拼装副作用、做金额/审批链判断；命中即打回，规则下沉到 `kernel/` 或 `service`。
- Eta 模板禁用复杂逻辑：模板中禁止多分支业务 `if/else` 链、`switch`、`Array.map/filter/reduce` 里的业务计算、`new Date()`/`Date.now()` 时间判断、权限判断、金额/状态比较；只允许：变量输出、简单三元（展示文案/样式）、`for`/`each` 渲染列表、`include` 局部模板、调用**已由 service 准备好的**格式化函数（`formatMoney` 等纯展示函数）。模板需要新数据/新状态时，改 service 返回视图模型，不在模板里算。
- S1 起在 lint 中加 Eta 模板检查（如自定义 eslint/脚本扫描 `views/**/*.eta`：禁止 `switch`、`new Date`、`Date.now`、`role ===`/`permission` 判断、`.reduce(`/`.filter(`），命中即 CI 失败。

## 2. node-pg-migrate 与 PG 角色分离的 CI 演练

蓝图已定：`medtech_v2_owner`（迁移/DDL）+ `medtech_v2_app`（仅 DML + `statement_timeout=10s`、`idle_in_transaction_session_timeout=30s`、`lock_timeout=3s`）。命名规范：PG 库名统一 `medtech_v2*`（CI 临时库 `medtech_v2_ci`、本地测试 `medtech_v2_test`、演练 `medtech_v2_drill`），角色 `medtech_v2_owner` / `medtech_v2_app`，容器 `medtech-v2-*`。S1 的 CI 集成测试按以下顺序执行，任何一步失败即门禁失败：

1. **建角色**（CI 临时 PG 实例）：创建 `medtech_v2_owner`（LOGIN，拥有库/模式）与 `medtech_v2_app`（LOGIN，`NOSUPERUSER NOCREATEDB NOCREATEROLE`，仅授予 `SELECT/INSERT/UPDATE/DELETE` 于业务表 + `USAGE` 于序列；**不授予 DDL 权限、不授予表 owner**）；用 `ALTER ROLE medtech_v2_app SET statement_timeout='10s'; ALTER ROLE ... SET idle_in_transaction_session_timeout='30s'; ALTER ROLE ... SET lock_timeout='3s';`。
2. **owner 跑迁移**：以 `medtech_v2_owner` 连接执行 `node-pg-migrate up` → `down`（全部回滚）→ `up`（再次迁移），断言 `pgmigrations` 账本记录正确、空库可重建。
3. **app 角色连库冒烟**：以 `medtech_v2_app` 连接执行：
   - 读健康检查/种子数据（`SELECT` 成功）；
   - 一次业务写入（`INSERT/UPDATE` 成功）；
   - **越权 DDL 断言**：`CREATE TABLE` / `ALTER TABLE` / `DROP TABLE` 必须被 PG 拒绝（SQLSTATE `42501` insufficient_privilege），测试断言“应用角色确实没有 DDL 能力”；
   - **超时断言**：`SHOW statement_timeout` = `10s`、`SHOW idle_in_transaction_session_timeout` = `30s`、`SHOW lock_timeout` = `3s`（或等价 `current_setting(...)` 断言）；另用 `SELECT pg_sleep(11)` 断言语句在约 10s 被取消（测试可单独用短超时角色/临时 `SET LOCAL` 验证机制，避免拖慢 CI；默认断言参数生效即可）。
4. **迁移与运行分离**：应用启动/运行期不得调用 `node-pg-migrate`（仅独立迁移脚本/部署步骤以 owner 执行）；CI 断言 `server.ts`/`app.ts` 不 import 迁移模块，运行期连接池使用 `medtech_v2_app`。
5. **CI 配置**：测试用 `DATABASE_URL_OWNER` 与 `DATABASE_URL_APP` 两个环境变量；集成测试默认用 app 角色，仅迁移演练步骤切换 owner。

## 3. htmx 1.9.12 与 CSP 的配合

- **外链初始化脚本**：新增 `public/js/htmx-init.js`（随构建/hash 版本化，`defer` 或置于 htmx 之后），内容包含：
  - `htmx.config.allowEval = false;`
  - `htmx.config.allowScriptTags = false;`
  - 可选 `htmx.config.selfRequestsOnly = true;`、`htmx.config.historyCacheSize = 0;` 等保守配置。
- **禁止内联**：页面不得写内联 `<script>`（包括 `htmx.config` 内联初始化）；htmx 属性不得使用 `hx-on:*`（如 `hx-on:click="..."`）、`hx-vals='js:...'` 等需要 eval 的写法；事件绑定用外链脚本 `addEventListener` 或 htmx 允许的声明式属性。
- **CSP 响应头**（由 `@fastify/helmet` 或统一 hook 设置，S1 即生效）：
  - `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
  - **不含 `'unsafe-inline'`、不含 `'unsafe-eval'`**；如个别页面必须用 nonce，则 `script-src 'self' 'nonce-<随机>'` 由服务端按请求生成，且 nonce 仅用于确需的内联脚本（默认不启用）。
- **CI 断言**：集成测试请求任意页面，断言响应头 CSP 存在且不含 `unsafe-inline`/`unsafe-eval`；断言 HTML 中不存在内联 `<script>`（无 `src` 的 script 标签）与 `hx-on:` 属性；构建产物中 `htmx-init.js` 含 `allowEval=false`/`allowScriptTags=false` 配置。
- **S2/S3 承接**：页面模板基座（layout）统一引入 `htmx-init.js`；代码评审把 `hx-on:*`、内联 `<script>`、内联 `style` 列为禁止项；`style-src 'self'` 下禁止内联 `style=""`（如需动态样式用 class 切换或受控外链样式）。