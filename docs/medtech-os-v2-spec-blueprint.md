# MEDTECH OS v2 规范蓝图（从零重写 · 只出规范，不写代码）

> 状态：**已定稿（2026-12-28，按路径 A 收敛）**。
> 用户决策：① 旧系统冻结、保持现状不改动；② 从零按规范重写；③ 本轮**只出规范蓝图**；④ 新系统**不迁旧数据**；⑤ 新库新容器并行运行，验收后再切入口；⑥ 终端现实：Win10 约 300+ 台、Win7 约 250 台、XP 极少；**XP 放弃，主应用支持基线 = Chrome 109**（Win7 可装 Chrome 109，为最后支持 Win7 的版本；Win10 可持续更新到最新 Chrome）；⑦ **新建专职“v2 重写”会话实施，本会话只做 PM 督办与只读验收**；⑧ **语音来电模块暂搁置**（最后改动不详，不纳入 v2 范围）；⑨ **没有公网域名，纯内网 IP 访问**（自签 CA 可接受，无公网 TLS 问题）；⑩ **架构按路径 A 收敛**（业务内核 + 声明式业务定义 + 薄 UI + 适配器），不再保留 SPA/Express 等备选。
> 本文件是重写蓝图，不含任何代码改动。所有现状数据来自只读检查；旧系统冻结基线镜像 `medtech-os-app:latest = 59ed8d4e4c61`（2026-12-27 20:42:36 构建，含门户移动端与语音模块）；PG 18.7 `neondb` 19 张表、26MB；设备 1366 / 人员 496 / 工单 206 / 审批 7 / 通知 19 / 议价 1 单。

---

## 0. 一页结论

- **旧系统（v1）**：冻结为只读参考，不再接受功能改动；保留现镜像与数据作回滚与对照。**冻结基线 = 当前线上镜像 `medtech-os-app:latest = 59ed8d4e4c61`（20:42:36 构建）+ 当前 `app/` 工作区 + 当前 PG 快照**；因最后改动清单不详（`HANDOVER.md` 止于 13.12 第 776 行），冻结以“镜像+工作区+数据”三者现状为准，事后只读核对并补记，不再改动。未上线/进行中改动（UI P1-3/P1-4 等）全部停止；**语音来电模块（`voice-20261227`，已随 59ed8d4e4c61 上线）暂搁置**，不纳入 v2 范围，v1 侧也不再继续开发/联调。
- **新系统（v2）**：全新代码库、全新数据库（`neondb_v2`）、新容器（`medtech-app-v2`）、独立内网入口（`https://10.200.0.30:8443`）；按本蓝图分阶段实施，验收后切换内网入口（无公网域名，不存在公网切流）。
- **架构路线（路径 A，2026-12-28 拍板）**：**业务逻辑是核心资产，界面与框架是可替换薄层**——领域内核（状态机/命令/事务/幂等/审计/outbox）+ 声明式业务定义（审批流程与表单 schema）+ 薄 UI（SSR 表单 + htmx + 原生 CSS）+ 适配器（LiveKit/MinIO/PDA）；实时用 **SSE + 轮询兜底**，不自建 WS hub；手机端必做议价房间与审批（§3.6）。选型已全部收敛，无待确认项。
- **旧数据**：不迁移，新库从空库启动；旧库只读保留作为业务对照。
- **最大技术约束**：**浏览器支持基线 Chrome 109**（Win7 上限、Win10 最新 Chrome 完整可用）；**XP 不纳入支持范围**（不承诺、不做专门页面，建议换机）。兼容靠四条腿：① 前端走 **SSR（Eta）+ htmx 1.9.12 + 原生 CSS**，不选 Tailwind 4（其 `oklch/color-mix` 需 Chrome 111+，109 也不支持）；② CSS/JS 禁用清单 + CI 门禁；③ 约 250 台 Win7 批量安装 Chrome 109 离线包；④ 真实 Chrome 109 真机验收。

---

## 1. 现状基线（为什么要重写，而非修补）

| 维度 | v1 现状（只读实测） | 问题 |
|---|---|---|
| 代码规模 | 前端 `src/` 509 文件 42.8 万行；后端 `server/` 73 文件 6.3 万行；`server.ts` 单文件 5,193 行 243,772 字节；server 最大文件 `radiationSafetyRoutes.ts` 3,136 行 | 巨石单文件、职责混杂 |
| 接口 | `server/*.ts` 约 437 个路由注册；`server.ts` 仅 9 个顶层路由；0 个 server 文件 import zod，53 个文件用 `typeof` 手写校验 | 无统一 API 规范、无 schema 校验 |
| 数据层 | 19 张表，**18 张带 `payload JSONB`**；`app_json_stores` 51 行 351 kB（含 `auth_sessions.json` 2,066 B、`auth_credentials.json` 1,950 B、`auth_audit_logs.json` 21,728 B）；`repository.ts:23` 61 个 store 白名单；`storeBridge.ts:13` `hydratedCache = new Map()`，启动日志 `Hydrated 62 stores`；31 文件 69 处 `readStoreJson` / 26 文件 56 处 `writeStoreJson` | 违背规范化；整文档覆盖写；认证会话/凭据与业务数据共用内存缓存 |
| 约束 | public 19 表：PK 19、**CHECK 0**（209 个约束全是系统域 NOT NULL）、**FK 5**（全在议价 5 张子表）、UNIQUE 2（`negotiation_rounds`、`negotiation_logs`） | 数据完整性只靠应用层 |
| 迁移 | 无 `schema_migrations` 账本；`server/db/migrations/` 仅 1 个 `20261226_sunshine_negotiation.sql`（7,094 B）；启动靠 `schema.sql` 幂等建表（`PG_SKIP_SCHEMA_ENSURE=1` 时跳过） | 无版本化、无回滚演练 |
| PG 参数 | PG 18.7：`statement_timeout=0`、`idle_in_transaction_session_timeout=0`、`lock_timeout=0`、`max_connections=100`、`shared_buffers=16384`、`work_mem=4096`；`pool.ts:63` max 10、`:65` 连接超时 15s、无 query timeout | 慢查询/长事务可拖垮全库 |
| 前端 | React 19 + Vite 6 + Tailwind 4（^4.1.14）；`App.tsx` 6,235 行；`index.css` 4,590 行；40 个 `*View.tsx`；95 个文件 >1,200 行 | 规模失控；Tailwind 4 产物与旧内核不兼容 |
| 构建产物 | 构建 CSS 616,324 B（线上 `index-CMXs3-hN.css` 617,078 B），`@layer` 块内 477,919 B = **77.5%**；`color-mix(` 2,009、`oklch(` 161、`:is(` 183、`:where(` 439、`@property` 77、`@supports` 1,008（`app/dist/assets/index-CNyro0-n.css`） | `@layer` 需 Chrome 99+，Chrome 77/109 之外的旧内核整块丢弃样式 |
| 兼容现状 | `vite.config.ts` 用 `@vitejs/plugin-legacy`，targets `chrome >= 64`；modern 139 个 chunk 去掉 `import.meta`/动态 import 后全部可被 ES2019 解析，legacy 140 个文件全部 ES2017 可解析，legacy 入口无 `?.`/`??`；首屏 7 个资源 raw 7,512 KB / gzip 1,780 KB；线上 modern 首屏 gzip 约 **1.06 MB**（index 616,789 + export 182,829 + charts 147,680 + css 74,209 + polyfills 60,202 + icons 27,021） | 只做了 JS 语法转译，**CSS 层从未设防**；首屏过大 |
| 认证/安全 | Cookie `HttpOnly; Secure; SameSite=Lax`；`Origin` 严格匹配 + 无 Origin 退回 `X-Requested-With`（实际 CSRF 防线）；`scryptSync` + `timingSafeEqual`；CSP `script-src 'self' 'unsafe-inline'`（`dist/index.html` 4 段内联脚本 6,895 字符，其中启动重试脚本 5,722 字符）；无 csrf 库 | CSP 可被内联脚本绕过；会话在 JSONB 文档里 |
| 运维/部署 | nginx 1.30.9：HSTS `max-age=31536000`、`X-Frame-Options: DENY`、`nosniff`、`Referrer-Policy`、`Permissions-Policy`；TLS 仅 1.2/1.3、仅 ECDHE GCM/CHACHA；自签 `MEDTECH OS Local Root CA`（SAN 含内网 IP、43.143.80.14、medtech.melc.top，至 2029-03-29）；`gzip on` 但**无 `gzip_types`**（API JSON 无 `content-encoding`）；静态资源由 Node 进程内 `zlib.gzipSync(level 6)` + 内存 `gzipCache`（上限 180）在主线程同步压缩 2.3MB JS；容器 `read_only: true`、`cap_drop: ALL`、`user 999:1000`、`pids_limit: 512`、`mem_limit: 2g`、healthcheck 用 `node -e fetch(...)`、日志 json-file 50m×5、镜像按 sha256 digest 固定 | 压缩/缓存职责错位；切流重启出现 `upstream prematurely closed connection`（20:27、20:42 两次） |
| 工程化 | 测试文件 **0**；`.github/workflows/ci.yml` 39 行仅 `tsc --noEmit` + `npm run build`；无 eslint / vitest / postcss.config / .browserslistrc；`package.json` name 仍是 `react-example`；44 个 server 文件 import `../src/` + `server.ts` 36 处，共 59 个前端模块被后端引用（utils 35、types 23、mockData 1） | 无回归保障；前后端边界模糊 |

