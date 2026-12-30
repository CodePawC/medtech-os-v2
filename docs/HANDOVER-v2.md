# MEDTECH OS v2 移交说明（HANDOVER）

> 最后更新：2026-12-31 ｜ 适用版本：`main` `a10a02f`（S6 收尾：S5 P1 七模块 + 独立 MinIO + 每日备份上线，PR #39/#41/#42/#43 已合并部署）
> 本文是 v2 的交接索引：架构、迁移与模块对应、部署位置、回滚、验收、已知遗留、文档索引。细节以 `docs/PROGRESS.md` 与蓝图 `docs/medtech-os-v2-spec-blueprint.md` 为准。

## 1. 架构（路线 A：业务逻辑是核心资产，界面与适配器可替换）

- **技术栈**：Fastify 5 + TypeScript 5.9 + zod 4 + `@fastify/type-provider-zod`；手写 Repository（`pg` 8）+ `node-pg-migrate` 9；pino；Eta 4 SSR 模板 + htmx 1.9.12（外链 `public/js/htmx-init.js`，`allowEval=false`）；原生 CSS（`tokens.css` 设计令牌 + 模块特化 CSS）；Vitest 5 + Playwright 1.66；Node 24。
- **内核 `server/kernel/`**：显式状态机、命令处理器（`runCommand`：单事务 + `SELECT … FOR UPDATE` 行锁 + `version` 乐观锁 + 幂等键重放 + 审计 `audit_logs` + `outbox_events` 同事务）、EventBus（SSE 四字段事件/连接上限/Last-Event-ID/PG LISTEN 预留）、OutboxWorker（advisory lock 选主、SKIP LOCKED、退避重试、死信、drain）。
- **模块 `server/modules/<name>/`**：每个业务模块自带 `routes-*.ts`（API）、`pages-*.ts` + `page-service*.ts` + `page-model*.ts`（SSR）、`commands*.ts`（命令，全部走 `runCommand`）、`repository*.ts`（唯一 SQL 位置，routes 禁止 import `pg`/repository）、`schema*.ts`（zod 契约）、`calc.ts`/`view-model.ts`（纯函数）、`constants.ts`、`index.ts`（注册入口）。
- **共享层 `server/shared/`**：`rbac.ts`（权限目录与 `ROLE_CATALOG` 四角色 admin/auditor/engineer/viewer）、`errors.ts`（错误码）、`guard.ts`（认证/权限/CSRF 守卫，SSR 未登录 302 `/login?next=…` + `Cache-Control: no-store`）、`csrf.ts`、`http.ts`（统一响应包）。
- **适配器 `server/adapters/`**：`livekit`/`minio`/`notification`/`pda-api` 公开入口（占位接口，不装 SDK；MinIO 适配器为原生 SigV4，未配置时降级 503 `STORAGE_UNAVAILABLE`）。
- **前端 `server/views/` + `public/`**：Eta 模板（无内联脚本/样式/`hx-on`/`hx-vals="js:"`，`scripts/check-templates.mjs` 门禁）；`public/css/tokens.css` + 各模块 CSS（Chrome 109 兼容，`check:compat` 门禁）；≤768px 单断点底部导航、360/390 无横向溢出、热区 ≥44px。
- **工程门禁（CI 十项，`.github/workflows/ci.yml`）**：Gate 1 typecheck + eslint + 模板/路由/nginx/命名 lint；Gate 2 unit + coverage；Gate 3/4/5 integration + migration drill + 规则矩阵；Gate 6 depcruise + 6 条负向验证；Gate 7 文件行数（软 400 / 硬 600，`server/app.ts` ≤150、`server/server.ts` ≤80，迁移豁免）；Gate 8 兼容 + 首屏预算（gzip ≤100KB）；Gate 9 e2e（Playwright chromium）；Gate 10 `npm audit --omit=dev`。`scripts/check-routes.mjs` 强制每条路由声明 `config.permission` + zod schema；`tests/helpers/permission-matrix.ts` 与源码扫描结果逐条一致。

## 2. 迁移与模块对应（15 个迁移，`server/db/migrations/`）

