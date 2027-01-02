import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildHomeViewModel } from '../../server/modules/home/view-model.js';

/**
 * S4 前端基线门禁（纯静态/纯函数，无 DB / 无 IO 渲染）：
 * 1) 设计令牌与公共原语在 tokens.css 中定义；
 * 2) 移动端单断点（≤768px）+ 底部导航 + 跳过链接 + 44px 触控令牌；
 * 3) 模板零内联脚本/内联样式/hx-on，所有页面模板经 layout 渲染；
 * 4) base.eta 含 skip-link / main#main-content / 底部导航（不用 nav.tabs/.tab 类）/ 当前页 aria-current；
 * 5) 匿名访问 `/` 由路由层 302 到 `/login`（home.eta 不再有 anonymous 分支/「当前未登录」）；工作台首页加载 workbench.css（工作台特化）+ approvals.css，且不含已合并的 approval-forms.css。
 */

const read = (p: string): string => readFileSync(p, 'utf8');

describe('S4 设计令牌与公共原语（public/css/tokens.css）', () => {
  const css = read('public/css/tokens.css');

  it('令牌：颜色/间距/圆角/字体/阴影/内容宽度/触控/底部导航/层级', () => {
    const tokens = ['--color-bg', '--color-surface', '--color-text', '--color-primary', '--color-primary-strong', '--color-primary-soft', '--color-primary-tint', '--color-border', '--color-border-strong', '--color-danger', '--color-ok', '--color-warn', '--space-1', '--space-6', '--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--radius-pill', '--font-sans', '--font-mono', '--shadow-xs', '--shadow-sm', '--shadow-md', '--content-max', '--content-narrow', '--touch-min: 44px', '--bottom-nav-height', '--z-skip-link', '--z-bottom-nav'];
    for (const token of tokens) expect(css, `缺少令牌 ${token}`).toContain(token);
  });

  it('公共原语：按钮/表单/筛选/标签页/徽标/时间线/表格/打印/弹层/底部导航', () => {
    const selectors = ['.skip-link', '.topbar', '.topbar-env', '.brand', '.nav', '.nav a[aria-current="page"]', '.hero', '.hero-actions', '.cards', '.cards-list', '.card', '.panel', '.kv', '.empty', '.pagination', '.checklist', '.button', '.button-primary', '.button-secondary', '.button-neutral', '.button-ghost', '.button-danger', '.inline-form', '.form', '.form-wide', '.form-cols', '.form-field', '.form-field-wide', '.form-group', '.form-error', '.template-btn', '.filters', '.filter-panel', '.filter-actions', '.tabs', '.tab', '.tab-active', '.badge', '.badge-pending_dept', '.timeline', '.timeline-item', '.table-wrap', '.print-sheet', '.print-red', '.dialog', '.dialog::backdrop', '.bottom-nav'];
    for (const sel of selectors) expect(css, `缺少公共原语 ${sel}`).toContain(sel);
  });

  it('移动端单断点 ≤768px：底部导航显示、热区 ≥44px、输入 16px、body 预留底部导航高度', () => {
    expect(css).toContain('@media (max-width: 768px)');
    expect(css).toMatch(/\.bottom-nav\s*\{[^}]*display:\s*none/);
    const mobile = css.slice(css.indexOf('@media (max-width: 768px)'));
    expect(mobile).toMatch(/\.bottom-nav\s*\{[^}]*position:\s*fixed/);
    expect(mobile).toMatch(/\.bottom-nav a\s*\{[^}]*min-height:\s*var\(--bottom-nav-height\)/);
    expect(mobile).toMatch(/\.bottom-nav a\s*\{[^}]*min-width:\s*var\(--touch-min\)/);
    expect(mobile).toMatch(/body\s*\{[^}]*padding-bottom:\s*calc\(var\(--bottom-nav-height\)/);
    expect(css).toMatch(/\.form input,[\s\S]*?font-size:\s*1rem/);
    expect(css).toContain('@media print');
  });

  it('Chrome 109 兼容：无禁用清单特性（tokens + 全部模块 CSS）', () => {
    const files = readdirSync('public/css').filter((f) => f.endsWith('.css'));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const f of files) {
      const src = read(join('public/css', f));
      expect(src, `${f}: color-mix`).not.toMatch(/color-mix\s*\(/);
      expect(src, `${f}: oklch/oklab/lch`).not.toMatch(/\b(oklch|oklab|lch)\s*\(/);
      expect(src, `${f}: @starting-style`).not.toMatch(/@starting-style/);
      expect(src, `${f}: text-wrap balance`).not.toMatch(/text-wrap:\s*balance/);
      expect(src, `${f}: field-sizing`).not.toMatch(/field-sizing/);
      expect(src, `${f}: subgrid`).not.toMatch(/\bsubgrid\b/);
      expect(src, `${f}: @layer`).not.toMatch(/@layer\b/);
      expect(src, `${f}: @property`).not.toMatch(/@property\b/);
      expect(src, `${f}: 动态视口单位`).not.toMatch(/\d(dvh|svh|lvh)\b/);
      expect(src, `${f}: 无前缀 backdrop-filter`).not.toMatch(/(?<!-webkit-)backdrop-filter\s*:/);
    }
  });
});

describe('S4 布局与模板基线', () => {
  const base = read('server/views/layouts/base.eta');

  it('base.eta：skip-link、main#main-content、当前页 aria-current、纯 CSS+链接底部导航（不用 nav.tabs/.tab 类）', () => {
    expect(base).toContain('<a class="skip-link" href="#main-content">');
    expect(base).toContain('<main id="main-content" class="page">');
    expect(base).toContain('aria-current="page"');
    expect(base).toContain('<nav class="bottom-nav" aria-label="底部导航">');
    expect(base).not.toContain('nav tabs');
    expect(base).not.toContain('class="tab');
    expect(base).not.toContain('<form');
    // 底部导航由 it.nav.bottom 渲染（按权限可见项固定顺序；不再手写 show*Nav 条件；不含系统状态）
    const bottom = base.slice(base.indexOf('<nav class="bottom-nav"'));
    expect(bottom).toContain('for (const item of it.nav.bottom)'); expect(bottom).toContain('href="<%= item.href %>"'); expect(bottom).toContain('<%= item.label %>');
    expect(bottom).not.toContain('/api/health'); expect(bottom).not.toContain('showWorkordersNav');
  });

  it('base.eta：不再引用已合并的 approval-forms.css；保留 3 个外链 defer 脚本与条件模块 CSS 槽（含 workbenchCss）', () => {
    expect(base).not.toContain('approvalFormsCss'); expect(base).not.toContain('approval-forms.css');
    for (const slot of ['approvalsCss', 'masterDataCss', 'equipmentCss', 'nonMedicalCss', 'terminalsCss', 'fixedAssetsCss', 'ledgerCss', 'noticesCss', 'workordersCss', 'incentiveCss', 'usersCss', 'workbenchCss']) expect(base, `缺少 CSS 槽 ${slot}`).toContain(`it.assets.${slot}`);
    for (const slot of ['nonMedicalCss', 'terminalsCss', 'fixedAssetsCss', 'ledgerCss', 'workbenchCss']) {
      expect(base).toContain(`<% if (it.assets.${slot}) { %>`); expect(base).toContain(`<link rel="stylesheet" href="<%= it.assets.${slot} %>">`);
    }
    expect(base.split(/<script\b/i).length - 1).toBe(3);
  });

  it('全部页面模板：无内联脚本、无 on*= 事件、无 hx-on、无内联 style、无 <style> 块', () => {
    const dir = 'server/views/pages';
    const pages = readdirSync(dir).filter((f) => f.endsWith('.eta'));
    expect(pages.length).toBeGreaterThanOrEqual(19);
    for (const f of [...pages.map((p) => join(dir, p)), 'server/views/layouts/base.eta', 'server/views/layouts/auth.eta', 'server/views/partials/form-error.eta', 'server/views/partials/pagination.eta', 'server/views/partials/tabs.eta', 'server/views/partials/filter-field.eta', 'server/views/partials/filter-select.eta', 'server/views/partials/empty-state.eta', 'server/views/partials/brand-logo.eta', ...readdirSync('server/views/partials').filter((p) => p.startsWith('ledger-')).map((p) => join('server/views/partials', p))]) {
      const src = read(f);
      expect(src, `${f}: 内联 script`).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
      expect(src, `${f}: 内联 style 块`).not.toMatch(/<style\b/i);
      expect(src, `${f}: on*=`).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
      expect(src, `${f}: hx-on`).not.toMatch(/hx-on[:a-z-]*\s*=/i);
      expect(src, `${f}: 内联 style 属性`).not.toMatch(/\sstyle\s*=\s*["']/i); expect(src, `${f}: hx-vals js:`).not.toMatch(/hx-vals\s*=\s*["']js:/i);
    }
  });

  it('公共 partial：表单错误/分页/标签页/筛选字段/筛选下拉/空态', () => {
    expect(read('server/views/partials/form-error.eta')).toContain('<p class="form-error" role="alert"><%= it.error %></p>');
    const pag = read('server/views/partials/pagination.eta');
    expect(pag).toContain('第 <%= it.pagination.page %> / <%= it.pagination.totalPages %> 页（共 <%= it.pagination.total %> 条）');
    expect(pag).toContain('上一页'); expect(pag).toContain('下一页');
    expect(read('server/views/partials/tabs.eta')).toContain('tab-active');
    expect(read('server/views/partials/filter-field.eta')).toContain('placeholder="<%= it.field.placeholder %>"');
    expect(read('server/views/partials/filter-select.eta')).toContain('<option value="<%= opt.value %>"');
    expect(read('server/views/partials/empty-state.eta')).toContain('class="empty"');
    // P8-1 台账公共 partial（详细渲染断言见 tests/unit/shared-ledger-partials.test.ts）：表格结构 + 批量条不输出 form
    expect(read('server/views/partials/ledger-table.eta')).toContain('ledger-table-wrap'); expect(read('server/views/partials/ledger-batch-bar.eta')).not.toContain('<form');
  });

  it('表单模板动态属性使用条件块（不再用反引号拼接属性，避免 Eta 转义为 &quot;）', () => {
    for (const f of ['equipment-form.eta', 'master-data.eta', 'notices-form.eta', 'workorders-form.eta']) {
      const src = read(join('server/views/pages', f));
      expect(src, `${f}: 反引号拼接属性`).not.toMatch(/`\s*(maxlength|placeholder|readonly)/); expect(src, `${f}: 条件 maxlength`).toContain('<% if (field.maxLength) { %> maxlength="<%= field.maxLength %>"<% } %>');
    }
    expect(read('server/views/pages/equipment-form.eta')).toContain('<% if (field.readOnly) { %> readonly<% } %>');
  });

  it('列表页复用 partial（分页/空态/标签页/筛选）并保留卡片类与 id 前缀', () => {
    const approvals = read('server/views/pages/approvals-list.eta');
    expect(approvals).toContain('include("../partials/pagination"');
    expect(approvals).toContain('include("../partials/tabs"');
    expect(approvals).toContain('include("../partials/filter-field"');
    expect(approvals).toContain('class="card approval-card"');
    expect(approvals).toContain('id: "filter-type"');
    expect(approvals).toContain('button button-primary">应用筛选');

    const equipment = read('server/views/pages/equipment-list.eta');
    expect(equipment).toContain('include("../partials/pagination"');
    expect(equipment).toContain('class="card equipment-card"');
    expect(equipment).toContain('id: "eq-category"');

    const master = read('server/views/pages/master-data.eta');
    expect(master).toContain('include("../partials/pagination"');
    expect(master).toContain('class="card master-card"');
    expect(master).toContain('id: "master-q"');

    const notices = read('server/views/pages/notices-list.eta');
    expect(notices).toContain('include("../partials/pagination"');
    expect(notices).toContain('class="card notice-card');
    expect(notices).toContain('class="notice-title-link"');

    const workorders = read('server/views/pages/workorders-list.eta');
    expect(workorders).toContain('include("../partials/pagination"');
    expect(workorders).toContain('class="card wo-card"');
    expect(workorders).toContain('id: "filter-priority"');
  });

  it('审批模板挂上特化类（approval-detail / approval-form / approval-decide / approval-print-actions）', () => {
    expect(read('server/views/pages/approval-detail.eta')).toContain('class="hero approval-detail"');
    expect(read('server/views/pages/approval-form.eta')).toContain('class="hero approval-form"');
    expect(read('server/views/pages/approval-decide.eta')).toContain('class="hero approval-decide"');
    const print = read('server/views/pages/approval-print.eta');
    expect(print).toContain('class="approval-print-actions"');
    expect(print).toContain('data-print-trigger');
  });

  it('工作台样式：workbench.css 定义工作台特化（首页工作台加载 workbench.css + approvals.css，mustChangePassword 不加载；匿名 / 由路由层 302 到 /login）', () => {
    const workbenchCss = read('public/css/workbench.css');
    for (const cls of ['.workbench-hero', '.workbench-stats', '.workbench-stat-grid', '.workbench-stat', '.workbench-stat-value', '.workbench-grid', '.workbench-col', '.workbench-compact', '.workbench-list', '.workbench-item', '.workbench-main', '.workbench-title', '.workbench-meta', '.workbench-head', '.workbench-entries', '.workbench-status summary', '.workbench-cards']) {
      expect(workbenchCss, `workbench.css 缺少 ${cls}`).toContain(cls);
    }
    // 原 approvals.css 的 .workbench-* 规则保留（不删除），由后加载的 workbench.css 覆盖
    const approvalsCss = read('public/css/approvals.css');
    for (const cls of ['.workbench-list', '.workbench-item', '.workbench-entries', '.workbench-status summary', '.workbench-cards']) {
      expect(approvalsCss, `approvals.css 应保留 ${cls}`).toContain(cls);
    }
    // 匿名 `/` 不再渲染首页（路由层 302 到 /login）：home.eta 不含匿名/系统状态分支；必须保留 mustChangePassword 与 workbench 分支
    const home = read('server/views/pages/home.eta');
    expect(home).not.toContain("mode === 'anonymous'"); expect(home).not.toContain('当前未登录'); expect(home).not.toContain('aria-labelledby="checks-title"');
    expect(home).toContain("it.mode === 'mustChangePassword'"); expect(home).toContain('class="hero workbench-hero"'); expect(home).toContain('it.user.displayName');
    const mustChange = buildHomeViewModel({ APP_ENV: 'test' }, true, { displayName: '系统管理员', mustChangePassword: true });
    expect(mustChange.navKey).toBe('home');
    expect(mustChange.assets.approvalsCss).toBeUndefined();
    expect(mustChange.assets.workbenchCss).toBeUndefined();
    const wb = buildHomeViewModel({ APP_ENV: 'test' }, true, { displayName: '工程师', mustChangePassword: false }, {
      principal: { userId: 'U1', role: 'engineer', permissions: ['approval:read', 'approval:create', 'notice:read', 'workorder:read', 'workorder:write', 'auth:change-password'] },
      pending: { items: [], total: 0 },
      submitted: { items: [], total: 0 },
    });
    expect(wb.assets.approvalsCss).toBe('/public/css/approvals.css');
    expect(wb.assets.workbenchCss).toBe('/public/css/workbench.css');
    expect(wb.assets).not.toHaveProperty('approvalFormsCss');
  });

  it('UI 2.0 临床数据台：外壳/页头/公共类（侧栏渐变、顶栏 52px + 环境 pill、hero flex、cards-list、form-cols、filter-panel/actions、table-wrap、form-wide 920px）', () => {
    const css = read('public/css/tokens.css');
    // 侧栏：深青蓝微渐变 + 右侧细线；分组标题小号半透明；hover 8%；aria-current 16% + 3px 白条 + 700
    expect(css).toMatch(/\.sidebar\s*\{[^}]*background:\s*linear-gradient\(180deg,\s*#0d5a6d 0%,\s*#0a3441 100%\)/);
    expect(css).toMatch(/\.sidebar\s*\{[^}]*box-shadow:\s*1px 0 0 rgb\(255 255 255 \/ 0\.06\)/);
    expect(css).toMatch(/\.nav-title\s*\{[^}]*color:\s*rgb\(255 255 255 \/ 0\.55\)[^}]*font-size:\s*0\.6875rem[^}]*font-weight:\s*700[^}]*letter-spacing:\s*0\.1em/);
    expect(css).toMatch(/\.nav a:hover\s*\{[^}]*background:\s*rgb\(255 255 255 \/ 0\.08\)/);
    expect(css).toMatch(/\.nav a\[aria-current="page"\]\s*\{[^}]*background:\s*rgb\(255 255 255 \/ 0\.16\)[^}]*font-weight:\s*700[^}]*box-shadow:\s*inset 3px 0 0 #fff/);
    // 顶栏：52px 高变量、白底、底 1px border、无阴影；环境 pill 仅桌面（≤768 隐藏）
    expect(css).toMatch(/\.topbar\s*\{[^}]*min-height:\s*var\(--topbar-height\)[^}]*border-bottom:\s*1px solid var\(--color-border\)[^}]*background:\s*var\(--color-surface\)/);
    expect(css).not.toMatch(/\.topbar\s*\{[^}]*box-shadow/);
    expect(css).toContain('--topbar-height: 52px');
    expect(css).toMatch(/\.topbar-env\s*\{[^}]*display:\s*inline-flex[^}]*border-radius:\s*var\(--radius-pill\)/);
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.topbar-env\s*\{[^}]*display:\s*none/);
    expect(base).toContain('<span class="topbar-env"><%= it.environment %></span>');
    expect(css).toMatch(/\.footer\s*\{[^}]*color:\s*var\(--color-muted\)[^}]*font-size:\s*0\.8125rem/);
    // 页头 flex + hero-actions + ≤768 纵向堆叠
    expect(css).toMatch(/\.hero\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*wrap[^}]*align-items:\s*flex-end[^}]*justify-content:\s*space-between[^}]*gap:\s*var\(--space-3\)/);
    expect(css).toMatch(/\.hero h1\s*\{[^}]*font-size:\s*1\.625rem[^}]*font-weight:\s*700/);
    expect(css).toMatch(/\.hero-actions\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*wrap[^}]*gap:\s*8px/);
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.hero\s*\{[^}]*flex-direction:\s*column/);
    // 公共类：cards-list / form-cols / form-field-wide / filter-panel / filter-actions / table-wrap / form-wide 920
    expect(css).toMatch(/\.cards-list\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(340px,\s*1fr\)\)[^}]*gap:\s*var\(--space-4\)[^}]*align-items:\s*start/);
    expect(css).toMatch(/@media \(min-width: 2000px\)\s*\{\s*\.cards-list\s*\{[^}]*minmax\(380px,\s*1fr\)/);
    expect(css).toMatch(/@media \(min-width: 1024px\)\s*\{\s*\.form-cols\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)[^}]*gap:\s*0 var\(--space-4\)[\s\S]*?\.form-field-wide\s*\{[^}]*grid-column:\s*1 \/ -1/);
    expect(css).toMatch(/\.filter-panel h2\s*\{[^}]*color:\s*var\(--color-muted\)[^}]*font-size:\s*0\.8125rem[^}]*font-weight:\s*700[^}]*letter-spacing:\s*0\.04em/);
    expect(css).toMatch(/\.filter-actions\s*\{[^}]*display:\s*flex[^}]*flex:\s*0 0 auto[^}]*align-self:\s*flex-end[^}]*gap:\s*8px/);
    expect(css).toMatch(/\.table-wrap\s*\{[^}]*border-radius:\s*var\(--radius-lg\)/);
    expect(css).toMatch(/\.table-wrap th\s*\{[^}]*background:\s*var\(--color-surface-muted\)[^}]*font-size:\s*0\.8125rem[^}]*font-weight:\s*700[^}]*letter-spacing:\s*0\.03em/);
    expect(css).toMatch(/\.table-wrap th,\s*\.table-wrap td\s*\{[^}]*padding:\s*var\(--space-3\)/);
    expect(css).toMatch(/\.table-wrap tbody tr:hover td\s*\{[^}]*background:\s*var\(--color-primary-tint\)/);
    expect(css).toMatch(/\.form-wide\s*\{[^}]*max-width:\s*920px/);
    // 视觉令牌：新色值/圆角/阴影
    for (const t of ['--color-bg: #f4f7f9', '--color-border: #dbe4ea', '--color-text: #102a33', '--color-muted: #5b6b76', '--radius-xl: 16px', '--shadow-xs:', '--color-primary-tint:', '--color-border-strong:']) expect(css, `缺少 UI2 令牌 ${t}`).toContain(t);
  });

  it('UI 2.0 工作台：两栏网格 / KPI 2rem / tone 色条浅底 / 紧凑通知 / 2 列磁贴 / 响应式', () => {
    const wb = read('public/css/workbench.css');
    expect(wb).toMatch(/\.workbench-grid\s*\{[^}]*display:\s*grid[^}]*align-items:\s*start/);
    expect(wb).toMatch(/@media \(min-width: 1200px\)\s*\{\s*\.workbench-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1\.6fr\)\s*minmax\(0,\s*1fr\)/);
    expect(wb).toMatch(/\.workbench-stat-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
    expect(wb).toMatch(/\.workbench-stat-value\s*\{[^}]*font-size:\s*2rem[^}]*font-weight:\s*700[^}]*font-variant-numeric:\s*tabular-nums/);
    expect(wb).toMatch(/\.workbench-stat\s*\{[^}]*padding:\s*16px 20px[^}]*border-left:\s*4px solid/);
    for (const [tone, token] of [['primary', '--color-primary-tint'], ['warn', '--color-warn-soft'], ['ok', '--color-ok-soft']]) expect(wb).toMatch(new RegExp(`\\.workbench-stat-${tone}\\s*\\{[^}]*border-left-color:\\s*var\\(--color-${tone}\\)[^}]*background:\\s*var\\(${token}\\)`));
    expect(wb).toMatch(/\.workbench-entries\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(wb).toMatch(/\.workbench-compact\s*\{[^}]*display:\s*flex/);
    expect(wb).toMatch(/@media \(max-width: 1100px\)\s*\{\s*\.workbench-stat-grid\s*\{[^}]*repeat\(2,/);
    expect(wb).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.workbench-stat-grid\s*\{[^}]*repeat\(2,/);
    // home.eta：工作台两栏结构 + 保留全部断言锚点
    const home = read('server/views/pages/home.eta');
    for (const s of ['class="hero workbench-hero"', 'class="workbench-grid"', 'class="workbench-col"', 'class="hero-actions"', 'aria-labelledby="stats-title"', 'aria-labelledby="pending-title"', 'aria-labelledby="submitted-title"', 'aria-labelledby="notices-title"', 'aria-labelledby="workorders-title"', 'aria-labelledby="entries-title"', 'class="panel workbench-compact"', '<details class="panel workbench-status">', '<summary>系统状态</summary>', 'workbench-stat-value"><%= stat.value %></strong>', '<h1 id="home-title"><%= it.heading %></h1>', '已登录：<strong><%= it.user.displayName %></strong>', 'action="/logout"']) expect(home, `home.eta 缺少 ${s}`).toContain(s);
    // 降级提示由 view-model 常量渲染（home.eta 经 it.workbench.warning 输出）
    expect(home).toContain('it.workbench.warning');
    expect(read('server/modules/home/view-model.ts')).toContain('审批数据暂时不可用');
  });

  it('现代医疗青蓝 P1：新令牌、侧栏分组导航、内联 SVG 图标、登录卡片与响应式外壳', () => {
    const css = read('public/css/tokens.css');
    for (const token of ['--sidebar-width: 232px', '--color-primary-deep', '--shadow-lg', '--topbar-height', '--color-primary-soft', '--color-danger-soft', '--color-warn-soft', '--color-ok-soft']) {
      expect(css, `缺少新令牌 ${token}`).toContain(token);
    }
    for (const sel of ['.app-shell', '.sidebar', '.app-body', '.nav-group', '.nav-title', '.nav a svg', '.login-shell', '.login-card']) {
      expect(css, `缺少新原语 ${sel}`).toContain(sel);
    }
    // 侧栏桌面固定宽、移动端隐藏；登录页隐藏侧栏/底部导航
    expect(css).toMatch(/\.sidebar\s*\{[^}]*width:\s*var\(--sidebar-width\)/);
    expect(css).toMatch(/\.nav a svg\s*\{[^}]*width:\s*24px/);
    expect(css).toMatch(/\.nav a svg\s*\{[^}]*height:\s*24px/);
    expect(css).toMatch(/\.login-shell\s*\{[^}]*display:\s*flex/);
    expect(css).toMatch(/\.login-shell\s*\{[^}]*min-height:\s*100vh/);
    expect(css).not.toMatch(/\.login-shell\s*\{[^}]*position:\s*fixed/);
    expect(css).not.toMatch(/\.login-shell\s*\{[^}]*inset:\s*0/);
    expect(css).toMatch(/\.login-card\s*\{[^}]*margin:\s*auto/);
    expect(css).not.toContain(':has(');
    // base.eta：侧栏 nav.nav 由 it.nav 分组渲染（不再手写 show*Nav）；固定品牌 + 每项内联 SVG（图标在 partials/nav-icon.eta）
    expect(base).toContain('<aside class="sidebar"');
    expect(base).toContain('<nav class="nav" aria-label="主导航">');
    expect(base).toContain('<div class="brand">');
    expect(base).toContain('<div class="sidebar-brand">');
    expect(base).not.toContain('<div class="brand"><%= it.title %></div>');
    expect(base).not.toContain('<div class="sidebar-brand"><%= it.title %></div>');
    for (const s of ['for (const group of it.nav.groups)', 'for (const item of group.items)', '<p class="nav-title"><%= group.title %></p>', 'href="<%= item.href %>"', 'include("../partials/nav-icon", { icon: item.icon })', '<span><%= item.label %></span>', 'aria-current="page"']) expect(base, `侧栏缺少 ${s}`).toContain(s);
    expect(base).not.toContain('it.show');
    for (const group of ['总览', '日常业务', '设备资产', '经营协同', '系统']) expect(read('server/shared/nav.ts'), `nav.ts 缺少分组 ${group}`).toContain(`title: '${group}'`);
    // 每个桌面导航项都带内联 SVG（图标拆在 partials/nav-icon.eta，含全部 16 个图标）
    const nav = base.slice(base.indexOf('<nav class="nav"'), base.indexOf('</nav>', base.indexOf('<nav class="nav"')));
    expect((nav.match(/<a\b/g) ?? []).length).toBe(1); expect(nav).toContain('include("../partials/nav-icon", { icon: item.icon })'); expect(nav).toContain('<span><%= item.label %></span>');
    const icon = read('server/views/partials/nav-icon.eta');
    expect(icon).not.toMatch(/\bswitch\s*\(/);
    for (const name of ['home', 'approvals', 'equipment', 'workorders', 'inspections', 'lifecycle', 'master-data', 'notices', 'projects', 'negotiations', 'portal', 'finance', 'incentive', 'health', 'docs', 'users']) expect(icon, `nav-icon 缺少 ${name}`).toContain(`it.icon === '${name}'`);
    expect((icon.match(/<svg\b/g) ?? []).length).toBe(17);
    expect(icon).toContain('viewBox="0 0 24 24"'); expect(icon).toContain('fill="none"'); expect(icon).toContain('stroke="currentColor"');
    expect(icon).toContain('stroke-width="2"'); expect(icon).toContain('aria-hidden="true"');
    // login.eta：品牌化卡片保留全部表单契约 + UI 2.0 分栏 aside（≥1100px 显示，≤1099px 隐藏）
    const login = read('server/views/pages/login.eta');
    expect(login).toContain('class="login-shell"');
    expect(login).toContain('class="login-aside"');
    expect(login).toContain('class="login-aside-title"');
    expect(login).toContain('class="login-aside-points"');
    expect(login).toContain('class="login-card"');
    expect(login).toContain('<h1 id="login-title">登录 MEDTECH OS v2</h1>');
    expect(login).toContain('id="username"');
    expect(login).toContain('id="password"');
    expect(login).toContain('type="submit"');
    expect(login).toContain('name="next"');
    expect(login).toContain('class="form-error" role="alert"');
    for (const s of ['医院设备与运营管理平台', '设备全生命周期台账', '审批与议价全程留痕', '数据可追溯 · 权限分级', 'MEDTECH OS v2', '首次登录后系统会要求修改初始密码。']) expect(login, `login.eta 缺少 ${s}`).toContain(s);
    // CSS：≥1100px 左右分栏（44fr/56fr 渐变 aside + 白卡），≤1099px 默认隐藏 aside 居中卡片
    const cssLogin = read('public/css/tokens.css');
    expect(cssLogin).toMatch(/\.login-aside\s*\{[^}]*display:\s*none/);
    expect(cssLogin).toMatch(/@media \(min-width: 1100px\)\s*\{[\s\S]*?\.login-shell\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*minmax\(0,\s*44fr\)\s*minmax\(0,\s*56fr\)/);
    expect(cssLogin).toMatch(/@media \(min-width: 1100px\)\s*\{[\s\S]*?\.login-aside\s*\{[^}]*display:\s*flex[^}]*background:\s*linear-gradient\(160deg,\s*#0e7490 0%,\s*#0a3441 100%\)/);
    expect(cssLogin).toMatch(/\.login-card\s*\{[^}]*border-radius:\s*var\(--radius-xl\)/);
  });

  it('P4 多断点响应式：宽屏内容区/中间断点紧凑侧栏/矮屏一屏可见/顶栏去重', () => {
    const css = read('public/css/tokens.css');
    // 默认（1101–1599）内容区 1280；≥1600 铺满内容区（100%，不再固定 1440 留白）；769–1100 侧栏 200px + 内容区 100%
    expect(css).toMatch(/:root\s*\{[^}]*--content-max:\s*1280px/);
    expect(css).toMatch(/@media \(min-width: 1600px\)\s*\{\s*:root\s*\{[^}]*--content-max:\s*100%/);
    expect(css).not.toContain('--content-max: 1440px');
    expect(css).toMatch(/@media \(max-width: 1100px\)\s*\{\s*:root\s*\{[^}]*--sidebar-width:\s*200px[^}]*--content-max:\s*100%/);
    // 769–1100 与矮屏（≤1000 高）侧栏紧凑节奏：导航 gap 2px，分组标题读屏可见
    expect(css).toContain('@media (min-width: 769px) and (max-width: 1100px)');
    expect(css).toContain('@media (min-width: 769px) and (max-height: 1000px)');
    expect(css).not.toContain('max-height: 900px');
    expect(css).toMatch(/@media \(min-width: 769px\) and \(max-width: 1100px\)\s*\{[\s\S]*?\.nav\s*\{[^}]*gap:\s*2px/);
    expect(css).toMatch(/@media \(min-width: 769px\) and \(max-height: 1000px\)\s*\{[\s\S]*?\.nav-title\s*\{[^}]*position:\s*absolute/);
    // ≤800 高与 ≤640 高逐级收紧桌面导航项热区，保证 16 项一屏可见（仅桌面 min-width: 769px）
    expect(css).toMatch(/@media \(min-width: 769px\) and \(max-height: 800px\)\s*\{[\s\S]*?\.nav a\s*\{[^}]*min-height:\s*38px/);
    expect(css).toMatch(/@media \(min-width: 769px\) and \(max-height: 640px\)\s*\{[\s\S]*?\.nav a\s*\{[^}]*min-height:\s*28px/);
    expect(css).not.toContain('15 项');
    // 侧栏垂直节奏收紧且触控 ≥44px 不变
    expect(css).toMatch(/\.sidebar-inner\s*\{[^}]*padding:\s*var\(--space-3\) var\(--space-2\)/);
    expect(css).toMatch(/\.nav\s*\{[^}]*gap:\s*var\(--space-3\)/);
    expect(css).toMatch(/\.nav a\s*\{[^}]*min-height:\s*var\(--touch-min\)/);
    // 顶栏：桌面隐藏重复的 .brand、显示页面标题；≤768 恢复 .brand 并隐藏标题
    expect(css).toMatch(/\.topbar \.brand\s*\{[^}]*display:\s*none/);
    expect(css).toMatch(/\.topbar-title\s*\{[^}]*font-size:\s*0\.9375rem/);
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.topbar \.brand\s*\{[^}]*display:\s*inline-flex/);
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.topbar-title\s*\{[^}]*display:\s*none/);
    // ≤768 语义仍在：底部导航/隐藏侧栏/body padding-bottom
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.sidebar\s*\{[^}]*display:\s*none/);
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.bottom-nav\s*\{[^}]*display:\s*flex/);
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?body\s*\{[^}]*padding-bottom:\s*calc\(var\(--bottom-nav-height\)/);
    // base.eta：顶栏含页面标题 + 唯一 .brand（MEDTECH OS v2 文案保留）
    expect(base).toContain('<p class="topbar-title"><%= it.title %></p>');
    expect(base.split('class="brand"').length - 1).toBe(1);
    expect(base).toContain('MEDTECH OS v2');
  });

  it('P4 跟进：登录/改密页独立 auth 布局（无侧栏/顶栏/底部导航）+ v1 logo 品牌替换', () => {
    const css = read('public/css/tokens.css');
    const auth = read('server/views/layouts/auth.eta');
    const pages = read('server/modules/auth/pages.ts');
    const login = read('server/views/pages/login.eta');
    // auth.eta 为完整独立文档：doctype/lang/viewport/icon/tokens.css/3 个 defer 脚本，仅输出 body 片段；不含任何应用外壳元素
    for (const s of ['<!DOCTYPE html>', '<html lang="zh-CN">', '<meta name="viewport" content="width=device-width, initial-scale=1">', '<title><%= it.title %></title>', '<link rel="icon" type="image/svg+xml" href="/public/favicon.svg">', 'href="<%= it.assets.css %>"', '<main class="auth-main">', '<%~ it.body %>', 'assets.htmx', 'assets.htmxInit', 'assets.appJs']) expect(auth, `auth.eta 缺少 ${s}`).toContain(s);
    expect(auth.split(/<script\b/i).length - 1).toBe(3);
    for (const shell of ['<aside class="sidebar"', '<header class="topbar"', '<nav class="nav"', '<nav class="bottom-nav"', '<div class="app-shell"', 'skip-link']) expect(auth, `auth.eta 不应包含外壳元素 ${shell}`).not.toContain(shell);
    // auth/pages.ts：login 与 change-password 全部改用 layouts/auth（不再套 layouts/base 应用外壳）
    expect(pages).not.toContain("layout: 'layouts/base'");
    expect(pages).toContain("layout: 'layouts/auth'");
    expect(pages.split('AUTH_VIEW)').length - 1).toBeGreaterThanOrEqual(7);
    // 登录页 min-height 100vh + flex 居中；卡片宽屏/移动端均水平垂直居中，不再 fixed 覆盖（≥1100px 分栏见 UI2 断言）
    expect(css).toMatch(/\.login-shell\s*\{[^}]*min-height:\s*100vh/);
    expect(css).toMatch(/\.login-card\s*\{[^}]*width:\s*min\(420px,\s*100%\)/);
    expect(css).toMatch(/\.login-card\s*\{[^}]*margin:\s*auto/);
    expect(css).toMatch(/\.login-shell\s*\{[^}]*padding:\s*var\(--space-5\) var\(--space-4\)/);
    expect(css).not.toMatch(/\.login-shell\s*\{[^}]*z-index/);
    // 改密页：保持居中卡片（auth-card + panel），表单契约不变
    const cp = read('server/views/pages/change-password.eta');
    expect(cp).toContain('class="panel auth-card"');
    expect(cp).toContain('<h1 id="change-password-title">修改密码</h1>');
    expect(cp).toContain('name="currentPassword"');
    expect(cp).toContain('name="newPassword"');
    expect(cp).toContain('name="confirmPassword"');
    expect(css).toMatch(/\.auth-card\s*\{[^}]*margin:\s*auto/);
    // v1 logo：public/favicon.svg 为 100×100 viewBox 的深色圆角 + 十字 + 渐变（≤1.2KB）
    const favicon = read('public/favicon.svg');
    for (const s of ["viewBox='0 0 100 100'", '#1d2432', '#090d16', '#0071e3', '#5ac8fa']) expect(favicon, `favicon 缺少 ${s}`).toContain(s);
    expect(Buffer.byteLength(favicon, 'utf8')).toBeLessThanOrEqual(1200);
    expect(favicon).not.toContain('<script');
    // 品牌 partial：img 指向 /public/favicon.svg，aria-hidden，宽高 32；base.eta 侧栏/顶栏与 login.eta 复用且保留 .brand-mark
    expect(read('server/views/partials/brand-logo.eta')).toContain('<img src="/public/favicon.svg" alt="" width="32" height="32" aria-hidden="true">');
    expect(base.split('include("../partials/brand-logo")').length - 1).toBe(2);
    expect(login).toContain('include("../partials/brand-logo")');
    expect(login).toContain('class="brand-mark" aria-hidden="true"');
    expect(base).not.toContain('<path d="M12 4v16"/>');
    expect(login).not.toContain('<path d="M12 4v16"/>');
    // CSS：.brand-mark 透明底 + img 填满；侧栏去掉白色半透明底；登录页 36px、≤768 为 32px
    for (const re of [/\.brand-mark\s*\{[^}]*width:\s*32px[^}]*height:\s*32px/, /\.brand-mark\s*\{[^}]*background:\s*transparent/, /\.brand-mark img\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/, /\.sidebar \.brand-mark\s*\{[^}]*background:\s*transparent/, /\.login-brand \.brand-mark\s*\{[^}]*width:\s*36px[^}]*height:\s*36px/, /@media \(max-width: 768px\)\s*\{[\s\S]*?\.login-brand \.brand-mark\s*\{[^}]*width:\s*32px[^}]*height:\s*32px/]) {
      expect(css).toMatch(re);
    }
    // 侧栏品牌底已透明（见上）；rgb(255 255 255 / 0.16) 仅用于当前导航项高亮（UI 2.0 aria-current：16% 底 + 左 3px 白条 + 700）
    expect(css).not.toMatch(/\.sidebar \.brand-mark\s*\{[^}]*background:\s*rgb\(255 255 255 \/ 0\.16\)/);
    expect((css.match(/background:\s*rgb\(255 255 255 \/ 0\.16\)/g) ?? []).length).toBe(1);
    expect(css).toMatch(/\.nav a\[aria-current="page"\]\s*\{[^}]*background:\s*rgb\(255 255 255 \/ 0\.16\)/);
    // ≤768 登录/改密页无底部导航，不预留底部导航高度（body padding-bottom 仍保留给应用页）
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{[\s\S]*?\.auth-body\s*\{[^}]*padding-bottom:\s*0/);
  });

  it('app.src.js：快捷模板填入 + 打印触发（无 eval / new Function / 内联事件）', () => {
    const src = read('public/js/app.src.js');
    expect(src).toContain('bindQuickTemplates');
    expect(src).toContain('bindPrintTrigger');
    expect(src).toContain('data-print-trigger');
    expect(src).toContain('window.print');
    expect(src).not.toMatch(/\beval\s*\(|new Function\s*\(/);
    expect(src).toContain('allowEval === false');
  });
});
