# MEDTECH OS v2 进度（共享记忆）

> 每合并一个 PR 更新一行。新会话先读本文件与 `docs/COLLABORATION.md`。
> 最后更新：2026-12-29

## 当前阶段

- **S1 工程骨架**：已完成（PR #3 合并 `bb405dc`）；**S2-a auth + rbac + audit**：已完成并合并（PR #5 合并 `9580214`）；**S2-b 审批内核最小样板**：已完成并合并（PR #7 合并 `8b76495`，head `abd4c70`）；S2 规范样板模块（auth + rbac + audit + 1 类审批样板）全部完成；**命名规范整改（`chore/naming-standard`）**：移除 Neon 默认库名遗留、库名统一 `medtech_v2*`、容器名统一 `medtech-v2-*`（见下）
- `main` 已含 PR #1（`190d601`）、PR #2（`7a8e62c`，pre-push 防直推护栏）、PR #3（`bb405dc`，S1 工程骨架）、PR #4（合并 `d7a2b27`，head `bebadfb`，PROGRESS 记录 S1 完成）、PR #5（合并 `9580214`，S2-a auth + rbac + audit）、PR #6（合并 `3edf55b`，PROGRESS 记录 PR #5 合并与 S2-b 进行中）、PR #7（合并 `8b76495`，head `abd4c70`，S2-b 审批内核最小样板）与 PR #8（合并 `28babb6`，head `cbfe0ab`，PROGRESS 记录 PR #7 合并与 S2-b 完成）；`main` 当前 `28babb6`

## 已完成

- 2026-12-28 **S0 蓝图定稿（路径 A）**：`docs/medtech-os-v2-spec-blueprint.md`（447 行 / 64,799 B）
- 2026-12-28 GitHub 私有仓库 `CodePawC/medtech-os-v2` 创建；`main` 初始 commit `d5efa25`（蓝图）
- 2026-12-28 S1 前 3 个风险门禁：`docs/medtech-os-v2-s1-gates.md`（dependency-cruiser 边界、owner/app 角色 CI 演练、htmx 1.9.12 + CSP）
- 2026-12-28 协作约定与共享记忆：`docs/COLLABORATION.md`、`docs/PROGRESS.md`、`.gitignore`、`.env.example`
- 2026-12-28 防直推护栏：`.githooks/pre-push`（拦截 `refs/heads/main` 直接推送/删除/强推，启用 `git config core.hooksPath .githooks`）+ `.gitattributes`；部署边界写入 `docs/COLLABORATION.md` §3.1
- 2026-12-28 **S1 工程骨架（`feat/s1-scaffold`，PR #3 合并 `bb405dc`，本地十项门禁全部通过）**：
  - Fastify 5.12.10 + TS 5.9.3 + zod 4.6.7（`@fastify/type-provider-zod`）+ pg 8.23.1 手写 Repository + node-pg-migrate 9.0.1 + pino 10.4.0 + Eta 4.6.2 + htmx 1.9.12 + Vitest 5.1.2 + Playwright 1.66.1
  - `server/app.ts`、`server/server.ts`、`server/main.ts`：CSP 无 unsafe-inline/unsafe-eval、安全头、统一响应包、OpenAPI `/api/v2/docs`、优雅停机
  - `server/kernel/`：显式状态机、命令处理器（事务 + `FOR UPDATE` + 乐观锁 + 幂等 + 审计 + outbox 同事务）、EventBus（SSE 四字段事件/连接上限/Last-Event-ID/PG LISTEN 预留）、OutboxWorker（advisory lock 选主、SKIP LOCKED、退避重试、死信、drain）
  - `server/db/pool.ts`（仅 app 角色 + 会话超时 10s/30s/3s）、`server/db/migrations/0001_init_core.ts`（schema_versions / idempotency_keys / outbox_events(event_data) / audit_logs）
  - 路由：`GET /`（SSR）、`GET /api/health`（DB SELECT 1）、`GET /api/v2/events`（SSE Cookie 占位鉴权）
  - 前端：Eta 模板无内联脚本/内联样式/hx-on；外链 `public/js/htmx-init.js`（allowEval=false / allowScriptTags=false / selfRequestsOnly=true / historyCacheSize=0）位于 htmx.min.js 之后且 defer 顺序正确；`public/htmx/htmx.min.js` 为 1.9.12 原版（48101 B）
  - 适配器占位 `server/adapters/`（livekit / minio / notification / pda-api 公开入口，不装 SDK）
  - 部署资产（仅生成，不触碰生产）：`Dockerfile`、`docker-compose.yml`、`deploy/nginx/medtech-os-v2.conf`、`deploy/postgres/init-roles.{sh,sql}`、`deploy/backup/backup.sh`
  - CI 十项门禁 `.github/workflows/ci.yml`：typecheck-lint、unit(coverage)、integration（含迁移演练）、depcruise（含 6 条规则负向验证）、line-count、compat（stylelint + doiuse chrome>=109 + es-check + 首屏预算）、e2e（Playwright Chromium）、audit
  - 测试：unit 59 条（覆盖率行 95.6%）、integration 23 条（command / outbox / app / migration-drill）、e2e 1 条（现代 Chromium）
  - 本地实测：`npm run check:all`、`npm test`、`npm run test:coverage`、`npm run test:integration`、`npm run test:e2e`、`npm run db:drill`、`npm run build`、`npm audit --omit=dev`（0 vulnerabilities）全部通过
  - PM 验收修正（同一 PR 追加 commit）：`server/app.ts` 拆分至 108 行（≤150）、`server/server.ts` 拆分至 66 行（≤80）；`scripts/check-lines.mjs` 增加蓝图 §2.2 专属上限检查（`server/app.ts ≤150`、`server/server.ts ≤80`，违反 exit 1）；新增 `server/db/registry.ts`（表/迁移/备份策略 + JSONB 白名单例外，`outbox_events.event_data` 登记）；`server/modules/health/repository.ts` 承载 `SELECT 1`（service 不写 SQL）；`deploy/postgres/init-roles.sh` shebang 改 `#!/bin/ash`（支持 `set -euo pipefail`）

