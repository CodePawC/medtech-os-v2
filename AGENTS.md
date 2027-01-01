# MEDTECH OS v2 — Agent 工作约定

> 本文件是 OpenCode 在本仓库的常驻项目指令。先读 `docs/COLLABORATION.md`（分支/会话角色/部署边界）与 `docs/PROGRESS.md`（当前阶段），再动手。UI 相关的视觉与交互规则见根目录 `DESIGN.md`。

## 1. 项目事实（不要凭印象猜）

- 技术栈：Node 24 LTS + Fastify 5 + TypeScript 5.9 + zod + pg（手写 Repository）+ node-pg-migrate + **Eta 4 SSR** + **htmx 1.9.12** + **原生 CSS**；**不用** Tailwind、SPA 框架、ORM。
- 前端：`server/views/layouts/base.eta` 外壳；`server/views/pages/*.eta` 页面；`server/views/partials/*.eta` 共享片段；`public/css/tokens.css` 令牌与公共原语；各模块 `public/css/<module>.css` 只写页面差异；`public/js/*.src.js` 经 esbuild 输出（target chrome109）。
- 模块：`server/modules/<module>/{constants,view-model,page-model,service,repository,routes}.ts`；共享代码在 `server/shared/`、`server/kernel/`、`server/adapters/`。
- 当前分支以 `git status` 为准（本机 git 可能不在 PATH，请用实际 git 路径；无法提交时如实告知用户，不要臆造分支/提交）。

## 2. 硬约束（违反即拒收，来自 UI 2.0 规范与 v2 门禁）

1. **不部署、不碰生产**：不登录 `.30`、不改 `/opt/medtech-os-v2`、不执行部署脚本、不读取/写入 `.env`、`certs/`、`secrets/`、私钥。`.env` 只允许改 `.env.example` 占位。不 `git stash`、不合并、不改 `docs/PROGRESS.md`。
2. **v1 冻结**：不修改 v1 部署目录、`medtech-*` 容器与 host nginx。
3. **不改业务语义**：不改业务逻辑/SQL/迁移/依赖/路由/权限/文案语义/href/表单 `name`/`id`/aria 结构（UI 任务只动视觉层；需要改语义先问用户）。
4. **Chrome 109 兼容**：禁 `:has()`、CSS 嵌套、`color-mix()`、`oklch/oklab/lch`、`@layer`、`@property`、`dvh/svh/lvh`、`backdrop-filter`、`text-wrap: balance`、`field-sizing`、`subgrid`、`@view-transition`。`npm run check:compat` 必须通过。
5. **CSP 零内联**：模板禁内联 `<script>`、`style=""`、`on*=`、`hx-on`、`hx-vals="js:"`。模板只展示 view-model：禁 `switch(`、`new Date`、`Date.now`、`.map(`/`.filter(`/`.reduce(`、权限/金额/状态比较（`scripts/check-templates.mjs`）。
6. **颜色只用 `var(--color-*)`**；透明用现代写法 `rgb(16 42 51 / 0.06)`；不新增硬编码 hex/rgb（新增令牌属 `tokens.css` 维护会话）。
7. **行数门禁**：单文件软上限 400 行、硬上限 600 行（`node scripts/check-lines.mjs`，覆盖 `server/public/scripts/tests` 下 `.ts/.js/.mjs/.cjs/.eta/.css/.sql`）。拆模块，不要压行。
8. **首屏预算**：`npm run check:budget` ≤100KB gzip；`tokens.css` 是首屏 CSS，改动前先看预算。
9. **触控与响应式**：按钮/链接/输入移动端 ≥44px（`--touch-min`）；360/390/768 无横向溢出。
10. **命名**：仓库/文档/包 `medtech-os-v2`；容器 `medtech-v2-*`；PG 库/角色 `medtech_v2*`。全仓（含 `.md`）禁止旧库名与旧容器名（`npm run check:naming`）。

## 3. 验证（改完必跑，报告里贴结果）

```powershell
npm run typecheck
npm run lint            # eslint + check-templates + check-routes + check-nginx + check-naming
node scripts/check-lines.mjs
npm run check:compat
npm run check:budget
npm run depcruise
npm test                # vitest 单元测试；UI 改动至少跑 tests/unit/frontend-baseline.test.ts
```

- 开发服务器：`http://127.0.0.1:3000`（本机可能已运行；`/api/health` 返回 `{"success":true,...}` 可判断）。启动需要 `DATABASE_URL`（见 README「快速开始（本地）」），不要连生产库。
- 登录态 Cookie 名为 `session`（HttpOnly/Secure/SameSite=Lax）。做截图/审计需要登录时，用本地测试账号在开发环境登录，不要用生产凭据。
- 需要真实浏览器时：优先 OpenCode 内置 `browser` 工具或 `browse` MCP；Playwright 已装（`@playwright/test`，`npx playwright test`），本机 Chrome 与 Edge 均存在。不要用 curl 代替视觉验收。

## 4. 设计 skill（本机已装，按需加载）

全局 `C:\Users\cuiww\.config\opencode\opencode.json` 的 `skills` 已登记：

