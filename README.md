# MEDTECH OS v2

医院医工业务系统 v2（S1 工程骨架）。技术栈锁定：**Node 24 LTS · Fastify 5.12.10 · TypeScript 5.9 · zod 4.6.7 + @fastify/type-provider-zod · pg 8.23.1（手写 Repository）· node-pg-migrate 9.0.1 · Eta 4.6.2 + @fastify/view · htmx 1.9.12（锁 1.9.x）· pino 10.4.0 · Vitest 5.1.2 · Playwright 1.66.1**。
不使用 Tailwind、SPA 框架、ORM、自建 WS hub。

> 必读文档：`docs/medtech-os-v2-spec-blueprint.md`（蓝图宪法，只读）、`docs/medtech-os-v2-s1-gates.md`（3 个风险门禁细则）、`docs/COLLABORATION.md`（分支/协作/部署边界）、`docs/PROGRESS.md`（共享进度）。

## S1 范围（已完成）

- Fastify 应用骨架：统一成功/失败响应包、错误模型、zod 环境变量校验、pino 结构化日志（redact 敏感字段）
- 安全响应头：CSP（无 `unsafe-inline` / `unsafe-eval`）、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy`、`Permissions-Policy`；生产环境 HSTS
- 业务内核骨架 `server/kernel/`：
  - `state-machine.ts`：显式状态机（`executeTransition` / `canExecute` / `availableActions`，角色 + 守卫 + 副作用）
  - `command.ts`：命令处理器（PG 事务、`SELECT … FOR UPDATE`、`version` 乐观锁、`idempotency_keys` 幂等、`audit_logs` / `outbox_events` 同事务写入）
  - `event-bus.ts`：SSE 事件总线（事件仅 `{entity,id,version,type}`，连接上限，`Last-Event-ID` 补发，PG LISTEN/NOTIFY 接口预留）
  - `outbox-worker.ts`：outbox 投递（PG advisory lock 选主、`FOR UPDATE SKIP LOCKED` 领取、指数退避重试、死信、`stop()` drain）
- 数据库：`server/db/pool.ts`（仅 app 角色，会话级三个超时：`statement_timeout=10s` / `idle_in_transaction_session_timeout=30s` / `lock_timeout=3s`）；单一登记表 `server/db/registry.ts`（蓝图 §2.3 第 8 条：登记表/迁移/备份策略 + JSONB 白名单例外，`outbox_events.event_data` 登记为投递信封、永不查询）；迁移 `server/db/migrations/0001_init_core.ts`（`schema_versions`、`idempotency_keys`、`outbox_events`、`audit_logs`）；SQL 只出现在 `repository.ts`（`server/modules/health/repository.ts` 为 `SELECT 1` 的唯一位置）
- 路由（S1 仅 3 条）：`GET /`（SSR 首页）、`GET /api/health`（含 DB `SELECT 1`）、`GET /api/v2/events`（SSE，Cookie 占位鉴权 + 心跳 + `Last-Event-ID`）；OpenAPI 3.1 文档 `/api/v2/docs`、`/api/v2/docs/json`
- 前端：Eta 模板（`server/views/layouts/base.eta`、`pages/home.eta`）、原生 CSS 令牌 `public/css/tokens.css`、htmx 1.9.12 原版 `public/htmx/htmx.min.js`、外链初始化 `public/js/htmx-init.js`（`allowEval=false` / `allowScriptTags=false` / `selfRequestsOnly=true` / `historyCacheSize=0`）、极简增强脚本 `public/js/app.js`（esbuild target chrome109）
- 适配器占位 `server/adapters/`（livekit / minio / notification / pda-api）：仅公开入口，S1 不安装 SDK
- 部署资产（仅生成，不触碰生产）：`Dockerfile`、`docker-compose.yml`、`deploy/nginx/medtech-os-v2.conf`、`deploy/postgres/init-roles.sh` / `init-roles.sql`、`deploy/backup/backup.sh`
- CI 十项门禁：`.github/workflows/ci.yml`（无 secrets）

## 快速开始（本地）

```powershell
# Node 24 LTS；依赖锁定 package-lock.json
npm ci