---

## 2. v2 架构蓝图

### 2.1 总体架构（路径 A：业务内核 + 声明式业务定义 + 薄 UI + 适配器）

> 路径 A（2026-12-28 用户拍板）：**业务逻辑是核心资产，界面与框架是可替换薄层**。重写重点不是换 UI 框架，而是让规则**可单测、并发安全、可审计、可换界面**。

```
浏览器（Win10 最新 Chrome / Win7 Chrome 109 / 手机 Android Chrome·iOS Safari 15+）
   │ HTTPS（TLS 1.2/1.3）
   ▼
nginx（静态直出 + gzip/gzip_static + /api 反代 + SSE 关缓冲 + 安全头）
   ▼
medtech-app-v2（Node 24 LTS，TypeScript，模块化单体，Fastify 5）
   ├─ kernel/            领域内核：显式状态机、命令处理器（事务/行锁/版本/幂等）、审计、outbox、事件
   ├─ modules/<domain>/
   │   ├─ definitions/   声明式业务定义：审批流程 + 表单 schema（TS 常量 + zod）
   │   ├─ routes/        HTTP / SSR 薄入口（不写规则）
   │   ├─ service/       编排：加载聚合 → 调内核 → 返回视图模型
   │   └─ repository/    SQL（pg，手写）
   ├─ adapters/          LiveKit（token/webhook/Egress）、MinIO、通知、PDA API 兼容
   ├─ views/             Eta 模板（SSR）+ 通用列表/详情/表单 renderer
   ├─ public/            原生 CSS + htmx 1.9.12 + 极简增强脚本
   └─ db/                pg 连接池、node-pg-migrate 迁移
   ▼
PostgreSQL（唯一事实来源；业务表 + outbox + 幂等键）
   + Redis（限流/锁，可降级） + MinIO（附件/录音） + LiveKit（音视频，可降级）
```

- **为什么模块化单体**：医院内网单实例、并发低、运维力量有限；部署简单、事务清晰；按模块边界约束代码，未来需要拆分时再拆。
- **为什么业务内核**：v1 实测审批流转在 `ApprovalsView.tsx:632-748` 本地计算、`PUT` 整单覆盖；议价状态散在 `routesRoom.ts` 与前端组件。v2 把状态机/动作/守卫/副作用收敛进内核，HTTP、SSR 表单、PDA API 共用同一入口，规则可脱离页面单测。
- **为什么声明式定义**：6 类审批 × 37 个字段若每类手写页面/接口/打印/移动卡片，会重现 v1 的 3,043 行组件。流程定义（状态/动作/角色/守卫/副作用）与表单 schema（字段/校验/权限/脱敏/分步/打印）各写一处，由通用 runtime/renderer 生成；**只覆盖审批与同类 CRUD，不追求图形化低代码/BPMN**，议价房间/看板等复杂交互仍手写。
- **为什么薄 UI + SSE**：Chrome 109 基线 + 约 550 台老机要求首屏 ≤100KB；v1 实测首屏 1.06MB gzip。SSR 表单无 JS 也能提交；htmx 只做局部刷新/确认。v1 议价 WS 实测只是“推变更→客户端重拉详情”（`negotiationClient.ts:278`），v2 用 **SSE**（EventSource 自动重连，服务端推“实体+版本变了”→ 客户端拉片段），失败降级 5–8s 轮询，**不再自建 WS hub**；LiveKit 自身信令仍走 `/livekit/`。
- **为什么适配器**：LiveKit 只管音视频（token/webhook/Egress），业务房间状态机不依赖它；未配置/权限拒绝时降级为“仅信令议价”。MinIO、通知、PDA 24 接口同样薄适配，便于替换和契约测试。
- **手机端**：与桌面同一套模板/内核/SSE，手机端必做议价房间与审批（§3.6）；不新增独立前端工程。

**技术选型（已定稿，无待确认项）**：

| 层 | 选型 | 依据 |
|---|---|---|
| 运行时 | **Node 24 LTS**（24.24.0，EOL 2028-04-30） | Node 20 已于 2026-04-30 EOL；Vitest 5.1.2 要求 `^22.12 \|\| ^24 \|\| >=26`，stylelint 18.3.0 要求 `^22.22 \|\| ^24.15 \|\| >=26`，node-pg-migrate 要求 Node ≥22.12、PG ≥15 |
| 后端 | **Fastify 5.12.10 + TypeScript** | 内置 schema 校验/序列化、pino 日志、插件体系；配套实测版本：@fastify/cookie 11.1.6、csrf-protection 8.0.2、rate-limit 11.3.1、helmet 13.2.1、static 11.0.0、multipart 10.1.10、swagger 9.10.0、swagger-ui 6.1.5 |
| 业务内核 | **`kernel/` + TS 显式状态机 + 命令处理器**（无重型工作流引擎） | 6 类审批 7 状态线性链，Camunda/Temporal 过重；规则可单测、并发安全、可审计 |
| 业务定义 | **TS 常量 + zod 表单 schema + 通用 renderer** | 一处定义生成列表/详情/表单/打印/移动卡片；不做图形化低代码 |
| 实时 | **SSE（`GET /api/v2/events`）+ EventSource + 轮询兜底**；多实例用 PG `LISTEN/NOTIFY` | 推“实体+版本”，不建 WS hub；EventSource 自动重连；nginx 关缓冲 |
| 异步任务 | **outbox 表 + 应用内 worker**（单实例 advisory lock 选主；`pg-boss` 仅作可选实现，S1 实测锁定版本） | 联动/通知与业务写入同事务，失败可重试，不引入消息队列 |
| 适配器 | **LiveKit（token/webhook/Egress 录制）、MinIO、通知、PDA API** | 手机不做录屏，RTC 可替换/降级；PDA 24 接口契约测试 |
| 校验 | **zod 4.6.7** + `@fastify/type-provider-zod 1.0.4`（需 zod ≥4.2、fastify ≥5.5） | 请求/响应/配置/表单 schema 统一校验 |
| 数据访问 | **pg 8.23.1 + 手写 Repository** | SQL 可审计；不引入重型 ORM |
| 迁移 | **node-pg-migrate 9.0.1**：TS 迁移（`export const up/down`，复杂 DDL 用 `pgm.sql()`），默认单事务 + advisory lock，账本表 `pgmigrations` | 取代 `.up.sql/.down.sql` 约定；CI 空库 up→down→up 演练 |
| 视图 | **Eta 4.6.2** + `@fastify/view` + 通用列表/详情/表单 renderer | 极简、无客户端运行时、输出纯 HTML；审批 6 类共用 renderer |
| 前端 | **htmx 1.9.12（锁定 1.9.x）+ 原生 CSS** | 1.9.x 官方仍在维护（SECURITY.md 标注 1.9.x 受支持）；实测 1.9.12 为 48,101 B / gzip 15,672 B，可被 ES2015 解析器解析、0 箭头函数、0 class、用 XHR 不用 fetch，Chrome 49 都能跑；2.0.11 需 ES2020、7 处箭头函数、296 处 const，不用 |
| 测试 | **Vitest 5.1.2**（单测 + 集成，PG service container）、**Playwright 1.66.1**（现代 Chromium 回归 + 截图）、真实 Chrome 109 手工验收 | Playwright 无法运行旧版 Chrome，旧内核以真机验收为准 |
| 日志 | **pino 10.4.0**（结构化 JSON，字段白名单脱敏） | 与 Fastify 原生集成 |
| 不引入 | 微服务、Kubernetes、消息队列、GraphQL、Tailwind 4、重型 ORM、SPA 框架、图形化低代码/BPMN 引擎、自建 WS hub | 业务逻辑优先，单实例低运维 |

### 2.2 目录结构（强制）

```
v2/
├─ server/
│  ├─ app.ts                # 组装 Fastify 实例、注册模块（≤150 行）
│  ├─ server.ts             # 启动入口（≤80 行，含优雅停机、outbox worker）
│  ├─ config/               # 环境变量校验（zod）、常量
│  ├─ kernel/               # 状态机、命令、事务、幂等、审计、outbox、事件
│  ├─ shared/               # 错误模型、分页、RBAC、PII、logger、共享类型
│  ├─ modules/
│  │  ├─ auth/              # routes.ts service.ts repository.ts schema.ts
│  │  ├─ approvals/
│  │  │  ├─ definitions/    # 6 类审批流程 + 表单 schema
│  │  │  └─ routes.ts service.ts repository.ts
│  │  ├─ negotiation/       # 手写房间状态机 + 命令 + repository
│  │  ├─ equipment/
│  │  ├─ workorders/
│  │  └─ ...（每个域一个目录，域内自包含）
│  ├─ adapters/             # livekit/ minio/ notification/ pda-api/
│  ├─ views/                # Eta 模板（layouts/ pages/ partials/ renderers/）
│  └─ db/
│     ├─ pool.ts
│     └─ migrations/        # node-pg-migrate TS 迁移
├─ public/                  # css/ htmx/ js/ img/（无打包或极简 esbuild）
├─ tests/                   # unit/ integration/ e2e/ domain/
├─ docs/
├─ Dockerfile
└─ package.json
```

