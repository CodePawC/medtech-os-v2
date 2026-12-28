# MEDTECH OS v2 进度（共享记忆）

> 每合并一个 PR 更新一行。新会话先读本文件与 `docs/COLLABORATION.md`。
> 最后更新：2026-12-28

## 当前阶段

- **S1 工程骨架**（进行中；开发会话从 `feat/s1-scaffold` 起步）
- PR #1（docs/close-s1-gates）待合并：合并后 `main` 含协作约定/S1 门禁/PROGRESS/.gitignore，随后 `feat/s1-scaffold` 合入 `main`

## 已完成

- 2026-12-28 **S0 蓝图定稿（路径 A）**：`docs/medtech-os-v2-spec-blueprint.md`（446 行 / 63,484 B）
- 2026-12-28 GitHub 私有仓库 `CodePawC/medtech-os-v2` 创建；`main` 初始 commit `d5efa25`（蓝图）
- 2026-12-28 S1 前 3 个风险门禁：`docs/medtech-os-v2-s1-gates.md`（dependency-cruiser 边界、owner/app 角色 CI 演练、htmx 1.9.12 + CSP）
- 2026-12-28 协作约定与共享记忆：`docs/COLLABORATION.md`、`docs/PROGRESS.md`、`.gitignore`、`.env.example`
- 2026-12-28 防直推护栏：`.githooks/pre-push`（拦截 `refs/heads/main` 直接推送/删除/强推，启用 `git config core.hooksPath .githooks`）+ `.gitattributes`；部署边界写入 `docs/COLLABORATION.md` §3.1

## 进行中

- S1 工程骨架：Fastify 5 + TS + pg + node-pg-migrate + zod + pino + kernel 骨架（命令/幂等/审计/outbox/SSE）+ Eta + htmx 1.9.12 + CI 十项门禁 + Dockerfile/compose + 测试库（分支 `feat/s1-scaffold`）

## 遗留问题

- GitHub 私有仓库套餐若不支持 branch protection：需升级 Pro 或在 PM 流程人工执行“禁止直推 main + PR + CI 全绿”
- 本机 `gh` CLI 未安装（用 git + GitHub API/HTTPS 凭据）
- S1 需补 `.env.example` 对应真实部署环境变量清单（只占位，不含真实密钥）

## 下一步

1. 开发会话在 `feat/s1-scaffold` 完成 S1，本地跑通测试后 push 并开 PR 到 `main`
2. PM 审阅 PR diff + GitHub Actions 结果，对照蓝图 §2/§5 S1 与 `s1-gates.md` 验收
3. 合并后更新本文件，进入 S2（`feat/s2-auth-rbac`、`feat/s2-approval-sample`）

## PR 记录

| PR | 分支 | 阶段 | 状态 | 日期 | 摘要 |
|---|---|---|---|---|---|
| #1 | docs/close-s1-gates | S0/S1 前置 | 已合并（190d601） | 2026-12-28 | 蓝图第 17 条 + 协作约定 + S1 门禁 + PROGRESS + .gitignore/.env.example（6 文件） |
| — | feat/s1-scaffold | S1 | 进行中 | — | 工程骨架 |
| #2 | chore/pre-push-hook | chore | Open（待 PM 验收合并） | 2026-12-28 | `.githooks/pre-push` 防直推 main + `.gitattributes` LF + COLLABORATION 启用命令与部署边界 |