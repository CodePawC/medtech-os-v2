# MEDTECH OS v2 进度（共享记忆）

> 每合并一个 PR 更新一行。新会话先读本文件与 `docs/COLLABORATION.md`。
> 最后更新：2026-12-28

## 当前阶段

- **S1 工程骨架**：已完成（PR #3 合并 `bb405dc`）
- `main` 已含 PR #1（`190d601`）、PR #2（`7a8e62c`，pre-push 防直推护栏）与 PR #3（`bb405dc`，S1 工程骨架）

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

## 进行中

- **S2 规范样板模块**（分支 `feat/s2-auth-rbac`）：auth + rbac + audit 全链路（`auth_sessions` 关系表、scrypt + `timingSafeEqual`、Cookie `HttpOnly; Secure; SameSite=Lax`、Origin + `X-Requested-With` CSRF、RBAC 权限点、审计、登录失败锁定）；随后 `feat/s2-approval-sample`：1 类审批声明式定义 → renderer → 命令 → 行锁/版本/幂等 → 审计/outbox → SSR 表单/时间线/手机端

## 遗留问题

- GitHub 私有仓库套餐若不支持 branch protection：需升级 Pro 或在 PM 流程人工执行“禁止直推 main + PR + CI 全绿”
- 本机 `gh` CLI 未安装（用 git + GitHub API/HTTPS 凭据）
- S1 遗留（非阻塞）：SSE 鉴权为 Cookie 占位（S2 接 `auth_sessions`）；Redis/MinIO/LiveKit 仅环境变量占位与适配器接口；EventBus 多实例 PG LISTEN/NOTIFY 仅预留；真实 Chrome 109 真机验收与 Win7 终端准备留 S6；`stylelint@18.3.0` 要求 Node ^24.15（本机 v24.14.1 实测可运行，仅安装 EBADENGINE 警告）；nginx 静态资源指纹（immutable）留 S2/S4 接入
- `deploy/` 资产需用户本人审阅后按部署机实际路径/证书/口令替换占位符；AI 会话不操作生产

## 下一步

1. S2-a（`feat/s2-auth-rbac`）：auth + rbac + audit 全链路——迁移 `auth_sessions` / `users` / `roles` / `permissions` / `role_permissions` / `user_roles` 等关系表；异步 `crypto.scrypt`（N=2^15, r=8, p=1）+ `timingSafeEqual`；会话 Cookie `HttpOnly; Secure; SameSite=Lax` + 轮换/登出失效；Origin 严格匹配 + 无 Origin 退回 `X-Requested-With` 的 CSRF；RBAC 权限点注解 + 每接口 × 每角色允许/拒绝矩阵单测；登录失败锁定（Redis + 进程内降级）；审计同事务
2. S2-b（`feat/s2-approval-sample`）：1 类审批（建议 `procurement_increase`）声明式定义 → 通用 renderer → 命令（行锁/版本/幂等）→ 审计/outbox → SSR 表单/时间线/手机端，作为后续模块模板
3. 用户本人按 `README.md` / `deploy/` 步骤准备部署机（不向 AI 提供生产密钥）

## PR 记录

| PR | 分支 | 阶段 | 状态 | 日期 | 摘要 |
|---|---|---|---|---|---|
| #1 | docs/close-s1-gates | S0/S1 前置 | 已合并（190d601） | 2026-12-28 | 蓝图第 17 条 + 协作约定 + S1 门禁 + PROGRESS + .gitignore/.env.example（6 文件） |
| #2 | chore/pre-push-hook | chore | 已合并（7a8e62c） | 2026-12-28 | `.githooks/pre-push` 防直推 main + `.gitattributes` LF + COLLABORATION 启用命令与部署边界 |
| #3 | feat/s1-scaffold | S1 | 已合并（bb405dc） | 2026-12-28 | S1 工程骨架：Fastify + kernel 骨架 + 迁移/角色演练 + htmx/CSP + CI 十项门禁 + 部署资产（含 PM 验收修正 `f9912fc`：app.ts 108 行 / server.ts 66 行 / 专属行数门禁 / registry.ts / health repository / init-roles.sh `#!/bin/ash`） |