**硬规则**：
1. 单文件 ≤400 行（硬上限 600，超出必须拆分；迁移文件与定义文件豁免）。
2. routes/controller 不得写 SQL；SQL 只允许出现在 `repository.ts`；跨模块调用只能走对方 `service` 公开接口，禁止直接读对方表。
3. **禁止 server 导入前端代码**；共享类型/纯函数放 `shared/`；用 dependency-cruiser 规则在 CI 中拦截（v1 实测 59 个前端模块被后端引用，必须从 S1 起杜绝）。
4. 路由注册必须声明权限点与 zod schema；未声明视为 lint 失败。
5. **业务规则只允许在 `kernel/` 与 `modules/*/definitions|service`；模板与 htmx 片段不得计算状态、拼装副作用或决定权限**。
6. **所有写操作走命令处理器（事务 + 幂等键 + 审计 + outbox）；HTTP、SSR 表单、PDA API 共用同一命令入口，禁止页面直接 PUT 整单**。
7. **审批流程与表单字段只在 `definitions/` 定义一次；6 类审批共用通用 renderer，不得各写一套页面**。
8. **外部能力只经 `adapters/`；业务模块不得直接 import `livekit-client` 或散落拼装 LiveKit 调用**。

### 2.3 数据规范（摘要，详版沿用 `data-persistence-refactor-plan.md` §2，已按论证修订）

1. **PG 唯一事实来源**：删除本地 JSON 回退；本地开发用 Docker PG 或 `APP_ENV=test` 测试库。
2. **列即字段**：所有查询/排序/过滤/统计/权限/唯一性字段建规范列并建索引；禁止整对象 `payload`。
3. `extra JSONB` 仅作登记白名单例外（只整取整存、永不查询），新增需评审。
4. 写操作必须落到具体行（INSERT/UPDATE/DELETE），禁止 `replaceAll` 整表重写；跨表写用事务。
5. **迁移版本化**：node-pg-migrate TS 迁移，账本 `pgmigrations`；迁移由 owner 角色（`medtech_v2_owner`）执行，运行期零 DDL（应用角色 `medtech_v2_app` 仅 DML）；CI 空库 up→down→up 演练。
6. **约束下沉 PG**：PK、NOT NULL、CHECK、UNIQUE、FK；金额 `NUMERIC(14,2)`，时间 `TIMESTAMPTZ`，枚举用 CHECK 或字典表；**CI 断言**：每表有 PK、业务关联列有 FK、无 `payload` 列。
7. 每张表必须有 `created_at`、`updated_at`；业务主键用 `TEXT`（沿用 `EQ-xxxx`/`WO-xxxx` 形式）或 `BIGSERIAL`（流水类）。
8. 单一 `registry.ts` 登记表/迁移/备份策略，不再维护双白名单。
9. 所有写操作走事务；审计日志与业务写入同事务（或 outbox 表）。
10. **认证会话独立 `auth_sessions` 表**（token hash、过期、IP/UA、轮换、登出失效），禁止 JSONB 文档 + 进程内整文档缓存（v1 实测 `auth_sessions.json` 2,066 B、`hydratedCache` 整文档覆盖写）。
11. **PG 角色级超时**（写进初始化/迁移脚本）：`medtech_v2_app` 角色 `statement_timeout=10s`、`idle_in_transaction_session_timeout=30s`、`lock_timeout=3s`；报表/导出角色单独放宽；连接池 max 10、`connectionTimeoutMillis` 5s。
12. 数据保留与备份：`pg_dump` 每日 + MinIO 归档；附件/录音对象存储生命周期规则。
13. **审批数据关系化**：`approval_applications`（公共列 + 状态 + `version`）+ 分类型明细表（6 类字段全部规范列）+ `approval_attachments` + `approval_audit_logs`；**不回到 `payload JSONB`**。
14. **幂等与并发**：写命令带 `idempotency_key`（`idempotency_keys` 表唯一约束，记录首次结果与过期时间）；业务表带 `version` 乐观锁；审批签批、议价轮次/报价用 `SELECT … FOR UPDATE`。
15. **outbox**：`outbox_events` 与业务写入同事务；worker 至少一次投递 + 消费幂等；失败重试、死信可查。
16. **流程/表单定义存代码**（TS + zod，随迁移版本化），不以 JSONB 运行时入库；运行实例、待办、审计在关系表。

### 2.4 API 规范

- **REST 风格**：`/api/v2/<module>/<resource>`，资源名复数；动作型接口用 `POST /<resource>/:id/<action>`。
- **统一响应包**：成功 `{ "success": true, "data": ..., "meta"?: { page, pageSize, total } }`；失败 `{ "success": false, "error": { "code": "EQUIPMENT_NOT_FOUND", "message": "中文提示", "details"?: ... } }`。
- **HTTP 状态码**：200/201/204；400 参数校验、401 未登录、403 无权限、404 不存在、409 冲突、422 业务规则、429 限流、500 内部错误（不泄露堆栈，沿用 `safeError.ts` 思路）。
- **错误码**：每个模块在 `schema.ts` 集中声明，全局唯一，如 `AUTH_INVALID_CREDENTIALS`、`WORKORDER_ALREADY_ACCEPTED`。
- **认证**：会话 Cookie（`HttpOnly; Secure; SameSite=Lax`）+ 服务端 `auth_sessions` 表。
- **CSRF**：Cookie 认证的写请求必须通过 `Origin` 严格匹配（与站点 Host 一致）；无 Origin（非浏览器客户端）时退回 `X-Requested-With` 自定义头校验；`SameSite=Lax`；可选 `@fastify/csrf-protection 8.0.2` 双提交 Token。**沿用 v1 已验证的 Origin + 自定义头做法并固化为规范**（v1 `authSessionEngine.ts` 已实现）。
- **限流**：Redis（不可用时进程内降级，与 v1 同策略；Redis 当前 `maxmemory-policy=noeviction`，只存限流/锁状态可接受）。
- **RBAC**：以**权限点（permission key）**为中心：`equipment:read`、`equipment:write`、`workorder:dispatch`…；角色 → 权限点映射表入库；接口注解声明所需权限点，单测覆盖“每个接口 × 每个角色”的允许/拒绝矩阵。
- **分页**：`page`/`pageSize`（默认 20，最大 200）+ 可选游标；返回 `meta.total`。
- **输入校验**：所有 body/query/params 用 zod schema 校验；拒绝未知字段（防脏数据）。
- **PII**：响应统一经 `maskPii` 处理，按权限决定是否返回明文；日志禁止记录明文手机号/身份证。
- **版本化**：`/api/v2/` 前缀；破坏性变更升 `/api/v3/`；非破坏性字段只增不改。
- **文档**：OpenAPI 3.1 由路由 schema 自动生成，`/api/v2/docs` 仅内网可访问。
- **页面路由**：SSR 页面路径 `/`、`/equipment`、`/workorders`…；htmx 局部刷新返回 HTML 片段，统一以 `HX-Request` 头区分，不返回整页。
- **命令型写接口**：动作接口 `POST /<resource>/:id/<action>`（如 `POST /api/v2/approvals/:id/decisions`、`POST /api/v2/negotiations/:id/quotes`）；请求带 `Idempotency-Key` 头（SSR 表单用隐藏字段 `idempotencyKey`）与 `version`；重复提交返回首次结果，版本冲突返回 `409 VERSION_CONFLICT`。
- **SSE 实时**：`GET /api/v2/events`（`text/event-stream`，Cookie 鉴权，按登录身份与权限过滤）；事件只含 `{entity, id, version, type}`，不推敏感数据；支持 `Last-Event-ID` 重连、15–20s 心跳；客户端收到事件后拉取当前片段；断线自动重连失败则降级 5–8s 轮询。多实例用 PG `LISTEN/NOTIFY` 扇出。
- **SSR 与 API 共用**：页面表单提交与 JSON API 调同一 service/命令；业务规则只在 service/kernel 一处实现。

### 2.5 安全规范

- **密码**：异步 `crypto.scrypt`（显式参数 N=2^15, r=8, p=1）或 `@node-rs/argon2 2.2.2`，二选一（避免原生模块在 Node 24 的预编译风险；v1 用 `scryptSync` + `timingSafeEqual`，可继承）；强制首次改密；登录失败锁定（Redis + 进程内降级）。
- **会话**：`auth_sessions` 表存 hash token、过期、IP/UA；登出即失效；会话轮换。
- **头部**：`CSP` **不含 `'unsafe-inline'`**（nonce 或外链脚本；v1 4 段内联脚本 6,895 字符必须清掉）；`X-Content-Type-Options`、`X-Frame-Options: DENY`、`Referrer-Policy`、`Permissions-Policy`、HSTS（仅 HTTPS）。**htmx 固定配置 `allowEval = false`、`allowScriptTags = false`、禁用 `hx-on:*` 内联 JS**（1.9.12 默认两者为 true，会逼出 `unsafe-eval`/内联脚本）；配置写入**外链** `public/js/htmx-init.js`（不写内联 `<script>`），CSP 断言见 `docs/medtech-os-v2-s1-gates.md` §3。
- **上传**：类型白名单 + 大小限制 + 病毒扫描占位（可接 ClamAV）；文件名随机化；对象键不可猜测；预签名 URL 短时效。
- **Webhook**：精确路由 + HMAC-SHA256 + 时间戳 ±300s + nonce 防重放 + fail-closed（沿用 v1 语音/草料经验）；LiveKit webhook 单独验签，只更新参会/录制状态，不直接改业务状态。
- **SSE/实时**：`/api/v2/events` 必须登录 + 按身份过滤事件；连接上限与单用户并发上限；心跳与超时断开；事件载荷不含手机号/金额等敏感明文；nginx 侧关闭代理缓冲。
- **依赖**：`npm audit` CI 门禁；锁定 `package-lock.json`；镜像按 sha256 digest 固定；生产镜像非 root、只读文件系统（沿用 v1 compose：`read_only: true`、`cap_drop: ALL`、`no-new-privileges`、`pids_limit`、`mem_limit`、json-file 50m×5）。
- **密钥**：只经环境变量/密钥文件，禁止入库/入日志；`.env` 权限 600。
- **TLS/证书**：TLS 1.2/1.3、ECDHE GCM/CHACHA（Chrome 109 兼容）；**无公网域名，纯内网 IP 访问**（10.200.0.30 等），自签 `MEDTECH OS Local Root CA`（至 2029-03-29，SAN 已含 10.200.0.30、192.168.93.112、172.16.1.126、127.0.0.1）内网可接受；客户端需导入该根 CA 到受信任根（Win7/Win10 一次导入，可用组策略下发）；不存在公网 TLS 终结问题。v2 入口继续用内网 IP + 自签证书，独立端口（如 `https://10.200.0.30:8443`）。

