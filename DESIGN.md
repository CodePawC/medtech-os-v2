---
version: alpha
name: "MEDTECH OS v2"
description: "医院设备与运营管理系统：设备台账、审批、工单、巡检、生命周期、项目/招标/阳光议价、财务、积分、供应商协同与系统管理，供医院管理员、工程师、审计员、只读用户与供应商日常使用。"
colors:
  primary: "#0e7490"
  primary-strong: "#155e75"
  primary-deep: "#0c4a5c"
  primary-soft: "#e0f2f7"
  primary-tint: "#f0f9fb"
  on-primary: "#ffffff"
  background: "#f4f7f9"
  surface: "#ffffff"
  surface-muted: "#e9f0f4"
  text: "#102a33"
  text-muted: "#5b6b76"
  border: "#dbe4ea"
  input-border: "#c3d2dc"
  success: "#16794a"
  success-soft: "#e3f5ec"
  warning: "#a15c00"
  warning-soft: "#fdf1dc"
  danger: "#b4232a"
  danger-soft: "#fbe8e9"
  info: "#0e7490"
  info-soft: "#e0f2f7"
typography:
  body:
    fontFamily: "'Microsoft YaHei', 'PingFang SC', 'Segoe UI', system-ui, sans-serif"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.6
  table-header:
    fontFamily: "'Microsoft YaHei', 'PingFang SC', 'Segoe UI', system-ui, sans-serif"
    fontSize: 13px
    fontWeight: 700
    lineHeight: 20px
    letterSpacing: "0.03em"
  caption:
    fontFamily: "'Microsoft YaHei', 'PingFang SC', 'Segoe UI', system-ui, sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 20px
  section-title:
    fontFamily: "'Microsoft YaHei', 'PingFang SC', 'Segoe UI', system-ui, sans-serif"
    fontSize: 17px
    fontWeight: 700
    lineHeight: 1.4
  page-title:
    fontFamily: "'Microsoft YaHei', 'PingFang SC', 'Segoe UI', system-ui, sans-serif"
    fontSize: 26px
    fontWeight: 700
    lineHeight: 1.25
  kpi-value:
    fontFamily: "'Microsoft YaHei', 'PingFang SC', 'Segoe UI', system-ui, sans-serif"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 1.15
    fontFeature: "tnum"
rounded:
  control: 10px
  input: 8px
  card: 12px
  dialog: 16px
  pill: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  xxl: 32px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
    height: 44px
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    borderColor: "{colors.primary}"
    rounded: "{rounded.control}"
    height: 44px
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    borderColor: "{colors.border}"
    rounded: "{rounded.input}"
    height: 44px
  card:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.border}"
    rounded: "{rounded.card}"
    padding: 16px
    shadow: "0 1px 2px rgb(16 42 51 / 0.05)"
  panel:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.border}"
    rounded: "{rounded.card}"
    padding: 16px
  table-row:
    height: 44px
  badge:
    rounded: "{rounded.pill}"
    padding: "2px 8px"
---

## Overview

- **Product:** MEDTECH OS v2 —— 医院设备与运营管理系统。管理设备台账、设备全生命周期（维保/强检/计量/报废/调配/备件）、报修工单、巡检与风险整改、审批流（六类申请）、项目台账与里程碑、招标与投标人、阳光议价、财务（合同/发票/预算/资产）、报修积分、通知公告、供应商协同与公开门户、基础档案与用户/角色。
- **Users and roles:** 系统管理员（admin，全部权限）、审计员（auditor，只读查看用户/角色/审计与业务数据）、工程师（engineer，设备台账维护与工单处理/派工）、只读用户（viewer，只读业务数据）、供应商（绑定 `portal_supplier_accounts`，仅供应商工作台与公开门户）。
- **Tasks:** 看工作台待办与通知；发起/审批/归档申请；建单、派工、验收、关闭工单；维护设备台账与生命周期记录；登记巡检与风险整改；维护项目/招标/议价；处理合同/发票/预算/资产；管理用户与基础档案。
- **Volume:** 医院级台账（设备数百至数千台、工单/审批/发票每月数百至上千条），列表分页显示，列表页需要按状态与关键字筛选。

