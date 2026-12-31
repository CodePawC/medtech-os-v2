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
 * 5) 匿名首页不出现工单/通知入口；工作台首页加载 approvals.css（含 workbench-* 特化）且不含已合并的 approval-forms.css。
 */

const read = (p: string): string => readFileSync(p, 'utf8');

describe('S4 设计令牌与公共原语（public/css/tokens.css）', () => {
  const css = read('public/css/tokens.css');

  it('令牌：颜色/间距/圆角/字体/阴影/内容宽度/触控/底部导航/层级', () => {
    for (const token of [
      '--color-bg',
      '--color-surface',
      '--color-text',
      '--color-primary',
      '--color-primary-strong',
      '--color-danger',
      '--color-ok',
      '--color-warn',
      '--space-1',
      '--space-6',
      '--radius-sm',
      '--radius-md',
      '--radius-lg',
      '--radius-pill',
      '--font-sans',
      '--font-mono',
      '--shadow-sm',
      '--shadow-md',
      '--content-max',
      '--content-narrow',
      '--touch-min: 44px',
      '--bottom-nav-height',
      '--z-skip-link',
      '--z-bottom-nav',
    ]) {
      expect(css, `缺少令牌 ${token}`).toContain(token);
    }
  });

  it('公共原语：按钮/表单/筛选/标签页/徽标/时间线/表格/打印/弹层/底部导航', () => {
    for (const sel of [
      '.skip-link',
      '.topbar',
      '.brand',
      '.nav',
      '.nav a[aria-current="page"]',
      '.cards',
      '.card',
      '.panel',
      '.kv',
      '.empty',
      '.pagination',
      '.checklist',
      '.button',
      '.button-primary',
      '.button-secondary',
      '.button-neutral',
      '.button-ghost',
      '.button-danger',
      '.inline-form',
      '.form',
      '.form-wide',
      '.form-group',
      '.form-error',
      '.template-btn',
      '.filters',
      '.tabs',
      '.tab',
      '.tab-active',
      '.badge',
      '.badge-pending_dept',
      '.timeline',
      '.timeline-item',
      '.table-wrap',
      '.print-sheet',
      '.print-red',
      '.dialog',
      '.dialog::backdrop',
      '.bottom-nav',
    ]) {
      expect(css, `缺少公共原语 ${sel}`).toContain(sel);
    }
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
    // 底部导航按权限条件渲染工单入口
    const bottom = base.slice(base.indexOf('<nav class="bottom-nav"'));
    expect(bottom).toContain('it.showWorkordersNav');
    expect(bottom).toContain('href="/workorders"');
    expect(bottom).not.toContain('/api/health');
  });

  it('base.eta：不再引用已合并的 approval-forms.css；保留 3 个外链 defer 脚本与条件模块 CSS 槽', () => {
    expect(base).not.toContain('approvalFormsCss');
    expect(base).not.toContain('approval-forms.css');
    for (const slot of ['approvalsCss', 'masterDataCss', 'equipmentCss', 'noticesCss', 'workordersCss']) {
      expect(base, `缺少 CSS 槽 ${slot}`).toContain(`it.assets.${slot}`);
    }
    expect(base.split(/<script\b/i).length - 1).toBe(3);
  });

  it('全部页面模板：无内联脚本、无 on*= 事件、无 hx-on、无内联 style、无 <style> 块', () => {
    const dir = 'server/views/pages';
    const pages = readdirSync(dir).filter((f) => f.endsWith('.eta'));
    expect(pages.length).toBeGreaterThanOrEqual(19);
    for (const f of [...pages.map((p) => join(dir, p)), 'server/views/layouts/base.eta', 'server/views/partials/form-error.eta', 'server/views/partials/pagination.eta', 'server/views/partials/tabs.eta', 'server/views/partials/filter-field.eta', 'server/views/partials/filter-select.eta', 'server/views/partials/empty-state.eta']) {
      const src = read(f);
      expect(src, `${f}: 内联 script`).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
      expect(src, `${f}: 内联 style 块`).not.toMatch(/<style\b/i);
      expect(src, `${f}: on*=`).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
      expect(src, `${f}: hx-on`).not.toMatch(/hx-on[:a-z-]*\s*=/i);
      expect(src, `${f}: 内联 style 属性`).not.toMatch(/\sstyle\s*=\s*["']/i);
      expect(src, `${f}: hx-vals js:`).not.toMatch(/hx-vals\s*=\s*["']js:/i);
    }
  });

  it('公共 partial：表单错误/分页/标签页/筛选字段/筛选下拉/空态', () => {
    expect(read('server/views/partials/form-error.eta')).toContain('<p class="form-error" role="alert"><%= it.error %></p>');
    const pag = read('server/views/partials/pagination.eta');
    expect(pag).toContain('第 <%= it.pagination.page %> / <%= it.pagination.totalPages %> 页（共 <%= it.pagination.total %> 条）');
    expect(pag).toContain('上一页');
    expect(pag).toContain('下一页');
    expect(read('server/views/partials/tabs.eta')).toContain('tab-active');
    expect(read('server/views/partials/filter-field.eta')).toContain('placeholder="<%= it.field.placeholder %>"');
    expect(read('server/views/partials/filter-select.eta')).toContain('<option value="<%= opt.value %>"');
    expect(read('server/views/partials/empty-state.eta')).toContain('class="empty"');
  });

  it('表单模板动态属性使用条件块（不再用反引号拼接属性，避免 Eta 转义为 &quot;）', () => {
    for (const f of ['equipment-form.eta', 'master-data.eta', 'notices-form.eta', 'workorders-form.eta']) {
      const src = read(join('server/views/pages', f));
      expect(src, `${f}: 反引号拼接属性`).not.toMatch(/`\s*(maxlength|placeholder|readonly)/);
      expect(src, `${f}: 条件 maxlength`).toContain('<% if (field.maxLength) { %> maxlength="<%= field.maxLength %>"<% } %>');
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

  it('工作台样式已合并进 approvals.css（首页工作台加载 approvals.css，匿名不加载）', () => {
    const approvalsCss = read('public/css/approvals.css');
    for (const cls of ['.workbench-list', '.workbench-item', '.workbench-main', '.workbench-title', '.workbench-meta', '.workbench-head', '.workbench-entries', '.workbench-status summary', '.workbench-cards']) {
      expect(approvalsCss, `approvals.css 缺少 ${cls}`).toContain(cls);
    }
    const anon = buildHomeViewModel({ APP_ENV: 'test' }, true, null);
    expect(anon.assets.approvalsCss).toBeUndefined();
    expect(anon.navKey).toBe('home');
    const wb = buildHomeViewModel({ APP_ENV: 'test' }, true, { displayName: '工程师', mustChangePassword: false }, {
      principal: { userId: 'U1', role: 'engineer', permissions: ['approval:read', 'approval:create', 'notice:read', 'workorder:read', 'workorder:write', 'auth:change-password'] },
      pending: { items: [], total: 0 },
      submitted: { items: [], total: 0 },
    });
    expect(wb.assets.approvalsCss).toBe('/public/css/approvals.css');
    expect(wb.assets).not.toHaveProperty('approvalFormsCss');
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
    // 登录页用全屏覆盖层（不依赖 :has()，Chrome 109 安全）
    expect(css).toMatch(/\.login-shell\s*\{[^}]*position:\s*fixed/);
    expect(css).toMatch(/\.login-shell\s*\{[^}]*inset:\s*0/);
    expect(css).not.toContain(':has(');
    // base.eta：侧栏 nav.nav 分组 + 固定品牌 + 全部权限条件 + 每项内联 SVG
    expect(base).toContain('<aside class="sidebar"');
    expect(base).toContain('<nav class="nav" aria-label="主导航">');
    expect(base).toContain('<div class="brand">');
    expect(base).toContain('<div class="sidebar-brand">');
    expect(base).not.toContain('<div class="brand"><%= it.title %></div>');
    expect(base).not.toContain('<div class="sidebar-brand"><%= it.title %></div>');
    for (const flag of ['showWorkordersNav', 'showNoticesNav', 'showInspectionsNav', 'showLifecycleNav', 'showProjectsNav', 'showNegotiationNav', 'showPortalNav', 'showFinanceNav', 'showIncentiveNav']) {
      expect(base, `侧栏缺少权限条件 ${flag}`).toContain(`it.${flag}`);
    }
    for (const group of ['工作台', '审批', '设备资产', '基础数据', '业务协同', '系统']) {
      expect(base, `侧栏缺少分组 ${group}`).toContain(`<p class="nav-title">${group}</p>`);
    }
    // 每个桌面导航项都带内联 SVG（图标拆在 partials/nav-icon.eta，含全部 15 个图标）
    const nav = base.slice(base.indexOf('<nav class="nav"'), base.indexOf('</nav>', base.indexOf('<nav class="nav"')));
    const links = nav.match(/<a\b[\s\S]*?<\/a>/g) ?? [];
    expect(links.length).toBeGreaterThanOrEqual(15);
    for (const link of links) {
      expect(link, `导航项缺少内联 SVG：${link}`).toContain('include("../partials/nav-icon"');
    }
    const icon = read('server/views/partials/nav-icon.eta');
    expect(icon).not.toMatch(/\bswitch\s*\(/);
    for (const name of ['home', 'approvals', 'equipment', 'workorders', 'inspections', 'lifecycle', 'master-data', 'notices', 'projects', 'negotiations', 'portal', 'finance', 'incentive', 'health', 'docs']) {
      expect(icon, `nav-icon 缺少 ${name}`).toContain(`it.icon === '${name}'`);
    }
    expect((icon.match(/<svg\b/g) ?? []).length).toBe(16);
    expect(icon).toContain('viewBox="0 0 24 24"');
    expect(icon).toContain('fill="none"');
    expect(icon).toContain('stroke="currentColor"');
    expect(icon).toContain('stroke-width="2"');
    expect(icon).toContain('aria-hidden="true"');
    // login.eta：品牌化卡片保留全部表单契约
    const login = read('server/views/pages/login.eta');
    expect(login).toContain('class="login-shell"');
    expect(login).toContain('class="login-card"');
    expect(login).toContain('<h1 id="login-title">登录 MEDTECH OS v2</h1>');
    expect(login).toContain('id="username"');
    expect(login).toContain('id="password"');
    expect(login).toContain('type="submit"');
    expect(login).toContain('name="next"');
    expect(login).toContain('class="form-error" role="alert"');
  });

  it('P4 多断点响应式：宽屏内容区/中间断点紧凑侧栏/矮屏一屏可见/顶栏去重', () => {
    const css = read('public/css/tokens.css');
    // 默认（1101–1599）内容区 1280；≥1600 放宽到 1440；769–1100 侧栏 200px + 内容区 100%
    expect(css).toMatch(/:root\s*\{[^}]*--content-max:\s*1280px/);
    expect(css).toMatch(/@media \(min-width: 1600px\)\s*\{\s*:root\s*\{[^}]*--content-max:\s*1440px/);
    expect(css).toMatch(/@media \(max-width: 1100px\)\s*\{\s*:root\s*\{[^}]*--sidebar-width:\s*200px[^}]*--content-max:\s*100%/);
    // 769–1100 与矮屏（≤800 高）侧栏紧凑节奏：导航 gap 2px，分组标题读屏可见
    expect(css).toContain('@media (min-width: 769px) and (max-width: 1100px)');
    expect(css).toContain('@media (min-width: 769px) and (max-height: 900px)');
    expect(css).toMatch(/@media \(min-width: 769px\) and \(max-width: 1100px\)\s*\{[\s\S]*?\.nav\s*\{[^}]*gap:\s*2px/);
    expect(css).toMatch(/@media \(min-width: 769px\) and \(max-height: 900px\)\s*\{[\s\S]*?\.nav-title\s*\{[^}]*position:\s*absolute/);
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