### 2.6 测试与质量门禁（CI 全绿才允许合并）

| # | 门禁 | 工具/做法 |
|---|---|---|
| 1 | 类型 + Lint | `tsc --noEmit` + eslint（flat config） |
| 2 | 单测 | Vitest：kernel 状态机、命令处理器、表单 schema、service 关键分支；覆盖率行 ≥70%，核心模块 ≥85% |
| 3 | 集成测试 | Vitest + 真实 PG（service container）；每模块 CRUD + 权限 + 错误码 + **并发签批/报价（双请求只成功一次）** + 幂等重试 + outbox 投递/重试 |
| 4 | 迁移演练 | **owner 角色跑 `up → down → up`，app 角色连库冒烟 + 越权 DDL 必须被拒（42501）+ 超时参数断言**（`docs/medtech-os-v2-s1-gates.md`）；断言每表有 PK、业务关联有 FK、无 `payload` 列；审批关系表/outbox/幂等表存在 |
| 5 | 业务规则矩阵 | 每个流程 × 状态 × 动作 × 角色 的允许/拒绝矩阵单测；不可达状态、非法动作、终态只读；OpenAPI 快照 + 每接口权限矩阵 |
| 6 | 依赖边界 | dependency-cruiser（细则见 `docs/medtech-os-v2-s1-gates.md`）：禁止 server 导入前端、禁止跨模块内部导入、**routes 禁止 import `pg`/`repository.ts`（只调 service）**、**modules 禁止直接 import `livekit-client`/`livekit-server-sdk`/`minio`（只走 adapters）**；Eta 模板禁用复杂逻辑（lint 扫描） |
| 7 | 行数门禁 | 单文件 ≤400 行（硬上限 600，迁移/定义文件豁免） |
| 8 | 兼容门禁 | 见 §3.4：stylelint + doiuse（`chrome >= 109`）、es-check（增强脚本 ES2019/ES2022 目标 `chrome109`）、首屏预算 gzip ≤100KB |
| 9 | e2e | Playwright（现代 Chromium）：登录 → 设备台账、报修工单、审批（含手机端）、通知、议价（含手机端 SSE/降级）、门户、积分各一条主路径 |
| 10 | 依赖安全 | `npm audit --omit=dev` |

### 2.7 部署与运维

- **并行隔离**：新库 `neondb_v2`、新容器 `medtech-app-v2`、新目录 `/opt/medtech-os-v2/deploy`（不碰 `/opt/medtech-os-deploy`）、独立角色 `medtech_v2_owner`（迁移/DDL）+ `medtech_v2_app`（仅 DML）、独立内网入口 `https://10.200.0.30:8443`；v2 验收前原入口（`https://10.200.0.30`）仍指 v1，**验收后切换的是内网入口**（无公网域名，不存在公网切流）。
- **静态资源与压缩**：nginx 直出 `public/` 静态资源：`gzip on; gzip_types text/css application/javascript application/json image/svg+xml; gzip_vary on; gzip_static on;`（有 brotli 模块则加 br）；**移除 v1 的 Node 进程内 `gzipSync` + `gzipCache`**；带 hash 的资源 `Cache-Control: public, max-age=31536000, immutable`；HTML `no-store`；API JSON 也走 gzip。
- **SSE 与异步任务**：nginx 对 `/api/v2/events` 单独 `proxy_buffering off; proxy_cache off; proxy_read_timeout 1h; add_header X-Accel-Buffering no;`，业务实时不配 WebSocket upgrade；**outbox worker 内置于应用进程（单实例 PG advisory lock 选主），SIGTERM 一并 drain**；多实例时再拆独立进程。
- **录制适配器**：LiveKit Egress 为可选服务（v1 `docker-compose.livekit.yml` 已含 egress 定义）；部署则录制落 MinIO，未部署则议价录制功能不可用并明确提示，**不退回浏览器 `MediaRecorder`/`getDisplayMedia`**。
- **切流**：发布脚本在健康检查通过后再 reload nginx；应用处理 SIGTERM 优雅停机（停止接新连接、drain 在途请求、关闭 PG 池与 outbox worker）；切流避开业务高峰（v1 在 20:27、20:42 两次切流出现 `upstream prematurely closed connection`）。
- **备份**：每日 `pg_dump` + MinIO 快照；保留 30 天。
- **回滚**：v2 自身镜像 tag；切公网前保留 v1 完整可用；切换后回滚 = nginx 切回 v1。
- **终端准备**（信息中心任务，S6 验收前完成）：约 250 台 Win7 批量安装 **Chrome 109** 离线包并核对版本；Win10 保持 22H2（Chrome 160 起不再支持 1809 以下版本）；XP 逐台确认用途并列入换机清单；抽样至少 1 台 Chrome 109 + 1 台 Win10 最新 Chrome 做验收。
- **v1 冻结收尾**：`HANDOVER.md` 止于 13.12（第 776 行），需补记门户移动端与语音模块；清理 `.30` `/tmp` 含凭据快照（`auth_credentials_before_cleanup*.json` 等）与旧 tgz、`docker builder prune`；`C:\Users\cuiww\.opencode\plan\medtech-os-credentials.md` 迁入密码管理器后删除。

---

## 3. 浏览器兼容方案（用户核心诉求）

### 3.1 终端现实与策略

| 终端 | 数量 | 浏览器现状 | 浏览器上限 | v2 策略 |
|---|---|---|---|---|
| Win10 | 约 300+ 台 | 主流 Chrome，可持续更新 | 最新版（Chrome 仍支持 Win10，要求 ≥1809；22H2 满足） | **完整功能 + 增强层**（实时刷新、图表、议价房间等） |
| Win7 | 约 250 台 | 部分仍为 Chrome 77（2019-09） | **Chrome 109**（2023-02-07 最后支持 Win7，Chrome 110 起要求 Win10+） | **主基线 Chrome 109 必须完整可用**；批量装 Chrome 109 离线包；Chrome 109 在 Win7 上不再有安全更新，靠内网隔离，建议列入年度换机计划 |
| XP | 极少 | Chrome 49 / Firefox 52 ESR | Chrome 49（2016-03） | **放弃**：不承诺、不做专门页面；建议换机或仅用纸质/旁路流程 |

**结论：v2 主应用支持基线 = Chrome 109**（Win7 上限），Win10 用最新 Chrome 获得完整增强体验；XP 不再作为设计约束。

### 3.2 为什么这个决策让架构更简单

- Chrome 109 已支持：CSS 变量、Grid、flex `gap`、`:is()`/`:where()`、`@layer`、`aspect-ratio`、`inset`、`overflow: clip`、`@property`、`dvh`、`:has()`、容器查询、ES2022（`?.`/`??`、class fields、top-level await）、`structuredClone`、`crypto.randomUUID`、`Object.hasOwn`、`findLast`、`Intl.Segmenter`。
- Chrome 109 **仍不支持**：`color-mix()`（111+）、`oklch()`（111+）、CSS nesting（112+）、View Transitions（111+）、`@starting-style`（117+）、`text-wrap: balance`（114+）、`field-sizing`（123+）、`subgrid`（117+）。
- 因此：**仍不选 Tailwind 4**（其官方基线 Chrome 111+，主题色依赖 `oklch`、透明度修饰符依赖 `color-mix`，v1 实测 CSS 里 `oklch(` 161 处、`color-mix(` 2,009 处，Chrome 109 依然不认识）；改用**原生 CSS + CSS 变量 + 手工令牌**，CI 禁用清单拦截。
- 前端路线（已收敛）：**路径 A = SSR（Eta 模板）+ htmx 1.9.12 + 原生 CSS + 通用 renderer**；**不做 SPA**（Vue/React SPA 方案否决：首屏约 1MB gzip、旧机代价高，且业务逻辑仍会回到组件层）。