Design intent: 熟悉、密实、克制。每个屏幕帮助人快速找到记录、安全地修改、看清需要关注的事。

## Colors

中性表面 + 一个青蓝主色（`--color-primary #0e7490`，hover/active 用 `--color-primary-strong #155e75`，焦点描边用 `--color-primary-deep #0c4a5c`）。主色只用于主按钮、链接、焦点、选中态与信息型徽标。次级文字用 `--color-muted`（白底对比度 ≥4.5:1）。状态色只表达状态（见 Status vocabulary）。所有颜色必须写成 `var(--color-*)`；透明用现代写法 `rgb(16 42 51 / 0.06)`。侧栏为深青蓝品牌渐变（`linear-gradient(180deg, #0d5a6d 0%, #0a3441 100%)`）——这是 v2 已声明的外壳例外，不要改成浅色侧栏。

## Typography

中文系统字体栈 `--font-sans: "Microsoft YaHei", "PingFang SC", "Segoe UI", system-ui, sans-serif`；等宽 `--font-mono`。正文与表格 0.9375rem（15px）、行高 1.6；表格 `th` 0.8125rem/700/letter-spacing 0.03em；页标题 `.hero h1` 1.625rem/700；区块 `h2` 1.0625rem/700；KPI 数字 2rem/700 + `tabular-nums`；说明文字 0.875rem/0.8125rem muted。界面文案用中文陈述句，不用全大写英文标签。

## Layout

- 外壳：左侧深青蓝侧栏 232px（`--sidebar-width`），顶栏 52px 白底（`--topbar-height`），内容区 `.page`，最大宽度 `--content-max: 1280px`，窄内容 `--content-narrow: 720px`，表单宽版 `.form-wide` 920px。
- 间距：4px 基准（`--space-1` 4 / `--space-2` 8 / `--space-3` 12 / `--space-4` 16 / `--space-5` 24 / `--space-6` 32）。
- 工作台：KPI 4 列网格（≤1100 与 ≤768 降 2 列）；主体 ≥1200px 两栏 `minmax(0, 1.6fr) minmax(0, 1fr)`（左：我的待办 + 我发起的；右：通知公告 + 工单池 + 模块入口），≤1199 单列；系统状态 `<details>` 跨两列置底。
- 列表页：`.cards.cards-list` 网格 `repeat(auto-fill, minmax(340px, 1fr))`，≤768 单列；筛选用 `.panel.filter-panel` + `.filters` + `.filter-actions`（按钮不得放进 `.field` 被拉宽）。
- 表单页：`.form-cols` 在 ≥1024px 双列网格，textarea/快捷模板/上传/复选行加 `.form-field-wide` 跨两列。
- 移动端 ≤768px：底部导航 56px（`--bottom-nav-height`），热区 ≥44px（`--touch-min`），360/390/768 无横向溢出。
- 密度：默认行高 44px 触控友好；表格行 padding 12px。

## Elevation & Depth

静态卡片/面板用 1px 边框 + 极轻 `--shadow-xs`；hover 卡片 `--shadow-md`；弹层、登录卡用 `--shadow-lg`。层级优先用 spacing → divider → tint → border → shadow，阴影最后用。

## Shapes

控件/按钮 10px（`--radius-md`），输入框 8px（`--radius-sm`），卡片/面板 12px（`--radius-lg`），KPI/登录卡/对话框 16px（`--radius-xl`），状态徽标与 chip 全圆角（`--radius-pill`）。不要用超大圆角（>16px 仅 pill）。

## Components