- 2026-12-28 PR #4 `chore/s1-progress-done`（合并 `d7a2b27`，head `bebadfb`，CI run #6/#7 均 `success`）：记录 PR #3 合并与 S1 完成，`main` 更新至 `d7a2b27`
- 2026-12-28 **S2-a auth + rbac + audit 全链路（`feat/s2-auth-rbac`，PR #5，本地十项门禁全部通过 + CI 全绿）**：
  - 迁移 `0002_auth_rbac`（`server/db/migrations/0002_auth_rbac.ts`）：`users` / `roles` / `permissions` / `role_permissions` / `user_roles` / `auth_sessions`（独立关系表：token_hash、过期、IP/UA、轮换、撤销，无整文档缓存）/ `dictionaries` / `site_settings`；空库种子=4 角色 + 18 权限点 + 角色权限映射 + 默认管理员 `USR-0001/admin`（`Medtech#Init2026`，`must_change_password=true`）+ 字典 + 站点设置；`registry.ts` / `S2_TABLES` 同步登记
  - 认证（`server/modules/auth/`）：异步 `crypto.scrypt`（N=2^15, r=8, p=1）+ `timingSafeEqual`（`password.ts`）；会话 Cookie `HttpOnly; Secure; SameSite=Lax; Path=/`（写入与清除属性一致）；`POST /api/v2/auth/{login,logout,change-password,rotate}`、`GET /api/v2/auth/{me,sessions}`、`DELETE /api/v2/auth/sessions/:id`；首次登录强制改密（守卫 403 `AUTH_PASSWORD_CHANGE_REQUIRED`）；登出/改密/轮换使旧 token 立即失效；登录失败锁定 `LoginLockout`（Redis + 进程内降级）；SSR `/login` `/change-password` `/logout` 与首页登录态
  - CSRF（`server/shared/csrf.ts` + `guard.ts`）：Cookie 认证写请求 Origin 严格匹配站点 Host/协议；无 Origin 退回 `X-Requested-With: XMLHttpRequest`；`Origin: null`/非法 Origin 拒绝；认证先于 CSRF（匿名受保护路由 401）；`Referrer-Policy: same-origin` 保证同源写请求携带真实 Origin
  - RBAC（`server/shared/rbac.ts` + `rbac.service.ts`/`rbac.routes.ts`）：权限点目录 18 项（`auth:*`、`users:*`、`roles:*`、`audit:read`、`events:read`、`equipment:*`、`workorder:*`）；路由注册强制声明 `config.permission` + zod schema（`scripts/check-routes.mjs`，已接入 `npm run lint` 与 CI 门禁 1）；`GET /api/v2/{users,users/:id,roles,permissions,audit-logs}`、`PUT /api/v2/users/:id/roles`、`PUT /api/v2/roles/:code/permissions`（写操作全部走 `runCommand` 事务 + 幂等 + 审计 + outbox 同事务）
  - 审计：登录成功/失败/登出/改密/会话轮换与撤销、角色分配、角色权限变更均写 `audit_logs`；口令、scrypt 哈希、会话明文 token 绝不入审计/outbox/幂等结果
  - 限流与 Redis（`server/db/redis.ts`、`server/rate-limit-store.ts`、`server/rate-limit.ts`）：`redis` 6.4.0 懒连接 + 冷却 + 关闭；全局限流 Redis Lua 原子计数 + 进程内固定窗口降级（429 `RATE_LIMITED`）；`REDIS_URL` 未配置或不可达不阻塞启动
  - 幂等指纹：`server/kernel/command.ts` `requestHash` 仅含命令名 + actor + 业务载荷（`userId/roles/roleCode/permissions/sessionId` 等进入 ctx）；登录/改密/轮换命令不启用幂等重放（结果含明文 token，绝不写 `idempotency_keys`）
  - 测试：unit 18 文件 116 条（行覆盖 96.21%，含权限矩阵与路由源一致性、guard、csrf、password、lockout、rbac、redis 适配器、限流 store）；integration 8 文件 47 条（新增 `auth.test.ts` 7、`auth-2.test.ts` 4、`rbac.test.ts` 5、`rbac-matrix.test.ts` 6：真实会话每接口 × 每角色允许/拒绝矩阵、SSE、角色权限实时生效、auditor 可见性）；e2e 2 条（`smoke.spec.ts` + 新增 `auth.spec.ts`：admin 首次登录 → 强制改密 → 首页已登录 → 登出，Cookie 属性与旧 token 失效，测试前后重置默认管理员种子状态）；OpenAPI 快照更新为 S2（`version 0.2.0`）
  - 本地实测：`npm run check:all`（typecheck / lint 含 check-routes 19 条路由 20 个文件 / check:lines 113 文件 / depcruise / check:compat / check:budget 18.4KB）、`node scripts/check-depcruise-negative.mjs`、`npm run build`、`npx tsc -p tsconfig.e2e.json`、`npm test`、`npm run test:coverage`、`npm run db:drill`（含 0002 up/down/up）、`npm run test:integration`（重复运行 2 次均 47/47）、`npm run test:e2e`（2/2）、`npm audit --omit=dev`（0 vulnerabilities）
  - PM 验收补修（同一 PR 追加 commit）：nginx 反代 `proxy_set_header Host $http_host`（保留端口，修复经 8443 访问时 `/logout` `/change-password` 与 API 写请求 403 `AUTH_CSRF_FAILED`）+ `Referrer-Policy` 统一 `same-origin` + 各 location 重复声明 5 项安全头 + 新增 `scripts/check-nginx.mjs` 门禁（接入 `npm run lint` 与 CI 门禁 1）+ 单测 `nginx-config.test.ts` 与 `csrf.test.ts`/`guard.test.ts` 带端口 Host+Origin 回归；`public/css/tokens.css` 补 `.form` / `.button` / `.form-error` / `.inline-form`（44px 触控基线）；`scripts/check-routes.mjs` 覆盖 `withTypeProvider<...>().get(`（扫描 22 条路由，与权限矩阵 22 条一致）；`home.eta` mustChangePassword 分支补登出表单；`docs/PROGRESS.md` 更正 PR #4 合并号 `d7a2b27`（head `bebadfb`）；新增 `public/favicon.svg` 与 `<link rel="icon">`；`toSessionView` 移入 `auth.types.ts`（`service.ts` 378 行）；`auth.test.ts` 补 `expires_at` 过期会话用例；e2e 补 mustChangePassword 首页登出按钮断言；测试：unit 19 文件 122 条、integration 8 文件 48 条、e2e 2 条，`check-routes` 22 条 / `check:lines` 115 文件 / 首屏 18.7KB