# 复制环境变量占位符并按需填写（.env 已被 .gitignore 忽略，绝不入库）
Copy-Item .env.example .env

# 本地起临时 PostgreSQL（示例端口 55432，避免与本机 5432 冲突）
docker run -d --name medtech-v2-pg-test -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:18-alpine

# 建角色/库（owner + app）并跑迁移
$env:DATABASE_URL_ADMIN = 'postgres://postgres:postgres@localhost:55432/postgres'
$env:APP_DB_NAME = 'medtech_v2_test'
$env:OWNER_PASSWORD = 'owner_local_dev'
$env:APP_PASSWORD = 'app_local_dev'
npx tsx scripts/db-prepare-test.ts

# 启动开发服务（http://127.0.0.1:3000）
$env:DATABASE_URL = 'postgres://medtech_v2_app:app_local_dev@localhost:55432/medtech_v2_test'
npm run dev
```

构建与运行：

```powershell
npm run build      # tsc -p tsconfig.build.json + copy-views + build-js（public/js/app.js）
npm start          # node dist/server/main.js
```

## 数据库角色与迁移（s1-gates §2）

- **`medtech_v2_owner`**：拥有库/schema，仅用于迁移/DDL（`npm run migrate:up` / `migrate:down`，读取 `DATABASE_URL_OWNER`）。
- **`medtech_v2_app`**：应用运行期唯一连接角色（`DATABASE_URL`），`NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`，仅授予 `SELECT/INSERT/UPDATE/DELETE`（表）+ `USAGE/SELECT`（序列）+ schema `USAGE`；不授予 DDL / owner；角色级超时 `statement_timeout=10s`、`idle_in_transaction_session_timeout=30s`、`lock_timeout=3s`。
- 应用启动/运行期不 import 迁移模块（`server/app.ts`、`server/server.ts`、`server/db/pool.ts` 均不引用 `node-pg-migrate` / `db/migrations`）。
- 迁移命令（`DATABASE_URL` 指向 owner 连接）。本地开发（有源码与 tsx）用 `npm run migrate:up`（`-m server/db/migrations -j ts`）：

```powershell
$env:DATABASE_URL = 'postgres://medtech_v2_owner:owner_local_dev@localhost:55432/medtech_v2_test'
npm run migrate:up
npm run migrate:down
npm run migrate:up
```

- 容器 / compose 迁移：runtime 镜像只保留 `dist/`（`npm run build` 已由 tsc 输出 `dist/server/db/migrations/*.js`），不含 `server/` 源码与 tsx，因此 `docker-compose.yml` 的 `migrate` 服务使用编译后的 js 迁移：

```powershell
docker compose --profile migrate run --rm migrate
# 等价命令：node node_modules/.bin/node-pg-migrate up -m dist/server/db/migrations -j js -t pgmigrations --ignore-pattern ".*\.map$"
```

  > 说明：`tsconfig.build.json` 开启 `sourceMap`，`dist/server/db/migrations/` 下除 `*.js` 外还有 `*.js.map`；node-pg-migrate 9 会把目录内非隐藏文件按扩展名分派加载器，`.map` 会触发 `ERR_UNKNOWN_FILE_EXTENSION`，因此必须带 `--ignore-pattern ".*\.map$"` 跳过。

- 完整演练（owner up→down→up + app 冒烟 + DDL 42501 + 超时断言）：

```powershell
$env:DATABASE_URL_ADMIN = 'postgres://postgres:postgres@localhost:55432/postgres'
$env:APP_DB_NAME = 'medtech_v2_drill'
$env:DATABASE_URL_OWNER = 'postgres://medtech_v2_owner:owner_local_dev@localhost:55432/medtech_v2_drill'
$env:DATABASE_URL_APP = 'postgres://medtech_v2_app:app_local_dev@localhost:55432/medtech_v2_drill'
npm run db:drill
```

## 门禁与测试（对应蓝图 §2.6 十项）

| # | 门禁 | 本地命令 | CI job |
|---|---|---|---|
| 1 | 类型 + Lint + 模板禁用清单 | `npm run typecheck`、`npm run lint`、`npm run check:templates` | `typecheck-lint` |
| 2 | 单测 + 覆盖率（行 ≥70%，核心模块 ≥85%） | `npm run test:coverage` | `unit` |
| 3 | 集成测试（真实 PG 18，app 角色） | `npm run test:integration`（需 `DATABASE_URL` / `DATABASE_URL_OWNER` / `DATABASE_URL_ADMIN`） | `integration` |
| 4 | 迁移/角色演练 | `npm run db:drill`（CI 同时跑 `tests/integration/migration-drill.test.ts`） | `integration` |
| 5 | 业务规则矩阵 + OpenAPI 快照 | `npm test`（`tests/unit/state-machine.test.ts`、`openapi-contract.test.ts`、`tests/fixtures/openapi-s1.snapshot.json`） | `unit` |
| 6 | 依赖边界 | `npm run depcruise`、`node scripts/check-depcruise-negative.mjs` | `depcruise` |
| 7 | 行数门禁（≤400，硬上限 600；专属上限 `server/app.ts` ≤150、`server/server.ts` ≤80；迁移/定义豁免） | `npm run check:lines` | `line-count` |
| 8 | 兼容门禁 + 首屏预算 | `npm run check:compat`、`npm run check:budget`（需 `HOME_URL` 或 `DATABASE_URL` 自动起服务） | `compat` |
| 9 | e2e（Playwright Chromium） | `npm run test:e2e`（先 `npx playwright install chromium`） | `e2e` |
| 10 | 依赖安全 | `npm audit --omit=dev` | `audit` |

`npm run check:all` = typecheck + lint（含模板检查）+ check:lines + depcruise + check:compat + check:budget（需 `DATABASE_URL`）。

### 依赖边界（6 条 forbidden 规则）

`.dependency-cruiser.cjs` 实现 `docs/medtech-os-v2-s1-gates.md` §1 的 6 条规则：
`no-server-to-frontend`、`no-cross-module-internal`、`no-routes-to-db`、`no-module-to-external-sdk`、`no-business-to-adapter-internal`、`no-kernel-to-modules`（另含 `no-migrations-in-runtime`、`no-circular`）。
负向验证脚本 `scripts/check-depcruise-negative.mjs` 会为每条规则生成临时违规夹具、运行 depcruise 断言 exit≠0 且输出命中对应规则 ID，随后删除夹具；CI 的 `depcruise` job 每次都会执行。

### htmx 1.9.12 与 CSP

- `public/htmx/htmx.min.js` 为 npm `htmx.org@1.9.12` 原版拷贝（48,101 B，SHA256 `449317ADE7881E949510DB614991E195C3A099C4C791C24DACEC55F9F4A2A452`），未改源码。
- 外链 `public/js/htmx-init.js` 在 `htmx.min.js` 之后、`defer` 顺序加载（`base.eta`：htmx.min.js → htmx-init.js → app.js）；设置 `allowEval=false`、`allowScriptTags=false`、`selfRequestsOnly=true`、`historyCacheSize=0`、`includeIndicatorStyles=false`。
- 模板扫描（`scripts/check-templates.mjs`）：禁止内联 `<script>`（无 src）、`hx-on:*`、`hx-vals="js:..."`、内联 `style=""`、内联事件处理器，以及模板内复杂逻辑（`switch`、`new Date`、`Date.now`、权限判断、金额/状态比较、`.map/.filter/.reduce` 业务计算）。
- CSP 响应头由 `@fastify/helmet` 输出，不含 `unsafe-inline`/`unsafe-eval`（集成测试与 e2e 断言）。
- 真实 Chrome 109 真机手工验收（Win7 离线包）留给 S6；Playwright 使用现代 Chromium 做回归。

### SSE 与降级

- `GET /api/v2/events`：`text/event-stream`；S1 Cookie 鉴权为占位（存在 `session=` Cookie 即通过，S2 接入 `auth_sessions` 校验）。
- 事件载荷仅 `{entity,id,version,type}`（`sanitizeEvent` 强制），不推敏感明文；15s 心跳；支持 `Last-Event-ID` 补发；连接数上限 `SSE_MAX_CONNECTIONS`（默认 400，超限返回 `event: error` + `RATE_LIMITED`）；响应头 `X-Accel-Buffering: no`，nginx 侧 `/api/v2/events` 关闭 `proxy_buffering`/`proxy_cache` 并设 `proxy_read_timeout 1h`。
- 多实例 PG `LISTEN/NOTIFY` 扇出接口已在 `EventBus.pgListener` 预留（S1 为进程内广播）。
- 前端断线自动重连由 EventSource 负责；失败降级 5–8s 轮询留给 S5 议价房间/前端基线实现。

## 部署资产与边界（docs/COLLABORATION.md §3.1）

- 仓库只包含 `Dockerfile`、`docker-compose.yml`、`deploy/nginx/medtech-os-v2.conf`、`deploy/postgres/init-roles.{sh,sql}`、`deploy/backup/backup.sh` 等**部署资产**（占位符，无真实密钥）。
- **AI 会话不登录生产服务器、不执行生产 docker/nginx 操作、不读取或索取生产密钥/真实 `.env`**；生产部署与切流由用户本人按步骤执行。
- `Dockerfile`：Node 24 alpine 多阶段，运行期非 root（`node` 用户）、无运行期写盘（兼容 `read_only: true`）、healthcheck 用 Node 内置 `fetch`；`docker-compose.yml` 中 app 容器 `read_only: true`、`cap_drop: ALL`、`no-new-privileges`、`pids_limit: 512`、`mem_limit: 2g`、json-file 50m×5。
- 备份：`deploy/backup/backup.sh` 占位（`pg_dump` + MinIO `mc mirror`，保留 30 天；凭据只从部署机环境变量读取）。

## 目录结构

```
server/
  app.ts / server.ts / main.ts     # Fastify 组装 / 启动 / 入口
  config/                          # env.ts（zod 校验）、constants.ts
  kernel/                          # state-machine / command / event-bus / outbox-worker
  shared/                          # errors / response / logger / pii / rbac / pagination / hash / http / types
  modules/                         # health、home、events（S1 仅骨架）
  adapters/                        # livekit / minio / notification / pda-api 公开入口占位
  views/                           # Eta 模板 layouts/ pages/
  db/                              # pool.ts、migrations/
public/                            # css/ htmx/ js/
scripts/                           # 门禁与运维脚本（行数/模板/兼容/预算/演练/depcruise 负向）
tests/                             # unit/ integration/ e2e/ helpers/ fixtures/
deploy/                            # nginx / postgres 角色初始化 / 备份（资产占位）
.github/workflows/ci.yml           # CI 十项门禁
docs/                              # 蓝图、s1-gates、COLLABORATION、PROGRESS
```

## S1 边界与已知事项

- S1 不实现业务模块（auth/RBAC 表、审批、设备、工单等从 S2 开始）；SSE 鉴权为 Cookie 占位。
- Redis / MinIO / LiveKit 仅环境变量占位与适配器接口形状，未接入 SDK。
- `stylelint@18.3.0` 声明要求 Node `^24.15`（本机实测 v24.14.1 可正常运行，仅安装时有 EBADENGINE 警告）；CI 使用 Node 24 最新版。
- 迁移 CLI 读取环境变量 `DATABASE_URL`（不自动加载 `.env`，未引入 dotenv 依赖）；请通过 shell/部署机环境注入。
- 兼容门禁当前覆盖 `public/css` 与 `public/js` 增强脚本（ES2019）；真实 Chrome 109 真机验收留 S6。