全部基于原生 CSS 与 `public/css/tokens.css` 的公共原语：`.button`（primary / secondary / neutral / ghost / danger）、`.card` / `.panel`、`.kv`、`.badge`、`.table-wrap`、`.form` / `.form-wide` / `.form-cols` / `.form-group` / `.form-field` / `.form-actions`、`.filters` / `.filter-panel` / `.filter-actions`、`.hero` / `.hero-actions`、`.action-bar`、`.empty`、`.pagination`、`.login-shell` / `.login-aside` / `.login-card`。不引入 Tailwind/React/shadcn 代码；外部 skill 的 React/Tailwind 片段只作设计规则参考，必须翻译为原生 CSS 类与令牌。模块专属样式放各自 `public/css/<module>.css`，只写页面差异，不重复公共原语。

## Icons

| | This app |
|---|---|
| Icon set | 内置内联 SVG 图标集：`server/views/partials/nav-icon.eta`，共 16 个命名图标（home / approvals / equipment / workorders / inspections / lifecycle / master-data / notices / projects / negotiations / portal / finance / incentive / health / docs / users），线性 24px、`stroke="currentColor"`、`stroke-width="2"`、`aria-hidden="true"`。不新增图标名、不引入图标库。 |
| In code | `<%~ include("../partials/nav-icon", { icon: item.icon }) %>`（侧栏）；页内操作优先文字按钮，必要时用同样 24px 线性内联 SVG。 |
| Sizes | 侧栏导航图标 24px；空态/未找到可用 32–40px 淡色图标。 |
| Buttons | 页头/工具栏/行内操作：图标 + 文字（或纯文字按钮）；表单与对话框按钮保持纯文字；图标-only 按钮必须有 `aria-label` 与 `title`。 |

同一动作始终用同一图标（当前 app 的集合里没有的图标不臆造，改用文字按钮）：

| Action | Icon |
|---|---|
| 首页/工作台 | `home` |
| 审批 | `approvals` |
| 设备台账 | `equipment` |
| 工单 | `workorders` |
| 巡检 | `inspections` |
| 生命周期 | `lifecycle` |
| 项目 | `projects` |
| 议价 | `negotiations` |
| 财务 | `finance` |
| 供应商协同 | `portal` |
| 积分 | `incentive` |
| 基础档案 | `master-data` |
| 通知公告 | `notices` |
| 用户 | `users` |
| 系统状态 | `health` |
| 接口文档 | `docs` |

## Shared patterns

每个屏幕都用这些。建一次、处处复用。不能遵循的屏幕要在 Decisions log 里写明原因。

| Pattern | This app |
|---|---|
| 分页 | 列表底部 `server/views/partials/pagination.eta`：`第 X / Y 页 · 共 N 条` + 上一页 / 下一页 `.button.button-secondary`。列表不使用 Load more 或无限滚动。 |
| 筛选条 | `server/views/partials/filter-field.eta` / `filter-select.eta` 放进 `section.panel.filter-panel` 的 `.filters`；按钮放 `.filter-actions`，绝不放进 `.field` 被 `flex: 1` 拉宽。同一筛选项在多个列表使用同一控件。 |
| 页头 | `.hero`：左侧 `h1` + `.lead`/`.muted`，右侧 `.hero-actions`（flex 换行 gap 8px）；顶层列表页不强制面包屑。 |
| 状态徽标 | `<span class="badge badge-<%= row.statusTone %>">`，tone ∈ `ok` / `warn` / `danger` / `info` / `muted`，始终显示文字标签（见 Status vocabulary）。 |
| 日期与数字 | `zh-CN`，时区 `Asia/Shanghai`；日期 `YYYY-MM-DD`，时间 `YYYY-MM-DD HH:mm`；金额 CNY 两位小数；数量千分位。格式化在 view-model/service 层完成，模板只展示字符串（check-templates 禁 `new Date`/`Date.now`）。 |
| 表格行 | `.table-wrap` 包裹 `<table>`，`th` 背景 `--color-surface-muted`、行 padding 12px、`tbody tr:hover td` 用 `--color-primary-tint`。 |
| 空/加载/错误 | 空态 `server/views/partials/empty-state.eta`（`.empty`）；表单错误 `form-error.eta`（`.form-error` role=alert）；工作台降级文案「审批数据暂时不可用」。 |
| 危险操作 | 删除/终止/取消/驳回等必须有确认，确认文案说明将改变什么；不得在提交前禁用保存按钮。 |