- 2026-12-29 PR #5 `feat/s2-auth-rbac`（合并 `9580214`，head `4084cc4`，CI run #52398053501 / #52398042629 八 job 全 `success`）：S2-a auth + rbac + audit 全链路合并进 `main`（含 PM 验收补修 `4084cc4`，PM 复核阻塞项与全部建议项均已修复）；`main` 更新至 `9580214`

- 2026-12-29 **S2-b 审批内核最小样板（`feat/s2-approval-sample`，本地十项门禁全部通过）**：
  - 迁移 `0003_approvals_sample`（`server/db/migrations/0003_approvals_sample.ts`）：4 张关系表 `approval_applications`（公共列 + status + current_node + version + 时间戳）/ `approval_procurement_increase_details`（全部规范列，金额 `NUMERIC(14,2)`、`total_amount = unit_price × quantity` CHECK、无 JSONB）/ `approval_attachments` / `approval_audit_logs`（`(application_id, application_version)` 唯一、驳回必须有意见 CHECK）；状态/节点一致性 CHECK；4 个权限点 `approval:read/create/decide/archive` 与 `role_permissions` 种子（ON CONFLICT DO NOTHING）；`registry.ts`（`TABLES`/`MIGRATIONS`/JSONB 白名单）与 `scripts/migration-drill.ts` 同步登记（0003 up/down/up + app 角色 42501 + 三超时）
  - 声明式定义 `server/modules/approvals/definitions/{workflow,procurement-increase}.ts`：7 状态 `draft→pending_dept→pending_engineering→pending_committee→approved/rejected→archived`，节点角色（科室/工程 admin+engineer、委员会仅 admin）、守卫（申请人不得自审、提交需单价>0 且论证≥10 字、驳回必须有意见）；`procurement_increase` 字段 schema + 字段元数据（标签/必填/选项/inputmode）+ 金额按分计算（拒绝浮点误差与超限）；快捷审批意见模板
  - 模块拆分 `server/modules/approvals/`：`routes.ts`（8 条 API：列表/创建/详情/更新草稿/提交/决策/归档/附件登记+下载）、`pages.ts`（10 条 SSR：列表/新建/创建/详情/编辑/保存/决策页/决策提交/提交/归档）、`service.ts`、`commands.ts`（`ApprovalCommands` 全部走 `runCommand`：事务 + `SELECT ... FOR UPDATE` + `version` 乐观锁 + `idempotency_key` + 审计/outbox 同事务）、`transition.ts`（状态机 `executeTransition` + `approval_audit_logs` 同事务）、`repository.ts`（唯一 SQL 位置）、`view-model.ts`（纯函数：状态/节点/动作/脱敏/时间）、`schema.ts`、`constants.ts`、`types.ts`、`index.ts`
  - 决策接口 `POST /api/v2/approvals/:id/decisions`（带 `Idempotency-Key`，事务内锁行校验节点角色 + 状态机 + 版本，同事务写 `approval_audit_logs`、`audit_logs`、`outbox_events`；同 key 重放返回首次结果 `replayed=true` 且不重复写；同 key 不同载荷/不同用户 409 `IDEMPOTENCY_MISMATCH`；并发双决策仅一个成功，另一个 409 `VERSION_CONFLICT`）；`decisions`/`archive` 响应含 `replayed`，创建/决策返回 `Idempotency-Replayed` 头
  - SSR：模板 `approvals-list/approval-form/approval-detail/approval-decide/not-found.eta`（无内联脚本/样式/hx-on/`hx-vals="js:"`）；`base.eta` 增加审批导航与条件加载 `public/css/approvals.css`（306 行，`tokens.css` 恢复 301 行）；`public/js/app.src.js` 外链增强脚本实现决策页快捷模板点击填入；审批样式触控热区 ≥44px、360/390px 无横向溢出；详情/列表金额与手机号按权限脱敏（仅 `approval:read` 的 viewer/auditor 看到 `¥ ****` 与 `138****8000`，admin/engineer 见明文）
  - 权限矩阵与守卫：`server/shared/rbac.ts` 权限点 18 → 22、`role_perms` 60（admin 22 / auditor 13 / engineer 15 / viewer 10）；`tests/helpers/permission-matrix.ts` 41 条路由（9 API + 10 SSR + 既有 22）；`tests/integration/rbac-matrix.test.ts` 适配审批路由载荷（7/7）
  - 测试：unit 20 文件 133 条（新增 `approvals-definitions.test.ts` 11 条；权限矩阵 41 条、registry 快照、OpenAPI 快照 35 paths 同步更新；行覆盖 96.24%）；integration 9 文件 54 条（新增 `approvals.test.ts` 6 条 + `approvals-fixture.ts`：完整链路/驳回守卫与草稿乐观锁/提交守卫/决策幂等与不重复审计/并发双决策/403/404/400 与脱敏；migration-drill 4/4 含 0003）；e2e 3 条（新增 `approvals.spec.ts`：engineer 发起并提交 → admin 决策页快捷模板同意 → 时间线/状态/脱敏/360-390 无溢出/热区 ≥44px/无内联脚本/CSP 无 unsafe）
  - 本地实测：`npm run check:all`（typecheck / lint 含 check-templates 9 模板 + check-routes 41 条 33 文件 + check-nginx / check:lines 139 文件 / depcruise 82 modules 235 deps / check:compat / check:budget 18.9KB）、`node scripts/check-depcruise-negative.mjs`（6/6）、`npm run build`、`npx tsc -p tsconfig.e2e.json`、`npm test`、`npm run test:coverage`、`npm run db:drill`（0003 up/down/up + 42501 + 三超时 ALL PASSED）、`npm run test:integration`（9 文件 54/54）、`npm run test:e2e`（3/3）、`npm audit --omit=dev`（0 vulnerabilities）
  - PM 只读验收补修（同一 PR 追加 commit）：
    1. 阻塞修复：`procurementIncreaseFormSchema` 接受编辑模式隐藏域 `expectedVersion`（`z.coerce.number().int().min(1).optional()`，保留 `.strict()`），`pages.ts` 编辑 POST 直接使用 `parsed.data.expectedVersion`（缺失仍 400「缺少 expectedVersion」）；新增 `tests/integration/approvals-ssr.test.ts` 覆盖 GET `/approvals/:id/edit` → POST `/approvals/:id` 保存草稿（v1→v2）→ `intent=submit` 保存并提交（v2→v3→v4）→ 详情/API 视图/`approval_audit_logs`/`outbox_events` 时间线一致；`tests/e2e/approvals.spec.ts` 追加真实浏览器编辑草稿 → 保存并提交用例（第 4 条 e2e）
    2. 列表筛选归一化：`schema.ts` `listPageQuerySchema = z.preprocess(dropEmptyListFilters, listApprovalsQuerySchema)` 把空字符串 `type`/`urgency` 归一化为 `undefined`；API `listApprovalsQuerySchema` 保持严格（`/api/v2/approvals?type=` 仍 400）；单测 + 集成测试覆盖 `/approvals?type=&urgency=` 200 HTML
    3. 错误响应 no-store：`pages.ts` 抽出 `viewPage`/`renderError`/`notFoundView` 统一 `Cache-Control: no-store`（400/403/404/422 错误回显与 `notFoundView`），5 处 415 纯文本与 2 处 400 重定向也补 header；`server/error-handler.ts` 与 `server/shared/http.ts` 全局错误/404 响应同样设置 `Cache-Control: no-store`（覆盖全局守卫 403/401 与框架 400）；集成测试覆盖 400/403/404/415/422 响应头
    - 补修后本地实测：`npm run check:all`（check:lines 140 文件 / check-routes 41 条 33 文件 / 模板 9 个 / depcruise 82 modules / 首屏 18.9KB）、`npm test`（20 文件 134 条）、`npm run test:integration`（10 文件 58 条）、`npm run test:e2e`（4/4）、`npm run test:coverage`（行 96.25%）、`npm run build`、`npx tsc -p tsconfig.e2e.json`、`node scripts/check-depcruise-negative.mjs`（6/6）

