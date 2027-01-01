---
name: erp-module-scaffold
description: MEDTECH OS v2 模块分层脚手架与门禁清单：routes/service/commands/repository/page-model/view-model/pages、zod、config.permission、runCommand 事务与幂等、RBAC 权限点、SSR 模板与测试矩阵。Use when adding a new module or route/page, wiring permissions, writing commands or SSR view models, or preparing a PR for CI gates.
---

# ERP 模块脚手架（分层 / 路由 / 权限 / runCommand / SSR VM / 测试门禁）

先读 `docs/ERP-DATA-CODING-STANDARDS.md` §2–§6 与 `AGENTS.md`。建表与迁移用 `erp-data-modeling`；台账留痕验收用 `asset-ledger-audit`。

## 模块目录（`server/modules/<module>/`）

| 文件 | 职责 | 禁止 |
|---|---|---|
| `constants.ts` | 枚举、中文文案、命令名、实体名、ID 前缀、错误码映射 | 业务逻辑 |
| `schema.ts` | zod 请求/响应/表单 schema（`.strict()`）、`errorResponses` | 手写校验分支 |
| `types.ts` | 模块内部依赖/结果类型 | — |
| `repository.ts`（可拆 `repository-*.ts`） | **唯一 SQL**：参数化查询、`lockXxx`、`insertXxx`、`updateXxxWithVersion`、`xxxFieldsSet` | 业务判断、跨模块 SQL |
| `commands.ts`（可拆 `commands-*.ts`） | 所有写操作走 `runCommand`：事务 + `tx.lockById` + `tx.requireVersion`/`tx.updateWithVersion` + 幂等 + `tx.audit` + `tx.outbox` 同事务 | 直接 `client.query('BEGIN')` 绕开内核 |
| `service.ts`（可拆 `service-*.ts`） | 编排、存在性/权限/状态校验、返回 VM/结果 | 写 SQL |
| `view-model.ts` / `page-model.ts` | 纯函数：行→API 视图、列表行/表单/详情 KV、格式化、脱敏、权限预计算（`canCreate`/`readOnly`/`show*Nav`） | IO、DB、`Date.now` 在模板侧 |
| `pages.ts`（可拆 `pages-*.ts`） | SSR 薄入口：解析请求 → `page-service` → Eta 渲染 | 写 SQL/规则 |
| `routes.ts` | API 薄入口：`config.permission` + zod → `service` → `ok()`/`err` | `import pg`/`repository.ts` |
| `index.ts` | 模块装配、依赖注入 | — |

跨模块只能调用对方 `service` 公开接口；`depcruise` 会拦截 routes→repository、跨模块内部导入与前端反向导入。单文件 ≤400 行，超了按域拆文件，不压行。

## 新增一条写路由（最短路径）

1. `schema.ts`：`.strict()` body/query/params + response schema；错误码登记 `server/shared/errors.ts`。
2. `commands.ts`：`runCommand(deps, ctx, { name: '<module>.<action>', execute(tx, cmd) { ... } })`；锁行用 `tx.lockById('<table>', id)`；版本比对 `locked.version !== cmd.expectedVersion` → `conflict(VERSION_CONFLICT)`；更新用 `tx.updateWithVersion`；同事务 `tx.audit({ action: '<entity>.<verb>', entity, entityId, entityVersion, summary, detail })` 与 `tx.outbox({ eventType: '<entity>.<past>', ... })`；写履历表用 `repo.insertXxxHistory(tx.client, ...)`；唯一/外键/CHECK 冲突映射为 409/422 业务错误。
3. `service.ts`：调 `commands` → 重新读取视图返回 `{ item, replayed }`；SSR 与 API 共用同一命令入口。
4. `routes.ts`：`config: { permission: PERMISSIONS.XXX }` + `schema: { tags, summary, body/querystring/params, response: { 200, ...errorResponses } }`；返回 `ok({ item })` 并按需 `reply.header('Idempotency-Replayed', ...)`。
5. 页面（如需要）：`page-model.ts` 生成 `FormVm`/`RowVm`/详情 KV；`pages.ts` 解析表单（`safeParse`）→ `page-service` → 渲染 `server/views/pages/<module>*.eta`；模板只输出 `it.*`。

## 新权限点（5 处同步）