| 迁移 | 模块 / 内容 | 引入 PR（合并 commit） | 备注 |
|---|---|---|---|
| `0001_init_core` | 内核：`schema_versions` / `idempotency_keys` / `outbox_events` / `audit_logs` | PR #3 `bb405dc` | 基线 |
| `0002_auth_rbac` | auth + rbac + audit：users/roles/permissions/role_permissions/user_roles/auth_sessions/dictionaries/site_settings + 种子 | PR #5 `9580214` | 4 角色 + 默认管理员 `USR-0001` |
| `0003_approvals_sample` | approvals 内核样板：`procurement_increase` 4 表 | PR #7 `8b76495` | 7 状态机 |
| `0004_masterdata_equipment` | master-data + equipment：6 表 + dictionaries version | PR #15 `d331fdf` | `master:read/write` |
| `0005_workorders` | workorders：`workorders` / `workorder_history` | PR #23 `3f1642b` | 七态 + cancelled |
| `0006_approvals_six_types` | approvals 6 类铺开：`approval_applications` 扩 22 列 + 7 新表 | PR #25 `da197b1` | 不新增权限点 |
| `0007_notices` | notices：`notices` / `notice_reads` | PR #18 `a38a8d7` | `notice:read/write` |
| `0008_attachments` | attachments：`attachments` 表 + MinIO 适配器 | PR #20 `37c62f1` | `attachment:read/write` |
| `0009_inspections` | inspections：移动巡检与风险待办 | PR #34 `88aa256` | S5 P1 |
| `0010_lifecycle` | lifecycle：设备全生命周期 12 表（维保/强检/计量/报废/调配/备件） | PR #38 `06f7348` | S5 P1，`lifecycle:read/write` |
| `0011_projects` | projects：项目台账/里程碑/周报/招标/投标人 5 表 | PR #31 `31563fd` | S5 P1，`project:*`/`tender:*` |
| `0012_finance` | finance：合同/发票/预算/固定资产/折旧 6 表 | PR #35 `f435f4c` | S5 P1 |
| `0013_negotiation` | negotiation：阳光议价 7 表 | PR #32 `65b0b51` | S5 P1 |
| `0014_portal` | portal：门户与供应商协同 11 表 | PR #33 `a2e741c` | S5 P1 |
| `0015_repair_incentive` | repair-incentive：`incentive_point_rules` / `incentive_accounts` / `incentive_rewards` / `incentive_redemptions` / `incentive_ledger` | PR #37 `c06cdbc` | S5 P1，`incentive:read/write/redeem/manage` |

- 最终规模：`pgmigrations` 15 行 `0001–0015`；public 表 87；permissions 52（admin 52 / auditor 24 / engineer 39 / viewer 21）；`role_permissions` 136；权限矩阵 496 条路由；OpenAPI 快照 `0.12.0`。
- 迁移编号与合并顺序不完全一致（0009–0015 并行交付）：部署机按 PR 顺序应用，晚到的 0010 用 `--check-order=false` 应用后将 `pgmigrations` `run_on` 重排为 2026-12-30 00:00:01..15 单调，之后恢复默认 check-order（0015 默认 check-order 应用成功，`No migrations to run!`）。新环境按 0001→0015 顺序默认执行即可。

## 3. 部署位置