- 2026-12-29 PR #7 `feat/s2-approval-sample`（合并 `8b76495`，head `abd4c70`，4 commits：`756301c` + `ab14a3c` + `4bfb42a` + `abd4c70`，CI run #52416468768 / #52416586106 八 job 全 `success`）：S2-b 审批内核最小样板合并进 `main`（含 PM 验收补修 `abd4c70`：编辑保存 schema 接受 `expectedVersion`、列表空筛选 `?type=&urgency=` 归一化、SSR/全局错误响应 `Cache-Control: no-store`；补修后单测 20 文件 134 条 / 集成 10 文件 58 条 / e2e 4 条 / 行覆盖 96.25% / 分支覆盖 88.01%）；`main` 更新至 `8b76495`

- 2026-12-29 PR #8 `chore/s2b-progress-done`（合并 `28babb6`，head `cbfe0ab`，CI run #52461484422 / #52461467121 八 job 全 `success`，合并后 main push CI run #52463923519 `success`）：PROGRESS 记录 PR #7 合并（`8b76495`）与 S2-b 完成，`main` 更新至 `28babb6`

- 2026-12-29 **命名规范整改（`chore/naming-standard`，用户拍板）**：
  - 规范：仓库/包/镜像/文档 = `medtech-os-v2`（kebab）；容器 = `medtech-v2-*`；PG 库名/角色/nginx upstream = `medtech_v2*`（snake）；**全仓禁止再出现 Neon 默认库名遗留** 与旧应用容器名（旧应用/迁移容器名统一改为 `medtech-v2-*`）
  - 库名映射：旧 Neon 默认前缀库名 → `medtech_v2*`（主库 `medtech_v2`、测试 `medtech_v2_test`、CI `medtech_v2_ci`、演练 `medtech_v2_drill`、单元占位 `medtech_v2_unit`、预览 `medtech_v2_preview`）；角色 `medtech_v2_owner` / `medtech_v2_app`、upstream `medtech_v2_app` 保持不变
  - 容器名映射：旧应用容器 → `medtech-v2-app`、旧迁移容器 → `medtech-v2-migrate`；`medtech-v2-postgres-dev`→`medtech-v2-postgres`、`medtech-v2-redis-dev`→`medtech-v2-redis`、`medtech-v2-minio-dev`→`medtech-v2-minio`（`docker-compose.yml`）
  - 改动文件：`.github/workflows/ci.yml`（`APP_DB_NAME=medtech_v2_ci`、`DATABASE_URL*` 库名、新增 `npm run check:naming`）、`.env.example`、`docker-compose.yml`、`deploy/postgres/init-roles.{sql,sh}`、`deploy/backup/backup.sh`、`deploy/nginx/medtech-os-v2.conf`（注释 `medtech-v2-app:3000`）、`README.md`、`docs/medtech-os-v2-spec-blueprint.md`（仅命名相关行：新库 `medtech_v2`、新容器 `medtech-v2-app`，旧库表述去掉 Neon 默认库名，其余不动）、`docs/medtech-os-v2-s1-gates.md`（命名说明）、`docs/COLLABORATION.md`（新增 §5.1 命名规范）、`scripts/db-setup-roles.ts`、`scripts/db-prepare-test.ts`、`tests/helpers/integration-env.ts`、`tests/helpers/unit-env.ts`、`tests/unit/env.test.ts`、`package.json`（新增 `check:naming` 并接入 `lint`）
  - 新增门禁 `scripts/check-naming.mjs`（`npm run check:naming`，接入 `npm run lint` 与 CI 门禁 1）：全仓禁止 Neon 默认库名遗留与旧应用容器名；`docker-compose.yml` 容器名必须 `medtech-v2-*` 且含 `medtech-v2-app`/`medtech-v2-migrate`/`medtech-v2-postgres`/`medtech-v2-redis`、`POSTGRES_DB` 默认 `medtech_v2`；CI `APP_DB_NAME=medtech_v2_ci`；关键文件库名默认值 `medtech_v2*`
  - 未改业务代码/测试逻辑（`tests/unit/nginx-config.test.ts`、`scripts/check-nginx.mjs`、`tests/integration/app.test.ts` 经核对无旧命名引用，无需改动）
  - 本地实测：`npm run check:all`（typecheck / lint 含 check-naming 166 文件 / check:lines 141 文件 / check-routes 41 条 33 文件 / depcruise 82 modules / check:compat / check:budget 18.9KB）、`npm test`（20 文件 134 条）、`npm run test:coverage`、`npm run db:drill`（`medtech_v2_test` 上 0001–0003 up/down/up + app 角色 42501 + 三超时 ALL PASSED）、`npx tsx scripts/db-prepare-test.ts`、`npm run test:integration`、`npm run test:e2e`（4/4）、`npm run build`、`npx tsc -p tsconfig.e2e.json`、`npm audit --omit=dev`（0 vulnerabilities）；本地测试库已由旧名重命名为 `medtech_v2_test` / `medtech_v2_preview`

