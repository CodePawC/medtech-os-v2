# MEDTECH OS v2 协作约定（分支 / 会话角色 / 共享记忆 / 敏感信息）

> 2026-12-28 用户确认。所有会话开工前必读。

## 1. 分支约定

- **main：受保护分支，禁止直接 push**，只能通过 PR 合并，且 CI 全绿（蓝图 §2.6 十项门禁）+ PM 验收“通过合并”。
- **阶段/功能分支**：按蓝图阶段建，如 `feat/s1-scaffold`、`feat/s2-auth-rbac`、`feat/s2-approval-sample`、`feat/s3-workorders`；**一个会话只在一个分支上工作**。
- 开发会话在分支上写代码、跑本地测试、提交 commit、推送、开 PR；PR 描述里贴出**通过的门禁清单**（逐项 ✅/❌ + 命令/证据）。
- 分支保护：GitHub 私有仓库若套餐不支持 branch protection，则按本约定人工执行（PM 把关、禁止直推 main）；升级 GitHub Pro 后立即开启 required status checks。
- **防直推护栏（本地 hook）**：仓库自带 `.githooks/pre-push`，拦截对 `refs/heads/main` 的直接推送/删除/强推；**每个克隆启用一次**：`git config core.hooksPath .githooks`（Windows Git for Windows 同样适用；`.gitattributes` 已固定 `.githooks/* text eol=lf`）。该 hook 是免费私有仓库的补充护栏，不替代 PR 流程；如被绕过仍以 PM 审阅为准。

## 2. 会话角色

| 角色 | 职责 | 禁止 |
|---|---|---|
| 开发会话（v2 重写） | 在自己的工作分支写代码、跑本地测试、提交 commit、推送并创建 PR；更新 `docs/PROGRESS.md` | 不改蓝图、不直推 main、不碰旧系统 v1 |
| 督办/验收会话（PM） | 只读审阅 PR diff 与 GitHub Actions 结果；对照蓝图给“通过合并”或“退回修改意见”；维护 `docs/PROGRESS.md` 进度 | 不直接改代码、不替开发会话修 bug |

## 3. 共享记忆文件（防上下文丢失）

每次开新会话，第一条指令先让它读以下文件：

1. `docs/medtech-os-v2-spec-blueprint.md`（**蓝图宪法，只读**；需修订由用户拍板后 PM 修改）
2. `docs/medtech-os-v2-s1-gates.md`（S1 前钉死的 3 个风险门禁，S1 起纳入 CI）
3. `docs/PROGRESS.md`（每合并一个 PR 更新一行：进度、当前已完成阶段、遗留问题和下一步）
4. 本文件 `docs/COLLABORATION.md`

- 开发会话开 PR 时同步更新 `docs/PROGRESS.md`（当前阶段 / 已完成 / 进行中 / 遗留问题 / 下一步 / PR 记录）。
- PM 合并后确认进度行并推进下一阶段。

## 3.1 部署边界（2026-12-28 用户确认；2026-12-29 用户更新授权）

- **2026-12-29 用户更新授权**：PM 组织会话可按用户明确授权直接登录部署机（10.200.0.30）执行 v2 部署/运维操作（SSH key 仅在用户本机，不入库）。
- **开发会话仍只产出部署资产**：涉及 `deploy/` 时，仅由开发会话产出 `Dockerfile`、`docker-compose.yml`、`nginx` 配置、数据库角色初始化脚本与备份脚本（提交入库，经 PR 审阅）。
- **v1 仍冻结不得触碰**：`/opt/medtech-os-deploy`、`medtech-*` 容器、host nginx `443`/`80`/`127.0.0.1:8443`、v1 证书/库/卷。
- **生产密钥/私钥只放部署机**：只放部署机 `.env`（权限 600）与 `certs`（权限 600），不入库、不入日志、不入 PR 描述/截图。
- 生产服务器上的 `.env`（含数据库密码、LiveKit/MinIO 密钥、自签根 CA 私钥）只由部署机维护；仓库中只保留 `.env.example` 占位符。
- 验收与部署文档只写“步骤 + 校验命令”；AI 会话可做只读检查（如公开页面/健康检查 URL），但不得持有或使用生产凭据。

## 4. 敏感信息（绝不入库）

- 仓库必须为 **Private**（`CodePawC/medtech-os-v2` 已确认 private）。
- `.gitignore` 强制忽略：`.env`、`.env.*`（仅保留 `.env.example`）、`*.pem`、`*.key`、`*.p12`、`*.pfx`、`*.crt`、`secrets/`、`certs/`、`.ssh/`、`data/`、`backups/`、`*.dump`、`*.sql.gz`。
- **只提交 `.env.example`**（占位符，无真实值）。
- 数据库密码、LiveKit/MinIO 密钥、自签根 CA 私钥一律只放部署机 `.env`（权限 600）或密码管理器；**不入库、不入日志、不入 PR 描述/截图**。
- PR 前自查：`git diff --cached --name-only` 确认无敏感文件；S1 起建议接入 secret scan（gitleaks 或等价）作为独立 job。
- `C:\Users\cuiww\.opencode\plan\medtech-os-credentials.md` 不入仓库，迁入密码管理器后删除。

## 5. 并行与防冲突

- **默认串行**：S1 → S2 → S3（一个开发会话按顺序走最稳）。
- 若 S3 与 S4 并行，提前按目录切开：
  - 后端会话只动 `server/modules/`、`server/kernel/`、`server/adapters/`、`server/db/`（及其测试）；
  - 前端基线会话只动 `public/`、`server/views/`（及其测试）；
  - 共享文件（`server/app.ts`、`server/shared/`、`package.json`、`docs/PROGRESS.md`）由串行 PR 修改。
- **严格避免多个会话同时改同一分支/同一文件**；每个会话开工前 `git status` + `git fetch`，确认自己的分支与目录边界。

## 5.1 命名规范（2026-12-29 用户确认）

| 对象 | 规范 | 示例 |
|---|---|---|
| 仓库 / npm 包 / 镜像 / 文档 | `medtech-os-v2`（kebab） | `medtech-os-v2`、`medtech-os-v2:local`、`docs/medtech-os-v2-*.md` |
| 容器 | `medtech-v2-*`（kebab） | `medtech-v2-app`、`medtech-v2-migrate`、`medtech-v2-postgres`、`medtech-v2-redis`、`medtech-v2-minio`、`medtech-v2-pg-test` |
| PG 库名 / 角色 / nginx upstream | `medtech_v2*`（snake） | 库 `medtech_v2`、`medtech_v2_test`、`medtech_v2_ci`、`medtech_v2_drill`、`medtech_v2_unit`、`medtech_v2_preview`；角色 `medtech_v2_owner` / `medtech_v2_app`；upstream `medtech_v2_app` |

- 不再使用 Neon 默认库名遗留（旧 `*_v2` 前缀）；`scripts/check-naming.mjs`（`npm run check:naming`，接入 `npm run lint` 与 CI 门禁 1）防回归。

## 6. PR 与验收

- PR 标题：`<阶段>: <一句话>`，如 `S1: scaffold Fastify + kernel skeleton + CI gates`。
- PR 描述必含：变更摘要、门禁清单（十项逐项结果）、风险/回滚、关联蓝图章节、`docs/PROGRESS.md` 更新。
- PM 只读审阅：diff + GitHub Actions 结果 + 蓝图对照，给“通过合并”或“退回修改意见（逐条）”。
- 合并后更新 `docs/PROGRESS.md`，再开下一阶段分支。