| 维度 | SSR + htmx 1.9.12（已采用） | SPA（Vue 3 / React 18+）+ Vite（已否决） |
|---|---|---|
| Chrome 109 | 原生可用 | 可用，但需 Babel/legacy + CSS 门禁 |
| 首屏体积 | HTML ≤30KB + CSS ≤50KB + htmx gzip 15.7KB | v1 实测 modern 首屏 gzip 约 1.06MB |
| 旧机（约 550 台）体验 | 表格/表单直出，无 JS 也能提交 | 需解析 2MB+ JS，慢 |
| 富交互 | 增强岛按需加载（LiveKit 约 175KB gzip 动态 import）；议价房间/审批手机端必做 | 天然组件化，但规则易回流组件层 |
| 维护成本 | 一套前端 + 少量增强脚本 | 一套 SPA 框架 + 构建链 |
| 适用 | 台账/报修/审批/通知/门户（约 90% 页面） | 议价房间、看板、图表、拖拽 |

### 3.3 CSS / JS 规则

- **CSS 方案**：原生 CSS + CSS 变量 + 手工设计令牌 + PostCSS（autoprefixer + postcss-preset-env，按 `browserslist` 输出）；不用 Sass 也可（若用 Sass 则仅作编译期预处理，产物仍需过 doiuse）。
- **禁用清单（Chrome 109 以下）**：`color-mix()`、`oklch()`/`oklab()`/`lch()`、CSS nesting、`@starting-style`、`text-wrap: balance`、`field-sizing`、`subgrid`、View Transitions、`:has()` 之外的新选择器（`:has()` 可用但仅作增强）、`dvh/svh/lvh` 可用但需 `vh` 回退、`clamp()` 可用、`backdrop-filter` 需 `-webkit-` 前缀回退。Tailwind 4 整体禁用。
- **JS**：增强脚本用 esbuild 打包，`target: chrome109`；无构建的少量内联脚本必须 ES2019 语法；不使用 Web Bluetooth（BLE 打印由 PDA 原生 App 承担）；**Chrome 109 支持 WebRTC，议价房间 LiveKit 在桌面 Chrome 109 与手机端均可用**，但 `livekit-client`（约 647KB / gzip 175KB）必须动态 `import()` 按需加载，且需真机验证；无 LiveKit 配置或权限被拒时降级为“仅信令议价”；**业务实时用 SSE（EventSource 自动重连）+ 轮询兜底，不自建 WS hub；录制走服务端 Egress，浏览器不做 `MediaRecorder`/`getDisplayMedia`**；`fetch`、`ResizeObserver`、`IntersectionObserver` 均可用。
- **渐进增强**：所有业务功能必须在 Chrome 109 基线（无 JS 也能提交表单）可用；增强层（自动刷新、图表、拖拽、SSE 实时）检测到 Chrome 109 以下或特性缺失时降级为轮询/只读/服务端分页。
- **图标/字体**：内联 SVG 图标；系统字体栈，不加载外部字体/CDN。

### 3.4 兼容性验证门禁

1. `browserslist: ["chrome >= 109"]`（可加 `edge >= 109`）统一驱动 autoprefixer/PostCSS/stylelint；esbuild `target: chrome109`。
2. CI：stylelint + `doiuse` 扫描构建产物 CSS，命中禁用特性即失败；`es-check` 校验增强脚本语法；首屏预算（HTML+CSS+JS gzip ≤100KB）超限失败。
3. Playwright（现代 Chromium）做功能回归与截图；**不能**替代旧内核验证。
4. **真实 Chrome 109 验收**：在 .30 上用一台 Win7 + Chrome 109 真机（或虚拟机）执行验收清单：登录、台账查询、报修提交、派工接单、审批、通知、议价查看、门户浏览、导出打印。
5. 手工冒烟项：无 JS 提交表单、htmx 局部刷新、长表格分页、中文输入、打印样式。
6. **SSE 降级验收**：断网/阻断 `/api/v2/events` 10 秒后自动切 5–8s 轮询，恢复后重连；不出现重复提交（幂等键生效）。

---

### 3.5 移动端方案（2026-12-28 补充）

> 结论：**移动端拆成两条轨道，不把手机塞进桌面 SSR 页面**——① 普通手机/平板走 **响应式 Web**：与桌面同一套 Eta 模板 + 原生 CSS + htmx，手机视口下重排为卡片/底部导航，Android Chrome / Win10 手机均可；② **PDA 手持终端（Honeywell EDA55 等）走原生 Android 客户端**（Kotlin + Compose，`F:\Medtech OS\medtech-pda-android`，已 1.1.0，24 个 `/api/...` 接口），v2 只做 **API 兼容层**，PDA 不依赖 Web 页面；③ **XP/老机不涉及移动端**（Chrome 109 是桌面基线）。

**v1 现状（只读实测）**：

| 项 | 实测 |
|---|---|
| 移动相关组件 | 13 个文件；`MobileInspectionView.tsx` 2,801 行 / 147,520 B、`MobileCollaborationView.tsx` 851 行、`MobileBottomNav.tsx` 177 行、`MobileTableCardizer.tsx` 202 行、`MobileBlePanel.tsx` 183 行、`pda.ts` 301 行 |
| 响应式 CSS | `src/` 中 `@media (max-width: …)` 仅 **16 处 / 3 个文件**（`index.css`、`login-page.css`、`portal-page.css`）；`.pda-mode` 46 处；`mobile-` 前缀 50 处；但 **289 个 `.tsx` 含 Tailwind 响应式前缀**（`sm:`/`md:`/`lg:`）→ 依赖 Tailwind 4，Chrome 109 下不可用（同 §3.2） |
| 移动交互 | `MobileTableCardizer` 用 `MutationObserver` 在 ≤767px 把 `<table>` 自动转卡片（排除打印/A4/大屏）；`MobileBottomNav` 底部 5 键；`pda.ts` 做 UA 识别（Urovo/iData/Zebra/Honeywell 等）、`?pda=1` 强制、屏幕常亮、扫码提示音/振动、全屏；`mobileFullscreen.ts` 窄视口自动全屏 |
| 推送/通知 | 客户端有 `EventSource`（`App.tsx`、`VendorPortalView.tsx`）与 `new WebSocket`（议价、精臣打印桥）；`Notification.requestPermission` 1 处（`EngineerDispatchAlertModal.tsx`）；**无 Service Worker、无 PushManager、无 PWA 离线**；`manifest.webmanifest` 存在（standalone/fullscreen，无 SW） |
| PDA 原生端 | `medtech-pda-android`：Kotlin + Jetpack Compose（AGP 8.7.3 / Kotlin 2.0.21 / Compose BOM 2024.12.01），EDA55 专用，已移除 WebView 套壳；24 个接口（`/api/auth/login`、`/api/equipment`、`/api/equipment/scan-resolve`、`/api/work-orders/*`（pre-dispatch/dispatch/field-update/clinical-accept/issue-parts/discussion）、`/api/equipment/:id/repairs`、`/api/inspections`、`/api/inspections/mine`、`/api/approvals`、`/api/notices`、`/api/notices/:id/read`、`/api/spare-parts`、`/api/duty-roster`、`/api/lifecycle/risk-todos`、`/api/auth/me`、`/api/auth/change-password`、`/api/auth/logout`）；用 `Authorization: Bearer` + `X-Requested-With`；其余 Web 模块标记“规划中” |
| 缺口 | ① 无 PWA 离线/安装/推送；② 移动端样式依赖 Tailwind 4，与 Chrome 109 桌面基线同源问题；③ 手机端无专门扫码（摄像头/蓝牙）完整链路（BLE 打印在 `MobileBlePanel`，依赖 Web Bluetooth，旧内核不可用）；④ PDA 端“规划中”的 20+ 模块未实现；⑤ 无移动端自动化测试 |

**v2 移动端规范**：

| 层 | 规范 |
|---|---|
| 响应式 Web（主） | 与桌面同一套 SSR 模板：`<meta name="viewport" content="width=device-width, initial-scale=1">`；CSS 用 `@media (max-width: 768px)` 单断点 + 原生 Grid/Flex（Chrome 109 全支持）；表格在 ≤768px 由服务端直接渲染**卡片列表**（`<dl>` 或 `<div class="card">`），**不再用 JS `MutationObserver` 事后转卡片**（v1 的 `MobileTableCardizer` 是补丁式做法；服务端渲染可直接输出卡片，无 JS 也成立）；底部导航用纯 CSS + 链接；**不依赖 Tailwind 响应式前缀**（改用原生媒体查询） |
| 触控与输入 | 触控热区 ≥44px；输入框 `font-size:16px` 防 iOS 缩放；`inputmode` 数字/条码；扫码用 `<input autofocus>` 接收 PDA 键盘楔；拍照上传 `accept="image/*" capture` |
| 实时刷新 | htmx 轮询（`hx-trigger="every 10s"`）为主；**议价房间实时用 SSE（EventSource），断线自动重连并降级 5–8s 轮询（见 §3.6）**；看板等用 SSE 增强；**不依赖 Web Push**（内网无公网推送服务）；通知用站内消息 + 轮询未读数 |
| PWA | 可选增强：`manifest.webmanifest` 保留（standalone），**不承诺离线**；如需离线巡检，只做“最近列表缓存 + 提交队列”并在 v2 P1 单独立项（Service Worker 需 HTTPS + 自签 CA 信任，Chrome 109 支持但需真机验证） |
| PDA 原生端 | 继续用 `medtech-pda-android` 原生 App（不重写为 WebView）；v2 保持 **PDA 所需 24 个接口的路径/字段/语义向后兼容**（或提供 `/api/v2/pda/*` 适配层），PDA 端升级只改 `ApiClient.kt` baseUrl 与登录方式（Bearer）；PDA 的扫码、蓝牙打印、离线能力由原生端承担；**BLE 打印不进 Web 基线**（Web Bluetooth 仅 Chrome 56+ 且需 HTTPS，桌面 Chrome 109 可用但非必需） |
| 验收 | 移动端验收清单：Android Chrome（现代）+ Win10 手机/平板 + PDA 原生 App（EDA55 真机）；响应式 Web 在 360px/390px/768px 三档视口截图；无 JS 时卡片列表与表单可提交；PDA 24 个接口回归测试 |