- [ ] `server/shared/rbac.ts`：`PERMISSIONS` 常量 + `PERMISSION_CATALOG`（`module`/`description`）+ `ROLE_PERMISSION_SEED`（read → admin/auditor/engineer/viewer；write → admin/engineer）。
- [ ] 新迁移：`INSERT INTO permissions ... ON CONFLICT DO NOTHING` + `INSERT INTO role_permissions ... ON CONFLICT DO NOTHING`；`down` 删除。
- [ ] `tests/helpers/permission-matrix.ts`（接近 400 行按模块拆子文件，导出仍合并 `PERMISSION_MATRIX`；台账路由放 `permission-matrix-ledgers.ts`）；必要时扩展 `tests/integration/rbac-matrix-probes.ts`。
- [ ] 计数与边界：`tests/unit/rbac.test.ts`、`tests/unit/permission-matrix.test.ts`、`tests/integration/rbac-matrix.test.ts`、`scripts/migration-drill.ts` 与 `tests/integration/migration-drill.test.ts` 的 permissions / role_permissions 总数。
- [ ] OpenAPI 快照：路由 schema 变化时更新 `server/app-plugins.ts` 的 `info.version`/描述，并用 `app.inject('/api/v2/docs/json')` 重新生成 `tests/fixtures/openapi-s1.snapshot.json`（结构见 `tests/unit/openapi-contract.test.ts`）。

## SSR / 前端清单

- 模板只展示 VM：禁 `switch(`、`new Date`、`Date.now`、`.map(`/`.filter(`/`.reduce(`、权限/金额/状态比较（`check-templates.mjs`）。
- 零内联：无 `<script>` 内联、无 `style=""`、无 `on*=`、无 `hx-on`、无 `hx-vals="js:"`；脚本仅外链 `defer`。
- 模块 CSS 放 `public/css/<module>.css`；`base.eta` 用可选槽 `<% if (it.assets.<module>Css) { %><link rel="stylesheet" href="<%= it.assets.<module>Css %>"><% } %>` 按页加载；`tokens.css` 已到软上限不堆页面样式。
- 颜色只用 `var(--color-*)`；透明 `rgb(16 42 51 / 0.06)`；Chrome 109 禁用清单（`:has`、嵌套、`color-mix`、`oklch`、`@layer`、`dvh`、`backdrop-filter` 等）。
- 移动端热区 ≥44px（`--touch-min`）；360/390/768 无横向溢出；状态词/空/错/加载态/危险操作确认沿用 `DESIGN.md`。
- 导航只改 `server/shared/nav.ts`（分组/菜单/权限/图标/aria-current 前缀）；图标复用 `nav-icon.eta` 现有 16 个命名图标；`tests/unit/nav.test.ts` 同步。

## 测试矩阵（PR 必跑）

| 层级 | 命令 / 文件 |
|---|---|
| 类型 + Lint | `npm run typecheck`、`npm run lint`（eslint + templates + routes + nginx + naming） |
| 行数 / 依赖 / 兼容 / 预算 | `node scripts/check-lines.mjs`、`npm run depcruise`、`npm run check:compat`、`npm run check:budget`（聚合：`npm run check:all`） |
| 单元 | `npm test`（view-model/page-model/schema/rbac/registry/nav/openapi 契约/frontend-baseline） |
| 集成 | `npm run test:integration`（本地 PG `medtech_v2_test`；CRUD + 权限 + 错误码 + 乐观锁/幂等 + 审计/outbox） |
| 迁移演练 | `npm run db:drill`（涉及迁移时） |
| e2e | `npx playwright test`（`E2E_PORT` 指定端口，必要时 `--workers=1`；至少受影响 spec + smoke/auth） |
| e2e 类型 | `npx tsc -p tsconfig.e2e.json --noEmit` |

## PR 前检查

- [ ] 未改 `docs/PROGRESS.md`、未 `git stash`、未合并、未部署、未碰 `.30` 与 v1、未改 `tokens.css`（除非是 tokens 维护会话）、未新增依赖。
- [ ] 单文件 ≤400 行；错误码在 `errors.ts`；路由 `config.permission` + schema 齐全；SQL 只在 `repository.ts`。
- [ ] 写命令同事务 audit + outbox + 履历；`audit` action 为 `<entity>.<verb>`；敏感信息未入库。
- [ ] `npm run check:all`、`npm test`、`npm run test:integration`、受影响 e2e 全绿并贴结果。
