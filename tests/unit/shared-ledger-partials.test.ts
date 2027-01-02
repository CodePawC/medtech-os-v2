/**
 * 台账公共 partial 渲染测试（P8-1）：用 Eta 4 直接渲染 ledger-table / ledger-batch-bar / ledger-summary / ledger-batch-result。
 * 验证输出含 <table、name="ids"、aria-sort、badge-、<details> 二次确认与空态，且无内联样式、脚本、on 事件、hx-on。
 * 不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import { Eta } from 'eta';
import {
  buildBatchResultVm,
  buildLedgerBatchBarVm,
  buildLedgerSummaryVm,
  buildLedgerTableVm,
  type BatchActionConfig,
  type LedgerColumnConfig,
} from '../../server/shared/ledger/index.js';

const eta = new Eta({ views: 'server/views', cache: false });
const render = (name: string, data: Record<string, unknown>): string => eta.render(name, data);

const COLUMNS: LedgerColumnConfig[] = [
  { key: 'assetCode', label: '资产编码', sortable: true },
  { key: 'name', label: '名称', sortable: true },
  { key: 'amount', label: '原值', sortable: true, align: 'right' },
  { key: 'status', label: '状态' },
];

const ACTIONS: BatchActionConfig[] = [
  { key: 'set_status', label: '批量变更状态', kind: 'status', requiresValue: true, valueOptions: [{ value: 'in_use', label: '在用' }, { value: 'idle', label: '闲置' }], defaultValue: 'in_use', valueLabel: '目标状态' },
  { key: 'scrap', label: '批量报废', kind: 'danger', confirmText: '确认将已选设备批量报废？报废后不可恢复。' },
];

const ROWS = [
  { id: 'EQ-1', cells: { assetCode: 'EQ-001', name: { text: 'DR 主机', href: '/equipment/EQ-1' }, amount: '120000.50', status: { text: '在用', tone: 'ok' as const } }, selected: true },
  { id: 'EQ-2', cells: { assetCode: 'EQ-002', name: 'CT', amount: '880000.00', status: { text: '维修中', tone: 'warn' as const } } },
];

function assertNoInline(src: string): void {
  expect(src).not.toMatch(/<script/i);
  expect(src).not.toMatch(/\sstyle\s*=\s*["']/i);
  expect(src).not.toMatch(/<style/i);
  expect(src).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
  expect(src).not.toMatch(/hx-on/i);
  expect(src).not.toMatch(/hx-vals/i);
}

describe('ledger partial：ledger-table.eta', () => {
  it('渲染表格：caption/thead/aria-sort/排序链接/勾选列 name="ids"/badge tone/链接单元格', () => {
    const table = buildLedgerTableVm({
      columns: COLUMNS,
      rows: ROWS,
      sort: { key: 'name', dir: 'desc', active: true },
      basePath: '/equipment',
      query: { q: '影像', page: 2 },
      selectable: true,
      caption: '医械台账',
    });
    const html = render('partials/ledger-table', { table });
    assertNoInline(html);
    expect(html).toContain('<div class="table-wrap ledger-table-wrap"');
    expect(html).toContain('<table class="table ledger-table">');
    expect(html).toContain('<caption class="ledger-caption">医械台账</caption>');
    expect(html).toContain('aria-sort="descending"');
    expect(html).toContain('aria-sort="none"');
    expect(html).toContain('href="/equipment?q=%E5%BD%B1%E5%83%8F&amp;sort=assetCode&amp;sortDir=asc"');
    expect(html).toContain('type="checkbox" name="ids" value="EQ-1"');
    expect(html).toContain('value="EQ-2"');
    // 第一行勾选、第二行不勾选
    expect(html).toMatch(/value="EQ-1"[^>]*checked/);
    expect(html).not.toMatch(/value="EQ-2"[^>]*checked/);
    expect(html).toContain('badge badge-ok');
    expect(html).toContain('badge badge-warn');
    expect(html).toContain('href="/equipment/EQ-1"');
    expect(html).toContain('ledger-align-right');
    expect(html).not.toContain('ledger-empty-row');
  });

  it('空态：无 tbody 数据行，复用 empty-state（含链接），colSpan 计入勾选列', () => {
    const table = buildLedgerTableVm({
      columns: COLUMNS,
      rows: [],
      sort: { key: 'assetCode', dir: 'asc', active: false },
      basePath: '/equipment',
      selectable: true,
      emptyText: '暂无医械记录。',
      emptyHref: '/equipment/new',
      emptyLinkLabel: '新增医械',
    });
    const html = render('partials/ledger-table', { table });
    assertNoInline(html);
    expect(html).toContain('ledger-empty-row');
    expect(html).toContain('colspan="5"');
    expect(html).toContain('class="empty"');
    expect(html).toContain('暂无医械记录。');
    expect(html).toContain('<a href="/equipment/new">新增医械</a>');
    expect(html).not.toContain('name="ids"');
    expect(html).not.toContain('ledger-caption');
  });

  it('不可勾选表格不输出勾选列；HTML 特殊字符被转义', () => {
    const table = buildLedgerTableVm({
      columns: [{ key: 'name', label: '名称' }],
      rows: [{ id: 'R-1', cells: { name: '<b>X&Y</b>' } }],
      sort: { key: 'name', dir: 'asc', active: false },
      basePath: '/x',
    });
    const html = render('partials/ledger-table', { table });
    assertNoInline(html);
    expect(html).not.toContain('ledger-check-col');
    expect(html).not.toContain('name="ids"');
    expect(html).toContain('&lt;b&gt;X&amp;Y&lt;/b&gt;');
    expect(html).not.toContain('<b>X&Y</b>');
  });
});

describe('ledger partial：ledger-batch-bar.eta', () => {
  it('有勾选：计数文案、动作按钮/下拉、危险动作 <details> 二次确认、全选当前筛选结果确认块', () => {
    const bar = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 2, pageCount: 20, filterTotal: 120 });
    const html = render('partials/ledger-batch-bar', { bar });
    assertNoInline(html);
    expect(html).toContain('class="ledger-batch-bar"');
    expect(html).not.toContain('<form');
    expect(html).toContain('已选 2 条');
    expect(html).toContain('name="action" value="set_status"');
    expect(html).toContain('<select id="ledger-batch-set_status" name="set_statusValue">');
    expect(html).toContain('<option value="in_use" selected>在用</option>');
    expect(html).toContain('class="ledger-confirm"');
    expect(html).toContain('确认将已选设备批量报废？报废后不可恢复。');
    expect(html).toContain('全选当前筛选结果（120 条，上限 200 条）');
    expect(html).toContain('name="selectAllFiltered"');
    expect(html).toContain('name="confirmSelectAll" value="1"');
    expect(html).toContain('将选中当前筛选结果全部 120 条记录并执行批量操作，是否继续？');
    expect(html).not.toContain('disabled');
  });

  it('0 选中：动作按钮 disabled aria-disabled="true"，不渲染全选确认块', () => {
    const bar = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 0, pageCount: 20, filterTotal: 20 });
    const html = render('partials/ledger-batch-bar', { bar });
    assertNoInline(html);
    expect(html).toContain('未选择记录');
    expect(html).toContain('disabled aria-disabled="true"');
    expect(html).not.toContain('selectAllFiltered');
    expect(html).not.toContain('ledger-select-all');
  });

  it('全选当前筛选结果超过上限：只输出禁用提示，不输出确认动作', () => {
    const bar = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 1, pageCount: 20, filterTotal: 201 });
    const html = render('partials/ledger-batch-bar', { bar });
    assertNoInline(html);
    expect(html).toContain('ledger-select-all-limit');
    expect(html).toContain('超过单次上限 200 条');
    expect(html).not.toContain('selectAllFiltered');
  });
});

describe('ledger partial：ledger-summary.eta 与 ledger-batch-result.eta', () => {
  it('合计条：role="status"、tone 类、hint', () => {
    const summary = buildLedgerSummaryVm(
      [
        { label: '合计', value: '¥1,250,400.00' },
        { label: '在用', value: '12 台', tone: 'ok' },
        { label: '维修中', value: '3 台', tone: 'warn', hint: '含逾期 1 台' },
      ],
      '医械台账合计',
    );
    const html = render('partials/ledger-summary', { summary });
    assertNoInline(html);
    expect(html).toContain('class="ledger-summary" role="status" aria-label="医械台账合计"');
    expect(html).toContain('¥1,250,400.00');
    expect(html).toContain('ledger-summary-ok');
    expect(html).toContain('ledger-summary-warn');
    expect(html).toContain('含逾期 1 台');
  });

  it('批量结果：汇总文案 + 成功/失败明细 + 失败错误码；空明细显示空态', () => {
    const result = buildBatchResultVm([
      { id: 'EQ-1', label: 'DR 主机', ok: true },
      { id: 'EQ-2', label: 'CT', ok: false, code: 'LEDGER_INVALID_STATE', message: '当前状态不允许报废' },
    ]);
    const html = render('partials/ledger-batch-result', { result });
    assertNoInline(html);
    expect(html).toContain('批量完成：成功 1 条，失败 1 条');
    expect(html).toContain('badge badge-danger');
    expect(html).toContain('badge badge-ok');
    expect(html).toContain('LEDGER_INVALID_STATE');
    expect(html).toContain('当前状态不允许报废');
    expect(html).toContain('DR 主机');

    const empty = render('partials/ledger-batch-result', { result: buildBatchResultVm([]) });
    assertNoInline(empty);
    expect(empty).toContain('批量完成：成功 0 条，失败 0 条');
    expect(empty).toContain('class="empty"');
  });
});