**对 v2 范围的影响**：移动端不新增独立前端工程；PDA 端不在 v2 重写范围内（只做接口兼容）；**手机端必做议价房间与审批（见 §3.6），为 P0 手机端必过项**，在 S3/S4/S5 中落地并纳入真机验收。

---

### 3.6 手机端必做：议价房间 + 审批（路径 A 版，2026-12-28）

> 用户决定：**手机端必须做议价房间和审批**；架构按**路径 A（业务内核 + 声明式业务定义 + 薄 UI + 适配器）**收敛。议价房间与审批为 **P0 手机端必过项**，纳入 S3/S4/S5 范围与真机验收。手机端不再以“桌面增强”处理，但也不为手机单写一套业务逻辑：**同一内核、同一 SSE 事件、同一套响应式模板**。

**一、手机端议价房间（v1 实测 → 路径 A 规范）**

v1 实测（只读）：`src/components/negotiation/` 7 文件；`NegotiationRoom.tsx` 772 行用 **LiveKit（livekit-client ^2.26.3）**，`NegotiationDetailView.tsx` 1,821 行、`SunshineNegotiationView.tsx` 451 行、`NegotiationQuoteForm.tsx` 415 行、`NegotiationCreateModal.tsx` 479 行、`NegotiationArchiveSheet.tsx` 562 行；供应商侧 `VendorSunshineNegotiationView.tsx` 835 行也复用 `NegotiationRoom`。实时同步 `negotiationClient.ts:278` 同源 `WebSocket /api/negotiations/ws?sessionId=`，鉴权走 HttpOnly Cookie + Origin，**WS 断开自动降级 8s 轮询**（`negotiationClient.ts:343-363`）；服务端 `wsHub.ts` 上限 400 连接、30s 心跳、按院内/供应商身份分别构建视图（供应商收不到其他供应商报价与内部合议）。**构建产物实测**：`NegotiationRoom-*.js` 647,616 B / gzip 174,763 B（含 LiveKit SDK 1.56MB ESM / gzip 355KB，UMD 655KB / gzip 169KB）；`livekit-client` README 声明支持 Chrome（Windows/Android）；同源 `/livekit/` 反代已配置（`medtech-server.inc:94`），信令 `wss://<入口>/livekit`，媒体走 ICE/TCP 8080 + UDP 50000-50100；**未配置 LIVEKIT 时自动降级为“仅信令议价”（报价/计时/日志/等候室）**。

v2 规范（路径 A）：

| 能力 | 手机端（Android Chrome / iOS Safari 15+；桌面 Chrome 109 同等） | 实现要求 |
|---|---|---|
| 议价列表 / 详情 / 创建 / 报名签到 | **必做**，SSR 页面 + 卡片列表 | 服务端渲染，≤768px 卡片化，无 JS 可读可提交 |
| 报价（供应商提交正式报价） | **必做**，表单页 | `<form method="post">` + htmx 局部刷新；金额 `inputmode="decimal"`；提交前二次确认；**走议价领域命令**（PG 事务 + `SELECT … FOR UPDATE` + 幂等键），替代 v1 `roundNo` 顺序控制 |
| 实时同步 | **必做，SSE 为主、轮询兜底** | 统一 `GET /api/v2/events`（`text/event-stream`，Cookie 鉴权）；事件只带“实体 + 版本”，客户端收到后拉取当前片段；**断线/3 秒未连上自动切 5–8s 轮询**；`visibilitychange` 回前台立即刷新；**不建自建 WS hub**（LiveKit 自身信令仍走 `/livekit/`） |
| 音视频（LiveKit） | **必做但可降级**：手机端进房间后**默认关闭摄像头、仅音频**（省流量/省电），可手动开视频；弱网/权限拒绝/未配置时降级为信令议价（沿用 v1 降级提示） | **LiveKit 只作外部能力适配器**：`adapters/livekit` 负责 token/房间/参会状态/Webhook；业务房间状态机不依赖 LiveKit；`livekit-client` 仅进房间时动态 `import()`（首屏不加载约 647KB 包）；需真机验证 iOS Safari 15+（WebRTC、必须用户手势后才能 `play()`）与 Android Chrome；内网自签 CA 需手机安装根 CA，否则 WSS/摄像头权限会失败 |
| 等候室 / 合议 / 主持控制（准入、静音、暂停、开/关轮次、退回报价、结束） | **必做**，主持人手机可用 | 按钮 ≥44px，危险操作二次确认；**供应商隔离视图由服务端按身份构建**（沿用 v1 `wsHub` 按 viewer 分别构建 detail 的安全设计），事件不推其他供应商报价与内部合议 |
| 会签 / 归档 / 纪要 / 录制 | 会签 **必做**；纪要、录制为可选增强 | **录制改服务端 LiveKit Egress**（v1 部署已含 egress 可选服务与 `egress-webhook`），不依赖手机 `MediaRecorder`/`getDisplayMedia`；未部署 Egress 时录制不可用并明确提示；归档后只读（`409 ARCHIVED_READONLY`）沿用 v1 |
| 性能预算 | 手机端议价首屏（不含进入房间后的 LiveKit）gzip ≤100KB；进入房间后按需加载 LiveKit（gzip 约 175KB） | 房间页单独预算 ≤300KB gzip；3G/4G 弱网可进入 |

**二、手机端审批（v1 实测 → 路径 A 规范）**

v1 实测（只读）：`ApprovalsView.tsx` 3,043 行 / 179,037 B，51 处 Tailwind 响应式前缀、40 处 `grid-cols`；`approvalTypes.ts` 定义 **6 类审批**（`procurement_increase` 采购增配、`part_replacement` 高值配件更换、`scrap_disposal` 报废处置、`loan_extension` 应急调配延期、`overdue_filing` 超期服役备案、`return_factory_repair` 返厂大修）与 **7 个状态**（draft → pending_dept → pending_engineering → pending_committee → approved/rejected → archived）；`governanceRoutes.ts:918-1375` 仅 4 个接口：`GET /api/approvals`、`POST /api/approvals`、`PUT /api/approvals/:id`、`POST /api/approvals/:id/promote-project`；**`PUT` 是整单 `{...previous, ...patch}` 覆盖写**（1300 行），状态流转靠白名单 + 角色判断（908-916、1278-1298 行），无行锁/无版本号；前端审批动作在 `ApprovalsView.tsx:632-748` 本地改状态后由 `App.tsx` 批量 `PUT` 回写；**电子签名是伪实现**（`signatureUrl` 为 `${opName}_signature`，725 行）；无附件上传字段；AI 生成论证是前端写死文案（305-357 行，未调后端）。

v2 规范（路径 A）：

| 能力 | 手机端（必做） | 实现要求 |
|---|---|---|
| 我的待办 / 我发起的 / 流转中 / 已通过 / 已驳回 列表 | **必做** | SSR 卡片列表 + 顶部状态标签（`pending_me` / `my_submitted` / `in_progress` / `approved` / `rejected` / `all`，沿用 v1 筛选语义）；搜索、类型、紧急度筛选；服务端分页 |
| 审批详情（申请信息、预算池、比价、论证、附件、流转时间线） | **必做** | 详情页 SSR 直出；时间线用 `<ol>`；附件走预签名下载；金额/手机号按权限脱敏（沿用 v1 `maskMoneyDeep`/PII 思路） |
| 同意 / 驳回（含审批意见、快捷意见模板） | **必做** | 独立表单页或底部抽屉（原生 `<dialog>`，Chrome 109 支持）；意见必填（驳回必填、同意可选快捷模板）；提交 `POST /api/v2/approvals/:id/decisions`（命令型接口 + `Idempotency-Key`），**服务端事务内 `SELECT … FOR UPDATE` 校验节点角色 + 状态机 + 版本，并写入 `approval_audit_logs` 与 outbox 同事务**，杜绝 v1 的整单覆盖、并发覆盖与弱网重复签批 |
| 发起申请（6 类表单） | **必做**（`procurement_increase`、`part_replacement`、`scrap_disposal`、`loan_extension`、`overdue_filing`、`return_factory_repair` 全部 6 类） | **表单由 `modules/approvals/definitions/` 的 schema 驱动**（字段/校验/权限/脱敏/分步/打印/移动卡片一处定义）；字段落关系表：`approval_applications` + 分类型明细表 + `approval_attachments` + `approval_audit_logs`，不回到 `payload JSONB`；草稿可保存；附件拍照上传 `accept="image/*" capture`；校验字段与 v1 `formData` 37 字段对齐（按类型分组） |
| 审批链流转与联动 | 必做（服务端） | 状态机显式定义在 `definitions/`（状态/动作/角色/守卫/副作用），由 `kernel/` 通用 runtime 执行；终审通过联动（采购论证 → 项目台账、报废 → 报废处置单、超期备案 → 设备准用档案）改为**同事务 outbox + worker**，不再前端拼装 |
| 批量审批 | 可选（P1） | 如做，必须逐单校验、逐单审计，不做“一键全过” |
| 电子签名 | **不做伪签名**：v2 记录 `operator_id + 时间 + 意见` 即签批凭证；如需手签，用 `<canvas>` 签名板（Chrome 109 支持 Pointer Events）存 PNG 到 MinIO，P1 再立项 | 明确删除 v1 的 `${opName}_signature` 伪字段 |
| 推送/提醒 | 站内未读 + SSE 推送 + 30s 轮询兜底；不依赖 Web Push | 与 §3.5 一致 |

