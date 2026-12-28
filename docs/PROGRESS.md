# MEDTECH OS v2 进度（共享记忆）

> 每合并一个 PR 更新一行。新会话先读本文件与 `docs/COLLABORATION.md`。
> 最后更新：2026-12-29

## 当前阶段

- **S1 工程骨架**：已完成（PR #3 合并 `bb405dc`）；**S2-a auth + rbac + audit**：已完成并合并（PR #5 合并 `9580214`）；**S2-b 审批规范样板**：进行中（分支 `feat/s2-approval-sample`，独立 worktree `F:\Medtech OS\medtech-os-v2-s2b`，基于 `main` `9580214`）
- `main` 已含 PR #1（`190d601`）、PR #2（`7a8e62c`，pre-push 防直推护栏）、PR #3（`bb405dc`，S1 工程骨架）、PR #4（合并 `d7a2b27`，head `bebadfb`，PROGRESS 记录 S1 完成）与 PR #5（合并 `9580214`，S2-a auth + rbac + audit）；`main` 当前 `9580214`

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

## 进行中

- **S2-b 审批规范样板**（分支 `feat/s2-approval-sample`，独立 worktree `F:\Medtech OS\medtech-os-v2-s2b`，基于 `main` `9580214`）：1 类审批（建议 `procurement_increase`）声明式定义 → 通用 renderer → 命令 → 行锁/版本/幂等 → 审计/outbox → SSR 表单/时间线/手机端；由新开发会话负责，本仓库 `F:\Medtech OS\medtech-os-v2` 仅维护 PROGRESS/协作记录，避免冲突

## 遗留问题

- GitHub 私有仓库套餐若不支持 branch protection：需升级 Pro 或在 PM 流程人工执行“禁止直推 main + PR + CI 全绿”
- 本机 `gh` CLI 未安装（用 git + GitHub API/HTTPS 凭据）
- S1 遗留（非阻塞）：Redis/MinIO/LiveKit 仅环境变量占位与适配器接口（S2-a 已接入 Redis 限流/登录锁定与进程内降级）；EventBus 多实例 PG LISTEN/NOTIFY 仅预留；真实 Chrome 109 真机验收与 Win7 终端准备留 S6；`stylelint@18.3.0` 要求 Node ^24.15（本机 v24.14.1 实测可运行，仅安装 EBADENGINE 警告）；nginx 静态资源指纹（immutable）留 S2/S4 接入
- S2-a 遗留（非阻塞）：`LoginLockout` Redis 路径为读改写（单实例内足够；多实例并发计数存在极小误差，后续可改 Lua 原子）；`server/modules/auth/service.ts` 378 行（≤400，S2-b 扩展前仍建议按会话/密码再拆）；e2e 仅在 Playwright Chromium（`http://127.0.0.1`）验证 Secure Cookie 回传，真实 Chrome 109 真机留 S6；`scripts/migration-drill.ts` 会重建测试库，CI 顺序已保证 `db:drill` 后重跑 `db-prepare-test.ts`
- `deploy/` 资产需用户本人审阅后按部署机实际路径/证书/口令替换占位符；AI 会话不操作生产

## 下一步

1. S2-a（`feat/s2-auth-rbac`，PR #5）：已合并 `9580214`（auth + rbac + audit 全链路，见上）
2. S2-b（`feat/s2-approval-sample`，worktree `F:\Medtech OS\medtech-os-v2-s2b`）：1 类审批（建议 `procurement_increase`）声明式定义 → 通用 renderer → 命令（行锁/版本/幂等）→ 审计/outbox → SSR 表单/时间线/手机端，作为后续模块模板；进行中，由新开发会话负责
3. 用户本人按 `README.md` / `deploy/` 步骤准备部署机（不向 AI 提供生产密钥）

## PR 记录

| PR | 分支 | 阶段 | 状态 | 日期 | 摘要 |
|---|---|---|---|---|---|
| #1 | docs/close-s1-gates | S0/S1 前置 | 已合并（190d601） | 2026-12-28 | 蓝图第 17 条 + 协作约定 + S1 门禁 + PROGRESS + .gitignore/.env.example（6 文件） |
| #2 | chore/pre-push-hook | chore | 已合并（7a8e62c） | 2026-12-28 | `.githooks/pre-push` 防直推 main + `.gitattributes` LF + COLLABORATION 启用命令与部署边界 |
| #3 | feat/s1-scaffold | S1 | 已合并（bb405dc） | 2026-12-28 | S1 工程骨架：Fastify + kernel 骨架 + 迁移/角色演练 + htmx/CSP + CI 十项门禁 + 部署资产（含 PM 验收修正 `f9912fc`：app.ts 108 行 / server.ts 66 行 / 专属行数门禁 / registry.ts / health repository / init-roles.sh `#!/bin/ash`） |
| #4 | chore/s1-progress-done | chore | 已合并（d7a2b27，head `bebadfb`） | 2026-12-28 | 记录 PR #3 合并与 S1 完成（PROGRESS 小 PR，CI run #6/#7 success） |
| #5 | feat/s2-auth-rbac | S2-a | 已合并（9580214，head `4084cc4`） | 2026-12-29 | auth + rbac + audit 全链路：0002 迁移与种子、scrypt + timingSafeEqual、auth_sessions 会话 Cookie/轮换/撤销、Origin + X-Requested-With CSRF、权限点 RBAC + 每接口×每角色矩阵、check-routes lint、审计同事务、Redis 限流/登录锁定 + 进程内降级、OpenAPI 快照、e2e 登录改密登出；PM 验收补修（`4084cc4`）：nginx `$http_host` + 安全头（`check-nginx` 门禁）、表单/按钮样式、check-routes 覆盖 `withTypeProvider`（22 条）、mustChangePassword 首页登出、PROGRESS 更正、favicon、会话过期测试；CI run #52398053501 / #52398042629 八 job 全 `success` |