## Do's and Don'ts

- Do 保持列表页列表优先（列表卡片或表格），汇总数字放标签页计数或一行文字。
- Do 为每个数据区域设计首次使用、无结果、加载与错误状态。
- Do 保存按钮保持可用直到提交，并提示未保存更改。
- Do 保持模板只展示 view-model：禁 `switch(`、`new Date`、`Date.now`、`.map(`/`.filter(`/`.reduce(`、权限/金额/状态比较（`scripts/check-templates.mjs`）。
- Don't 使用全大写英文标签、彩色状态泛滥（每个状态一种颜色）、装饰性渐变/玻璃拟态/卡片套卡片/hover 上浮。
- Don't 在模板写内联 `<script>`、`style=""`、`on*=`、`hx-on`、`hx-vals="js:"`（CSP 禁止内联）。
- Don't 使用 Chrome 109 不支持的 CSS：`:has()`、CSS 嵌套、`color-mix()`、`oklch/oklab/lch`、`@layer`、`@property`、`dvh/svh/lvh`、`backdrop-filter`、`text-wrap: balance`、`field-sizing`、`subgrid`、`@view-transition`（`npm run check:compat`）。

## Locale

- Language: zh-CN（`<html lang="zh-CN">`）
- Currency: CNY，格式 `¥1,250.40`（`Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })`）；打印发票/收据金额同时用大写中文数字。
- Dates: `YYYY-MM-DD`，时间 `HH:mm`，日期时间 `YYYY-MM-DD HH:mm`，时区 `Asia/Shanghai`（v2 既有 view-model 已按 +08:00 手工偏移格式化）。
- 百分比与变化：`3.6%`，变化用 `signDisplay: 'exceptZero'`（`+3.6%` / `0%`），并标注对比周期。
- 搜索忽略大小写；中文不做拼音/去声调处理。
- 数字输入框在移动端保持 16px 字号防 iOS 缩放；手机号用 `type="tel"`。

## Status vocabulary

Tones: `ok`（成功/完成/有效）、`warn`（待处理/进行中/需关注）、`danger`（驳回/逾期/严重）、`info`（信息/进行中中性偏主色）、`muted`（草稿/已取消/已归档/停用）。每个状态都必须显示文字标签，不能只靠颜色。来源：各模块 `constants.ts` 的 `*_STATUS_LABELS` 与 `view-model` 的 `*Tone` 函数。