## 进行中

- S2 规范样板模块已完成：S2-a 已合并（PR #5 `9580214`），S2-b 已合并（PR #7 `8b76495`）；命名规范整改分支 `chore/naming-standard` 本地门禁全部通过，待开 PR 复核；下一阶段 S3 P0 模块（master-data、equipment、workorders、approvals 6 类铺开/notices、attachments）待用户/PM 启动

## 遗留问题

- GitHub 私有仓库套餐若不支持 branch protection：需升级 Pro 或在 PM 流程人工执行“禁止直推 main + PR + CI 全绿”
- 本机 `gh` CLI 未安装（用 git + GitHub API/HTTPS 凭据）
- S1 遗留（非阻塞）：Redis/MinIO/LiveKit 仅环境变量占位与适配器接口（S2-a 已接入 Redis 限流/登录锁定与进程内降级）；EventBus 多实例 PG LISTEN/NOTIFY 仅预留；真实 Chrome 109 真机验收与 Win7 终端准备留 S6；`stylelint@18.3.0` 要求 Node ^24.15（本机 v24.14.1 实测可运行，仅安装 EBADENGINE 警告）；nginx 静态资源指纹（immutable）留 S2/S4 接入
- S2-a 遗留（非阻塞）：`LoginLockout` Redis 路径为读改写（单实例内足够；多实例并发计数存在极小误差，后续可改 Lua 原子）；`server/modules/auth/service.ts` 378 行（≤400，S2-b 扩展前仍建议按会话/密码再拆）；e2e 仅在 Playwright Chromium（`http://127.0.0.1`）验证 Secure Cookie 回传，真实 Chrome 109 真机留 S6；`scripts/migration-drill.ts` 会重建测试库，CI 顺序已保证 `db:drill` 后重跑 `db-prepare-test.ts`
- `deploy/` 资产需用户本人审阅后按部署机实际路径/证书/口令替换占位符；AI 会话不操作生产