| 路径 | 用途 | 什么时候用 |
|---|---|---|
| `F:/Medtech OS/design-skills/product-design/skills` | `index` 路由、`get-context` 简报、`audit` 流程审计、`design-qa` 实现验收、`research`、`user-context` 等 | 流程审计、改版前简报、交付前同框对比 |
| `F:/Medtech OS/design-skills/frontend-design` | 高设计质量前端实现指南（上游新版） | 需要设计方向与审美把关时 |
| `F:/Medtech OS/design-skills/external` | `enterprise-admin-ui`（后台 UI 主规则 + `scripts/scan.mjs` / `audit-cli.mjs`）、`dashboard-design`（KPI/看板）、`web-design-guidelines`（UI 代码审查）、`emil-design-eng`（动效）、`improve-animations`（动效审查）、`learn-taste`（把用户纠正沉淀为 DESIGN.md 规则，仅显式加载） | 后台页面构建/审查/验收；动效；代码审查 |

使用规则：

- **v2 约束优先于任何 skill**。skill 的 React/Tailwind/shadcn 片段只作设计规则参考，必须翻译成原生 CSS 类 + `var(--color-*)`；不得引入新依赖。
- 先读根目录 `DESIGN.md`，沿用其中令牌与共享模式；新页面/新状态词先补 `DESIGN.md` 再改模板（单屏任务只读不改，把建议写进回复）。
- `enterprise-admin-ui` 的 `references/anti-patterns.md` 默认值（浅色侧栏、无渐变、4–8px 圆角）**不覆盖** v2 已声明的深青蓝侧栏与 12/16px 圆角；其余密度、状态词表、空/错/加载态、危险操作确认、表格与表单规则适用。
- ImageGen 类流程（`ideate`、`image-to-code` 的选图步骤、`share`）当前不可用：走**代码优先**路线——以 `F:\Medtech OS\design-skills\_evidence\ui-audit-20270101\` 的生产截图为现状证据、以 `F:\Medtech OS\design-skills\UI-REDESIGN-20270101.md` 为目标规范，落地后用浏览器截图对比。
- `enterprise-admin-ui` 的扫描脚本：
  - `node "F:/Medtech OS/design-skills/external/enterprise-admin-ui/scripts/scan.mjs" <改动文件或目录>`（不识别 `.eta`，需把 `.eta` 复制成 `.erb` 临时副本再扫；CSS/JS 可直接扫）。
  - `node "F:/Medtech OS/design-skills/external/enterprise-admin-ui/scripts/audit-cli.mjs" <url> --type list|detail|form|dashboard|...`（本机 Chrome 可用；登录态用 `--cookie-env` 或 `--cookie-file`，不要 `--cookie` 明文传参；`--strict` 会把警告也当失败，先不加）。
  - 扫描/审计的警告需逐条判断：与 v2 规范冲突的（如 `tokens.css` 渐变、10–16px 圆角）在回复中说明原因，不为过扫描而改 v2 规范。

## 5. 常见坑（实测）

- `tokens.css` 当前 400 行，已到软上限：不要继续往里堆页面样式；新样式放模块 CSS 或新文件（≤400 行），并在 `base.eta` 按页条件加载。
- `public/css/*.css` 中 `.badge-info` 目前分散在 `projects/portal/incentive/finance/negotiation` 五个模块文件；新页面用 `.badge badge-info` 前先确认页面加载了对应 CSS，或统一收敛到 `tokens.css`（属 `tokens.css` 维护会话）。
- 模板里 `check-templates.mjs` 的 `no-amount-compare` 会误伤形如 `amount ===` 的表达式；金额比较、状态判断、格式化一律放 view-model/service。
- `check-naming.mjs` 会扫描根目录新增的 `.md`：文档中不要出现被禁的旧库名/旧容器名。
- PowerShell 控制台按 GBK 解码 UTF-8 文件时中文会显示乱码，文件本身是 UTF-8；读写请显式指定 UTF-8。
- 本机 git 可能不在 PATH（`C:\Program Files\Git\cmd\git.exe` 不存在）；请用实际 git 路径；无法提交时如实告知用户，不要伪造提交。
- 根目录 `DESIGN.md`、`AGENTS.md` 为本仓库约定文件，属 UI/协作文档，不计入行数门禁。

## 6. 项目 skill（随仓库入库，OpenCode 自动发现）

以下项目级 skill 位于 `.opencode/skills/<id>/SKILL.md`，随仓库版本管理，OpenCode 在本仓库自动发现；规范正文见 `docs/ERP-DATA-CODING-STANDARDS.md`。与 `AGENTS.md` 硬约束冲突时以 `AGENTS.md` 为准。

| skill | 路径 | 什么时候用 |
|---|---|---|
| `erp-data-modeling` | `.opencode/skills/erp-data-modeling/SKILL.md` | 建表/改表、写 node-pg-migrate 迁移、登记 `registry.ts`/`constants.ts`/`migration-drill*`、加 CHECK/UNIQUE/FK 约束、规划多台账表结构、可逆演练 |
| `erp-module-scaffold` | `.opencode/skills/erp-module-scaffold/SKILL.md` | 新增模块/路由/页面、接权限点、写 `runCommand` 命令、SSR view-model/page-model、准备 PR 门禁 |
| `asset-ledger-audit` | `.opencode/skills/asset-ledger-audit/SKILL.md` | 四类台账（医械/非医/终端/固定资产）的留痕、履历、批次、盘点、对账审计与验收 |