**三、对路线与范围的影响**

- **路径 A 收敛**：审批改为“声明式流程 + 表单 schema + 通用 renderer + 命令/幂等/行锁/审计/outbox”；议价改为“手写房间状态机 + 命令 + SSE + 轮询兜底 + LiveKit 适配器 + Egress 录制”。
- **实时**：业务实时统一 SSE（`/api/v2/events`），手机端与桌面同为一等公民；**不再要求议价房间 WebSocket**（仅 LiveKit 自身信令仍用 WSS）；SSE 不可用时自动降级 5–8s 轮询。
- **范围**：手机端必做议价房间与审批；S3（approvals）与 S5（negotiation）的验收标准包含手机端 360/390px 视口真机验收；S2 先用 1 类审批跑通内核样板再铺开 6 类。
- 新增验收清单（手机端必过）：① 手机登录 → 审批待办列表 → 打开详情 → 同意/驳回（带意见）→ 时间线更新；② 发起采购论证申请（含拍照附件）→ 提交 → 在“我发起的”可见；③ 手机进入议价房间（LiveKit 可用时音频互通、视频可选；不可用时信令议价）→ 供应商报价 → 主持人开/关轮次 → 会签 → 归档只读；④ 断网 10 秒后 SSE 自动降级轮询并在恢复后重连；⑤ 360px/390px 视口无横向滚动、按钮 ≥44px；⑥ 弱网双击/重试提交只产生一条审计记录（幂等生效）。

**四、风险提示**

1. **手机端 LiveKit 依赖内网自签 CA**：Android Chrome 对用户 CA 信任 WebSocket/WebRTC 的行为因版本而异，需真机验证；若不可行，手机端降级为“仅信令议价”（报价/计时/日志/会签仍完整），音视频留给桌面/会议室终端。
2. **iOS Safari 15+ 自动播放与 WebRTC**：必须用户手势触发 `play()`；建议手机端默认仅音频、点击“开启视频”再发布视频轨。
3. **声明式定义不要过度抽象**：只覆盖审批流程/表单与同类 CRUD；议价房间、派工看板等复杂交互手写；S2 先以 1 类审批（建议 `procurement_increase`）走通“定义 → renderer → 命令 → 行锁/幂等 → 审计/outbox → 手机端表单”再铺开 6 类。
4. **录制依赖 Egress**：Egress 需额外 CPU/内存与部署；未部署时议价录制不可用（明确提示），不退回手机浏览器录屏。
5. **范围增加**：手机端议价房间 + 审批完整可用，S3/S4/S5 各增加约 3–5 天移动端适配与真机验证，总计约 +1–1.5 周。

---

## 4. 领域模块划分（v2 范围，按 v1 现状收敛）

| 优先级 | 模块 | 范围（对照 v1 功能） |
|---|---|---|
| P0 | platform/kernel | 领域内核（状态机、命令、事务/行锁/版本/幂等、审计、outbox、SSE 事件）；声明式审批流程 + 表单 schema + 通用 renderer；适配器（LiveKit/MinIO/通知/PDA API） |
| P0 | auth / users / rbac | 登录、会话、密码、角色权限、审计 |
| P0 | master-data | 科室、人员、供应商、字典、设备分类 |
| P0 | equipment | 医械台账（含非医/固定资产只读视图）、设备详情、履历 |
| P0 | workorders | 报修、派工、接单、到场、完工、临床验收、工单池 |
| P0 | approvals / notices | 业务审批（6 类审批、7 状态；**声明式流程 + 表单 schema 驱动**；公共表 + 分型明细 + 附件 + 审计关系表；服务端状态机 + 行锁/版本 + 幂等 + 同事务审计/outbox；**手机端必做**列表/详情/同意驳回/发起/附件，见 §3.6）、通知公告 |
| P0 | attachments | 上传、下载、预签名 |
| P1 | inspections | 移动巡检、风险待办 |
| P1 | lifecycle | 维保、强检、计量、报废、应急调配、备件库存 |
| P1 | projects | 项目台账、重点项目监控、招标项目 |
| P1 | finance | 合同、发票、预算、固定资产、折旧 |
| P1 | negotiation | 阳光议价（会话、轮次、报价、日志、录音、会签、归档）；**手写房间状态机 + 命令**；实时 SSE + 轮询兜底；LiveKit 适配器（音视频可降级，录制走 Egress）；**手机端必做**：实时房间、报价、主持控制、会签（见 §3.6） |
| P1 | portal | 供应商协同门户、公开门户 |
| P1 | repair-incentive | 报修积分、榜单、兑换 |
| P2 | radiation / special-equipment / adverse-events / drg / training / duty-roster / usage / regulations / ops / wallboard / visual-recognition / caoliao / pda-api | 按需分期 |
| 搁置 | 语音来电（v1 已上线 `voice-20261227`） | **用户决定暂搁置**：最后改动不详、不纳入 v2 范围；v1 侧停止继续开发/联调，v2 未来如需再做另行立项 |

**每期范围**：P0 先上线（能替代 v1 核心日常），P1 补齐，P2 后置；每期独立验收。

---

## 5. 实施路线（规范蓝图通过后）

| 阶段 | 产出 | 周期（估算） |
|---|---|---|
| **S0 蓝图定稿**（本轮） | 本文件（路径 A 已定稿，无待确认项）；蓝图定稿后由**专职“v2 重写”会话**执行 S1，本会话只做 PM 督办与只读验收 | 已完成（2026-12-28） |
| **S1 工程骨架** | 仓库 `medtech-os-v2`、Fastify + TS 骨架、pg 连接池（含角色超时）、node-pg-migrate、zod 校验、错误模型、pino、**kernel 骨架（命令/幂等/审计/outbox/SSE）**、Eta 视图、htmx 1.9.12 静态资源、CI 十项门禁、Dockerfile（Node 24）、compose、测试库 | 4–6 天 |
| **S2 规范样板模块** | auth + rbac + audit 全链路（`auth_sessions` 关系表、CSRF、CSP 无内联）+ **审批内核最小样板**（1 类审批声明式定义 → renderer → 命令 → 行锁/版本/幂等 → 审计/outbox → SSR 表单/时间线/手机端），作为后续模块模板 | 1–1.5 周 |
| **S3 P0 模块** | master-data、equipment、workorders、approvals（6 类铺开）/notices、attachments | 3–4 周 |
| **S4 前端基线** | 原生 CSS 令牌 + 布局/表格/表单/弹层原语 + **通用 renderer（列表/详情/表单/打印/移动卡片）** + 登录/工作台/台账/工单/审批 SSR 页面；**手机端响应式基线（≤768px 卡片、底部导航、≥44px 热区）**；兼容门禁接入 CI | 3–4 周（可与 S3 并行部分） |
| **S5 P1 模块** | inspections、lifecycle、projects、finance、negotiation（**手写房间状态机 + 命令、SSE + 轮询兜底、LiveKit 适配器 + Egress 可选**、手机端议价房间）、portal、repair-incentive | 4–6 周 |
| **S6 并行部署与验收** | 新库新容器上线内网、Win7 批量装 Chrome 109、Chrome 109 真机验收、手机端真机验收、性能/安全测试、切换内网入口（无公网域名）、v1 转只读 | 1 周 |
| **S7 P2 模块** | 其余模块按需 | 持续 |

总计 P0 + 前端 + 并行上线约 **3 个月**（含手机端议价/审批 +1–1.5 周）；全部 P1 约 **4–5 个月**。每阶段产出可独立验收。

---

## 6. 不迁数据的具体安排

- 新库 `neondb_v2` 空库启动，仅由种子脚本写入**系统内置数据**：角色、权限点、默认管理员账号（首次登录强制改密）、字典（设备分类/科室可后续导入）、站点设置。
- 旧库 `neondb` 只读保留；v1 容器与镜像保留（回滚/对照），不再接受写入。
- 旧系统里的基础档案（设备 1366、人员 496）如院方后续需要，可另做一次性导入脚本（按 v2 规范校验后导入），不在本轮范围。

---

## 7. 决策点

**全部确认（2026-12-28），蓝图定稿。**