| Entity | Status | Tone |
|---|---|---|
| 审批 | 草稿 draft | muted |
| 审批 | 待科室审批 pending_dept | warn |
| 审批 | 待工程审批 pending_engineering | warn |
| 审批 | 待委员会审批 pending_committee | warn |
| 审批 | 已通过 approved | ok |
| 审批 | 已驳回 rejected | danger（`.badge-rejected` 复用 danger 色） |
| 审批 | 已归档 archived | ok |
| 设备 | 在库 in_stock | ok |
| 设备 | 在用 in_use | ok |
| 设备 | 维修中 under_repair | warn |
| 设备 | 借出 borrowed | warn |
| 设备 | 已报废 retired | muted |
| 工单 | 待派工 pending_dispatch | warn |
| 工单 | 已派工 dispatched | warn |
| 工单 | 已接单 accepted | ok |
| 工单 | 已到场 arrived | ok |
| 工单 | 已完工 completed | ok |
| 工单 | 临床已验收 clinically_accepted | ok |
| 工单 | 已关闭 closed | ok |
| 工单 | 已取消 cancelled | muted |
| 工单优先级 | 紧急 urgent | danger |
| 工单优先级 | 高 high | warn |
| 工单优先级 | 普通 normal / 低 low | muted |
| 巡检任务 | 待执行 pending | muted |
| 巡检任务 | 执行中 in_progress | warn |
| 巡检任务 | 已完成 completed | ok |
| 巡检任务 | 已取消 cancelled | muted |
| 巡检风险 | 待处理 open | danger |
| 巡检风险 | 处理中 processing | warn |
| 巡检风险 | 已整改 rectified | warn |
| 巡检风险 | 已验证 verified / 已关闭 closed | ok |
| 财务合同 | 履行中 active | info |
| 财务合同 | 部分开票 partially_invoiced | info |
| 财务合同 | 已全额开票 fully_invoiced | ok |
| 财务合同 | 即将到期 expiring_soon | warn |
| 财务合同 | 已归档 archived | muted |
| 财务发票 | 待核验 pending_verification | warn |
| 财务发票 | 已核验待付款 verified_pending_payment | info |
| 财务发票 | 财务核销中 writing_off | info |
| 财务发票 | 已支付归档 paid_archived | ok |
| 财务发票 | 已驳回 rejected | danger |
| 财务预算 | 编制中 draft | warn |
| 财务预算 | 已批准 approved | ok |
| 财务预算 | 执行中 executing | info |
| 财务预算 | 已关闭 closed | muted |
| 财务资产 | 在用 in_use | ok |
| 财务资产 | 闲置 idle | info |
| 财务资产 | 待报废 pending_scrap | warn |
| 财务资产 | 已处置 disposed | muted |
| 生命周期强检 | 计划中 planned | warn |
| 生命周期强检 | 已检定 certified | ok |
| 生命周期强检 | 已超期 overdue | danger |
| 生命周期强检 | 已停用 suspended | muted |
| 生命周期报废 | 草稿 draft / 已处置 disposed | muted |
| 生命周期报废 | 待审批 pending | warn |
| 生命周期报废 | 已批准 approved | ok |
| 生命周期报废 | 已驳回 rejected | danger |
| 生命周期借用 | 待审批 pending / 已批准 approved | warn |
| 生命周期借用 | 借用中 loaned / 已归还 returned | ok |
| 生命周期借用 | 已逾期 overdue | danger |
| 生命周期借用 | 已取消 cancelled | muted |
| 项目 | 立项规划 planning | muted |
| 项目 | 实施中 in_progress | info |
| 项目 | 已暂停 paused | warn |
| 项目 | 已完成 completed | ok |
| 项目 | 已取消 cancelled | danger |
| 里程碑 | 待开始 pending | muted |
| 里程碑 | 进行中 in_progress | info |
| 里程碑 | 已完成 done | ok |
| 里程碑 | 受阻 blocked | danger |
| 招标 | 招标计划 planned | warn |
| 招标 | 已公告/开标中/评标中 announced/opening/evaluating | info |
| 招标 | 已定标 awarded | ok |
| 招标 | 流标 failed / 已取消 cancelled | danger |
| 投标人 | 已邀请 invited | warn |
| 投标人 | 已投标/入围 submitted/shortlisted | info |
| 投标人 | 中标 won | ok |
| 投标人 | 资格不符 disqualified | danger |
| 投标人 | 未中标 lost | muted |
| 议价 | 草稿 draft | info |
| 议价 | 进行中 open | ok |
| 议价 | 已暂停 paused | warn |
| 议价 | 会签中 signoff | warn |
| 议价 | 已归档 archived | muted |
| 报价 | 已提交 submitted | ok |
| 报价 | 已退回 returned | warn |
| 通知公告 | 草稿 draft | warn |
| 通知公告 | 已发布 published | ok |
| 通知公告 | 已归档 archived | muted |
| 通知级别 | 紧急 urgent | danger |
| 通知级别 | 重要 important | warn |
| 通知级别 | 普通 normal | muted |
| 供应商 | 正常 active | ok |
| 供应商 | 已暂停 suspended | danger |
| 供应商订单 | 待确认 pending | warn |
| 供应商订单 | 已确认 confirmed / 已发货 shipped / 已送达 delivered | muted（`toneOf` 规则） |
| 供应商订单 | 已取消 cancelled | danger |
| 积分兑换 | 待审核 pending_review | warn |
| 积分兑换 | 已通过 approved / 已发放 issued | info |
| 积分兑换 | 已核销 verified | ok |
| 积分兑换 | 已驳回 rejected | danger |
| 积分兑换 | 已取消 cancelled | muted |
| 用户 | 启用 | ok |
| 用户 | 停用 | muted |