## 下一步

1. S2-a（`feat/s2-auth-rbac`，PR #5）：已合并 `9580214`（auth + rbac + audit 全链路，见上）
2. S2-b（`feat/s2-approval-sample`，PR #7）：已合并 `8b76495`（head `abd4c70`，`procurement_increase` 审批样板全链路，见上）
3. 命名规范整改（`chore/naming-standard`）：已完成并待开 PR（移除 Neon 默认库名遗留，库名 `medtech_v2*`、容器名 `medtech-v2-*`，新增 `check:naming` 门禁，见上）
4. 下一阶段 S3 P0 模块（蓝图 §5：master-data、equipment、workorders、approvals 6 类铺开/notices、attachments）：待用户/PM 启动
5. 用户本人按 `README.md` / `deploy/` 步骤准备部署机（不向 AI 提供生产密钥）

## PR 记录

| PR | 分支 | 阶段 | 状态 | 日期 | 摘要 |
|---|---|---|---|---|---|
| #1 | docs/close-s1-gates | S0/S1 前置 | 已合并（190d601） | 2026-12-28 | 蓝图第 17 条 + 协作约定 + S1 门禁 + PROGRESS + .gitignore/.env.example（6 文件） |
| #2 | chore/pre-push-hook | chore | 已合并（7a8e62c） | 2026-12-28 | `.githooks/pre-push` 防直推 main + `.gitattributes` LF + COLLABORATION 启用命令与部署边界 |
| #3 | feat/s1-scaffold | S1 | 已合并（bb405dc） | 2026-12-28 | S1 工程骨架：Fastify + kernel 骨架 + 迁移/角色演练 + htmx/CSP + CI 十项门禁 + 部署资产（含 PM 验收修正 `f9912fc`：app.ts 108 行 / server.ts 66 行 / 专属行数门禁 / registry.ts / health repository / init-roles.sh `#!/bin/ash`） |
| #4 | chore/s1-progress-done | chore | 已合并（d7a2b27，head `bebadfb`） | 2026-12-28 | 记录 PR #3 合并与 S1 完成（PROGRESS 小 PR，CI run #6/#7 success） |
| #5 | feat/s2-auth-rbac | S2-a | 已合并（9580214，head `4084cc4`） | 2026-12-29 | auth + rbac + audit 全链路：0002 迁移与种子、scrypt + timingSafeEqual、auth_sessions 会话 Cookie/轮换/撤销、Origin + X-Requested-With CSRF、权限点 RBAC + 每接口×每角色矩阵、check-routes lint、审计同事务、Redis 限流/登录锁定 + 进程内降级、OpenAPI 快照、e2e 登录改密登出；PM 验收补修（`4084cc4`）：nginx `$http_host` + 安全头（`check-nginx` 门禁）、表单/按钮样式、check-routes 覆盖 `withTypeProvider`（22 条）、mustChangePassword 首页登出、PROGRESS 更正、favicon、会话过期测试；CI run #52398053501 / #52398042629 八 job 全 `success` |
| #6 | chore/s2a-progress-done | chore | 已合并（3edf55b，head `85f9cc1`） | 2026-12-29 | PROGRESS 记录 PR #5 合并（`9580214`）与 S2-b 进行中（`main` 更新至 `3edf55b`） |
| #7 | feat/s2-approval-sample | S2-b | 已合并（8b76495，head `abd4c70`） | 2026-12-29 | 审批内核最小样板：0003 迁移 4 张关系表（无 JSONB）+ 4 权限点种子、`procurement_increase` 声明式定义与 7 状态状态机、8 API + 10 SSR（列表/新建/详情/决策页/时间线/归档/附件）、`runCommand` 行锁+版本+幂等+审计/outbox 同事务、脱敏、`approvals.css` 手机端 360/390 热区 ≥44px、权限矩阵 41 条、单测 134 + 集成 58 + e2e 4；CI run #52416468768 / #52416586106 八 job 全 `success`；PM 只读验收补修：编辑保存 schema 接受 `expectedVersion` + 集成/e2e 覆盖、SSR 列表空筛选 `?type=&urgency=` 归一化 200、SSR/全局错误响应统一 `Cache-Control: no-store`（400/403/404/415/422） |
| #8 | chore/s2b-progress-done | chore | 已合并（28babb6，head `cbfe0ab`） | 2026-12-29 | PROGRESS 记录 PR #7 合并（`8b76495`）与 S2-b 完成（CI run #52461484422 / #52461467121 八 job 全 `success`，合并后 main CI run #52463923519 `success`） |
| #9 | chore/naming-standard | chore | 已开，待复核 | 2026-12-29 | 命名规范整改：移除全仓 Neon 默认库名遗留（库名统一 `medtech_v2*`：主库 `medtech_v2` / 测试 `medtech_v2_test` / CI `medtech_v2_ci` / 演练 `medtech_v2_drill` / 单元占位 `medtech_v2_unit` / 预览 `medtech_v2_preview`）；容器名统一 `medtech-v2-*`（`medtech-v2-app`/`medtech-v2-migrate`/`medtech-v2-postgres`/`medtech-v2-redis`/`medtech-v2-minio`）；新增 `scripts/check-naming.mjs` 门禁（接入 `lint` 与 CI 门禁 1）；蓝图仅改命名相关行；不改业务代码/测试逻辑 |