| 项 | 结论 |
|---|---|
| 架构路线 | **路径 A**：业务内核 + 声明式业务定义 + 薄 UI（SSR 表单 + htmx + 原生 CSS）+ 适配器；**不做 SPA、不做图形化低代码/BPMN、不自建 WS hub、手机不做浏览器录屏** |
| 旧系统冻结 | 冻结现状（镜像 `59ed8d4e4c61` + `app/` 工作区 + PG 快照），不再改动；最后改动清单不详，事后只读核对补记 |
| 数据 | 不迁旧数据；新库 `neondb_v2` 空库，仅种子写系统内置数据 |
| 运行方式 | 新库新容器并行、验收后切入口；**无公网域名，纯内网 IP + 自签 CA**，切换的是内网入口 |
| 终端 | XP 放弃；基线 Chrome 109；Win7 约 250 台批量装 Chrome 109；Win10 约 300+ 台用最新 Chrome |
| 技术栈 | Node 24 LTS；Fastify 5；TypeScript；node-pg-migrate；zod；pg + 手写 Repository；pino；Vitest + Playwright；outbox（可选 pg-boss，S1 锁定版本） |
| 前端 | SSR（Eta）+ htmx 1.9.12 + 原生 CSS + 通用 renderer；不选 Tailwind 4；图标内联 SVG；系统字体 |
| 实时 | SSE（`/api/v2/events`）+ EventSource + 5–8s 轮询兜底；LiveKit 仅音视频，录制走 Egress 适配器 |
| 审批 | 6 类/7 状态声明式流程 + 表单 schema；关系表（公共 + 分型明细 + 附件 + 审计）；命令型动作接口 + 幂等 + 行锁/版本 + 同事务审计/outbox；手机端必做 |
| 议价 | 手写房间状态机 + 命令；SSE + 轮询兜底；LiveKit 适配器可降级；手机默认音频、动态加载；手机端必做 |
| 实施方式 | **新建专职“v2 重写”会话**按阶段执行；**本会话只做 PM 督办与只读验收**，不写代码 |
| 语音来电 | **暂搁置**：最后改动不详，不纳入 v2 范围；v1 侧停止继续开发/联调 |
| 手机端 | **必做议价房间 + 审批**（用户 2026-12-28 决定）：响应式 Web + 议价房间 LiveKit 按需加载/可降级 + 审批服务端状态机；详见 §3.6 |
| 蓝图定稿 | **已定稿（2026-12-28，路径 A 收敛）**；S1 起由专职“v2 重写”会话按 §5 执行，本会话 PM 督办与只读验收 |

---

## 8. 本轮不做的事

- 不修改旧系统任何文件/容器/数据；不执行 `data-persistence-refactor-plan.md` 的 B0–B7（该方案作废/归档，v2 的规范以本蓝图 §2 为准）。
- 不写 v2 代码、不建库、不部署（等待蓝图评审通过）。
- 不对旧系统补做兼容修复（旧系统已冻结）。
- 不做 SPA（Vue/React 前端框架）；不做图形化低代码/BPMN 引擎；不自建 WebSocket 业务 hub（仅保留 LiveKit 自身信令）；不做手机浏览器录屏（`MediaRecorder`/`getDisplayMedia`）；不做 Web Push/离线 PWA；不做 AI 生成论证（v1 前端 mock）。

---

## 9. 修订记录（相对 2026-12-27 初版）

| # | 位置 | 修订内容 |
|---|---|---|
| 1 | §0、§3.1 | 终端策略改为“XP 放弃、支持基线 Chrome 109”；补 Win10 300+ / Win7 250 / XP 极少的数量与浏览器上限 |
| 2 | §1 | 事实修正：19 张表（18 张带 `payload`，非 20 张全带）；`app_json_stores` 51 行 351 kB（非 50 行）；补约束（PK 19/CHECK 0/FK 5/UNIQUE 2）、PG 参数、构建 CSS 实测、首屏 1.06MB gzip、CI 现状、认证/安全实测 |
| 3 | §2.1 | Node 20 LTS → **Node 24 LTS**；补选型依据与实测版本号 |
| 4 | §2.1、§2.3、§2.6 | 迁移由 `NNNN_name.up.sql/.down.sql` 改为 **node-pg-migrate TS 迁移 + `pgm.sql()` + `pgmigrations` 账本**；补 CI up/down/up 演练与约束断言 |
| 5 | §2.3 | 新增第 10 条（`auth_sessions` 独立表，禁止 JSONB 文档 + 整文档缓存）、第 11 条（PG 角色级 `statement_timeout=10s` / `idle_in_transaction_session_timeout=30s` / `lock_timeout=3s`） |
| 6 | §2.4 | CSRF 固化为 Origin 严格匹配 + 无 Origin 时 `X-Requested-With` + SameSite=Lax（沿用 v1 已验证做法） |
| 7 | §2.5 | 密码改为异步 scrypt（显式参数）或 `@node-rs/argon2` 二选一；CSP 去掉 `'unsafe-inline'`；htmx 固定 `allowEval=false`、`allowScriptTags=false`；补 TLS/证书说明 |
| 8 | §2.6 | CI 门禁从“若干项”扩为 10 项（含 dependency-cruiser、行数、兼容、首屏预算、约束断言） |
| 9 | §2.7 | 新增 nginx 静态直出 + `gzip_types` + `gzip_static`、移除 Node 进程内 gzipSync、优雅停机与切流顺序、容器加固沿用 v1、终端准备任务、v1 冻结收尾 |
| 10 | §3 | 整章重写：终端表、Chrome 109 能力边界、SSR+htmx 对比表、禁用清单（补 `@layer`、`oklch`、`color-mix`、`@property`、`:has()`、容器查询、nesting）、门禁（doiuse/es-check/首屏预算/真实 Chrome 109 验收） |
| 11 | §3.4 | 删除“Playwright 用 Chromium 历史版本近似验证”的表述，改为 Playwright 仅做现代回归 + 真实 Chrome 109 真机验收 |
| 12 | §5、§7 | 路线补终端准备；决策点收敛 |
| 13 | §0、§2.5、§2.7、§4、§5、§7 | 用户确认：新建专职会话实施 + 本会话 PM 督办；语音来电暂搁置（不纳入 v2，v1 侧停止开发/联调）；无公网域名、纯内网 IP + 自签 CA（客户端导入根 CA）；v1 冻结以“镜像 59ed8d4e4c61 + 工作区 + PG 快照”三者现状为准（最后改动不详，事后只读核对补记）；决策点仅剩前端路线与后端框架 2 项 |
| 14 | §3.5（新增） | 移动端方案：普通手机/平板走响应式 Web（同一套 SSR 模板 + 原生 CSS 媒体查询 + 服务端卡片列表，不用 Tailwind 响应式前缀、不用 MutationObserver 转卡片）；PDA 走原生 Android（`medtech-pda-android`，24 个接口兼容层，不重写 WebView）；实时刷新以 htmx 轮询为主、富交互用 WebSocket/SSE 增强；不承诺 Web Push/离线 PWA；补 v1 移动端实测（13 个文件、16 处媒体查询、289 个 tsx 依赖 Tailwind 响应式前缀、无 Service Worker） |
| 15 | §3.6（新增）、§3.3、§3.5、§4、§5 | 用户决定：**手机端必须做议价房间和审批**。新增 §3.6 手机端必做规范（议价房间：LiveKit 按需加载、手机默认仅音频、WS 实时 + 轮询兜底、主持控制/报价/会签手机可用；审批：6 类审批、7 状态、服务端状态机 + 行锁 + 同事务审计、`/api/v2/approvals/:id/decisions`、删除伪签名、拍照附件）；修正 §3.3 “不用 WebRTC/LiveKit” 表述；§3.5 实时刷新与范围影响改为议价房间/审批手机端必做；§4 approvals/negotiation 标注手机端必做；§5 S4/S5 补移动端任务；补 v1 实测（ApprovalsView 3,043 行 51 处响应式前缀、governanceRoutes 4 接口整单 PUT 覆盖、伪签名；NegotiationRoom 772 行 LiveKit 647KB/gzip 175KB、wsHub 400 连接、WS 降级 8s 轮询） |
| 16 | 全文（§0、§2.1–§2.7、§3.2–§3.6、§4、§5、§7、§8） | **用户拍板按路径 A 收敛，蓝图定稿**：业务内核（状态机/命令/事务/行锁/版本/幂等/审计/outbox）+ 声明式业务定义（6 类审批流程 + 表单 schema + 通用 renderer）+ 薄 UI（SSR + htmx + 原生 CSS）+ 适配器（LiveKit/MinIO/通知/PDA）；实时由自建 WebSocket 改为 **SSE（`/api/v2/events`）+ 轮询兜底**；审批数据关系化（公共表 + 分型明细 + 附件 + 审计）与命令型接口；议价录制改 **LiveKit Egress** 适配器、手机不做浏览器录屏；删除“前端路线/后端框架”待确认项，标记蓝图定稿；补 §8 不做清单 |
| 17 | §2.5、§2.6（细则另见 `docs/medtech-os-v2-s1-gates.md`、`docs/COLLABORATION.md`、`docs/PROGRESS.md`） | 用户确认 S1 开工前钉死 3 个细节风险门禁：① dependency-cruiser 增加 routes 禁 `pg`/`repository.ts`、modules 禁 `livekit-client`/`livekit-server-sdk`/`minio`（只走 adapters）、模板禁复杂逻辑；② CI 用 `medtech_v2_owner` 跑 up→down→up，再用 `medtech_v2_app` 冒烟 + 断言无 DDL 权限（42501）+ 三个超时参数生效；③ htmx 1.9.12 的 `allowEval=false`/`allowScriptTags=false` 写入外链 `htmx-init.js`，CSP 无 `unsafe-inline`/`unsafe-eval`，CI 断言无内联脚本与 `hx-on:*`。同步写入协作约定：main 受保护仅经 PR + CI 全绿；阶段分支；开发/PM 会话分工；共享记忆 `docs/PROGRESS.md`；敏感信息绝不入库（Private 仓库、`.gitignore`、仅 `.env.example`） |