Tones 对应的 CSS 类：`.badge-ok`、`.badge-warn`、`.badge-danger`、`.badge-info`（当前定义在 projects/portal/incentive/finance/negotiation 各自 CSS，后续可统一收敛到 `tokens.css`，属 A 会话范围）、`.badge-muted`。

## Business rules

代码看不出来的屏幕规则：金额/税务、价格与折扣、审批限额、脱敏范围、谁能看/导出什么。屏幕需要这里没有的规则时，先问用户，或在回复里写明假设。替换下方示例。

| Area | Rule | Source |
|---|---|---|
| 审批脱敏 | 申请金额与联系电话仅在具备 `approval:decide`（admin/engineer）时完整显示，否则用 `maskMoney` / `maskPhone` 脱敏 | `server/modules/approvals/view-model.ts` `canSeeSensitive` |
| 审批流转 | 审批节点与可执行动作由 `approvalWorkflow` 状态机决定，模板不得自行判断状态或权限 | `server/modules/approvals/definitions/workflow.ts` |
| 权限 | 菜单与操作按钮可见性由 view-model 计算，模板只展示；`admin` 全权限，`auditor` 只读，`engineer` 设备/工单写权限，`viewer` 只读 | `server/shared/rbac.ts`、`server/shared/nav.ts` |
| 供应商隔离 | 供应商账号仅可见供应商工作台与公开门户，议价数据按供应商身份隔离 | `server/shared/nav.ts` `SUPPLIER_NAV_GROUPS`、`PERMISSIONS.PORTAL_SUPPLIER` |
| 设备只读 | 已报废/只读资产不可编辑（`equipment.readOnly` 时隐藏编辑入口） | `server/modules/equipment/page-model.ts` |
| 命名 | 仓库/文档/包用 `medtech-os-v2`，容器 `medtech-v2-*`，PG 库/角色 `medtech_v2*`；全仓禁止旧库名与旧容器名 | `scripts/check-naming.mjs` |

## Navigation

| Group | Modules |
|---|---|
| 总览 | 工作台 |
| 日常业务 | 审批中心、工单池、巡检管理、通知公告 |
| 设备资产 | 设备台账、生命周期、报修积分 |
| 经营协同 | 项目台账、阳光议价、财务管理、供应商协同、公开门户 |
| 系统 | 基础档案、用户管理、系统状态、接口文档 |
| 供应商协同（供应商账号） | 供应商工作台、公开门户 |

底部导航（≤768px，固定顺序）：首页、审批、设备、工单、档案；不足 2 项时补公开门户。

## Decisions log

| Date | Decision | Reason |
|---|---|---|
| 2027-01-01 | 采用「临床数据台」UI 2.0：深青蓝渐变侧栏 + 白底顶栏 + 12/16px 圆角 + 青蓝主色 `#0e7490` | 生产基线截图显示旧版层级扁平、卡片右侧大片空白、筛选按钮被拉宽、表单 5745px 高；见 `F:\Medtech OS\design-skills\UI-REDESIGN-20270101.md` |
| 2027-01-01 | 列表页由整宽卡片改为 `.cards-list` 多列网格，表单改 `.form-cols` 双列 | 同上（B–F 会话落地） |
| 2027-01-01 | 保持原生 CSS + Eta SSR + htmx，不引入 Tailwind/React/shadcn | v2 硬约束；外部 skill 的 React 片段只作设计规则参考 |
| 2027-01-01 | `enterprise-admin-ui` 的浅色侧栏、无渐变、4–8px 圆角默认值不覆盖 v2 已声明的外壳令牌 | 该 skill 的 anti-pattern 默认值针对通用后台；v2 的深青蓝外壳是产品已确认的品牌语言，属「task about some screens keeps the theme」的保留范围 |