- **部署机**：`10.200.0.30`；目录 `/opt/medtech-os-v2/`（专用 compose/nginx 在 `/opt/medtech-os-v2/deploy`，不入库；`.env` 权限 600，密钥/证书只在部署机）。
- **容器**：`medtech-v2-app` / `medtech-v2-migrate` / `medtech-v2-postgres` / `medtech-v2-redis` / `medtech-v2-minio` / `medtech-v2-nginx`（全部 `medtech-v2-*`，网络 `medtech-v2-net`；`medtech-v2-minio` 为 2026-12-31 上线的独立 MinIO，不复用 v1 `medtech-minio`）；镜像 `medtech-os-v2:local`，当前 `7ab386d84011`（prev `5270eab405ec`）；数据库 `medtech_v2`，角色 `medtech_v2_owner`（迁移）/ `medtech_v2_app`（应用，最小权限：对业务表 select=0 且 create table 被拒即正常权限边界）。
- **入口**：内网 `https://10.200.0.30:8443`（HTTP 8444 → 301）；公网 `https://43.143.80.14:8443`（VPS frps `remotePort=8443` → 部署机 frpc proxy `medtech-v2-https`（PROXY protocol v2）→ v2 nginx `127.0.0.1:18443` `ssl proxy_protocol`）；v2 nginx 8443/18443 同证书/安全头/限流/SSE，`X-Forwarded-For $remote_addr`，`APP_TRUST_PROXY=true`；证书为 v1 `MEDTECH OS Local Root CA` 签发（SAN 含 `43.143.80.14`/`10.200.0.30` 等，2029-04-02 到期）。
- **v1 并行冻结**：`/opt/medtech-os-deploy`、`medtech-*` 容器、host nginx 443/80/127.0.0.1:8443、v1 证书/库/数据**不动**；部署验收均确认 v1 443/8080 200、nginx md5 未变。
- **备份**：`/opt/medtech-os-v2/backups/`（目录 700）。部署前 `pg_dump` 快照（如 `medtech_v2_pre_0015_20261230T163635Z.dump`、`medtech_v2_pre_0010_20261230T170417Z.dump`）；**每日备份**由部署机 `/opt/medtech-os-v2/deploy/scripts/backup-daily.sh` 执行（仓库模板 `deploy/backup/backup.sh`，docker exec 版：`pg_dump --format=custom` → `medtech_v2_daily_<UTC>.dump`（600）；容器内 `mc mirror` → `docker cp` → `minio-<UTC>/`；`config-<UTC>/` 快照 `.env`（600）+ compose + nginx），由 `/etc/cron.d/medtech-v2-daily-backup` 每日 **03:30 CST** 触发，保留 30 天（仅清理 `medtech_v2_*.dump` / `minio-*` / `config-*`）；**恢复演练已通过**（恢复后 87 表 / 52 权限 / 136 角色映射与生产一致）。
- **部署边界**：仅 PM 可按用户授权登录 `.30` 执行部署/运维；开发会话只产出代码与文档，不接触生产。

## 4. 回滚

1. **应用回滚（镜像）**：部署机保留上一版镜像 tag（如 `medtech-os-v2:local-prev` 或记录的 prev digest `5270eab405ec`），`docker compose` 将 app 镜像切回 prev → 重建 `medtech-v2-app` → 健康检查 `/api/health` + 冒烟；nginx 配置未变时无需动 nginx。
2. **数据库回滚（dump）**：必要时停 app → 用部署前备份 `backups/medtech_v2_pre_<migration>_<ts>.dump` 恢复到 `medtech_v2`（`pg_restore`，owner 角色）→ 启动 prev 镜像；恢复前先另存当前库 dump。
3. **迁移 down**：每个迁移 `down` 可逆（`npm run db:drill` 逐级验证 0001..0015 down/up）；0015 down 删 5 张 `incentive_*` 表 + `incentive:*` 权限/角色映射 + `schema_versions` 0015。注意 `pgmigrations` 顺序重排后如需逐级 down 需按 `run_on` 逆序。
4. **v1 回退**：v1 未改动，入口切回 v1（443/8080）即可；v2 与 v1 数据不互通，切换前需明确数据口径。

## 5. 验收

- **本地/CI 门禁**（CI 环境变量由 `.github/workflows/ci.yml` 注入；本地需 `DATABASE_URL` 等指向测试库）：
  - `npm run check:all`（typecheck + lint[模板/路由/nginx/命名] + check:lines + depcruise + check:compat + check:budget，`check:budget` 需 `DATABASE_URL`）
  - `npm test`（unit + coverage，Vitest）
  - `npm run test:integration`（真实 PG + `buildApp` + 会话；`npx tsx scripts/db-prepare-test.ts` 准备独立测试库；`tests/integration/rbac-matrix-*.test.ts` 逐路由 × 逐角色矩阵）
  - `npm run test:e2e`（Playwright chromium，`E2E_PORT=3100`，需 `DATABASE_URL`）
  - `npm run db:drill`（独立 `medtech_v2_drill`：owner/app 角色、逐级 up/down/up、42501 权限、三超时；会重建测试库，跑后需重跑 `db-prepare-test.ts`）
  - `node scripts/check-depcruise-negative.mjs`（6 条边界规则负向验证）
- **部署验收（`.30`）**：`docker ps` 见 `medtech-v2-*` healthy；`/api/health` 200；`pgmigrations` 行数与 `schema_versions` 含最新迁移；`permissions`/`role_permissions` 计数；`medtech_v2_app` 对业务表 `select=0`、`create table` 被拒；临时 admin 登录后各模块页面与 API 200、冒烟后清理临时用户残留 0；v1 443/8080 200、nginx md5 未变；app 日志无 error。
- **最近一次部署实测（2026-12-31 03:22，`main` `a10a02f`，PR #39/#41/#42/#43 后）**：镜像 `7ab386d84011`（prev `5270eab405ec`），15 个迁移 `0001–0015`，public 表 87、permissions 52、role_permissions 136，37 页 + 15 入口 + 8 API 冒烟通过，v1 443/8080 200 未动；独立 MinIO（`medtech-v2-minio`，bucket `medtech-v2` 匿名仅 `s3:GetObject`）附件上传/下载/预签名/软删冒烟通过；每日备份与恢复演练通过。

## 6. 已知遗留（非阻塞）

- **MinIO 已启用**：独立容器 `medtech-v2-minio`（bucket `medtech-v2`，匿名策略仅 `s3:GetObject`；宿主仅 `127.0.0.1:59000/59001`；app 经 v2 nginx 内部 listen 80 → `http://medtech-v2-minio:9000`，`MINIO_ENDPOINT=medtech-v2-nginx`、`MINIO_PORT=80`；对外经 8443/18443 `/medtech-v2/` 读取，Host 固定 `medtech-v2-nginx`；`/api/` 用 `proxy_redirect` + `sub_filter` 改写预签名 URL）。附件上传/下载/预签名/软删冒烟通过；通用附件目前仅 API 无 SSR 页面仍成立（可选后续补 `/attachments` 页）。
- **voice 搁置**：语音/视频相关（LiveKit 适配器、voice 模块）按用户决定搁置，v2 范围不含，仅保留 `server/adapters/livekit` 占位接口；v1 `voice-20261227` 不迁移。
- **`deploy/postgres/init-roles.sql` 占位**：仓库内为通用占位模板，部署机实际角色/口令以 `/opt/medtech-os-v2/deploy` 与 `.env` 为准（不入库）。
- **S7 P2 未做**：蓝图 P2 模块（radiation / special-equipment / adverse-events / drg / training / duty-roster / usage / regulations / ops / wallboard / visual-recognition 等）按需排期，当前未开始。
- **S6 待办**：只剩 S6 业务 UAT 与入口切换决策（v1 → v2）；v2 内网/公网入口已上线，Chrome 109 真机与 Win7 终端准备已完成；独立 MinIO 与每日备份已完成上线及恢复演练。
- **其他**：`@fastify/multipart@10.1.10` 安装有 EBADENGINE 警告（本机 Node v24.14.1 实测可运行）；本机 `scripts/build-js.mjs` 需 `npm ci` 安装 `livekit-client` 才能打包 vendor chunk；`LoginLockout` Redis 路径为读改写（单实例足够）；真实 Chrome 109 真机验收已做，后续变更仍建议真机回归；**GitHub Actions 计费问题导致 main push CI 暂红（非代码失败），待用户处理**。

## 7. 文档索引

- 蓝图（权威范围，只读）：`docs/medtech-os-v2-spec-blueprint.md`
- 协作约定（分支/角色/部署边界/命名）：`docs/COLLABORATION.md`
- 共享进度（每合并一行，含各 PR 门禁/部署记录/取舍）：`docs/PROGRESS.md`
- S1 风险门禁与 CI 说明：`docs/medtech-os-v2-s1-gates.md`
- 部署资产与入口说明：`deploy/README.md`、`deploy/nginx/medtech-os-v2.conf`、`deploy/postgres/init-roles.{sh,sql}`、`deploy/backup/backup.sh`、`Dockerfile`、`docker-compose.yml`
- 测试入口：`tests/unit/`、`tests/integration/`、`tests/e2e/`、`tests/helpers/permission-matrix.ts`、`tests/fixtures/openapi-s1.snapshot.json`
- 本文：`docs/HANDOVER-v2.md`
