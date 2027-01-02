/**
 * 台账公共层（P8-1）表格/排序/合计条纯函数单元测试：
 * parseLedgerSort 非法回落、buildSortHref 保留筛选并去掉 page、同列翻转、aria-sort、勾选 checked、空态、单元格 tone/href、合计条 VM。
 * 不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  buildLedgerSummaryVm,
  buildLedgerTableVm,
  buildSortHref,
  parseLedgerSort,
  type LedgerColumnConfig,
} from '../../server/shared/ledger/index.js';

const COLS: LedgerColumnConfig[] = [
  { key: 'assetCode', label: '资产编码', sortable: true },
  { key: 'name', label: '名称', sortable: true },
  { key: 'amount', label: '原值', sortable: true, align: 'right' },
  { key: 'status', label: '状态' },
];

describe('ledger/table：parseLedgerSort', () => {
  it('合法 sort/sortDir 生效且 active=true', () => {
    expect(parseLedgerSort({ sort: 'name', sortDir: 'desc' }, ['assetCode', 'name'], 'assetCode', 'asc')).toEqual({
      key: 'name',
      dir: 'desc',
      active: true,
    });
  });

  it('缺省参数回落默认（active=false）', () => {
    expect(parseLedgerSort({}, ['assetCode', 'name'], 'assetCode', 'asc')).toEqual({ key: 'assetCode', dir: 'asc', active: false });
    expect(parseLedgerSort(undefined, ['assetCode'], 'assetCode', 'desc')).toEqual({ key: 'assetCode', dir: 'desc', active: false });
  });

  it('非法 sort（SQL 片段/任意串）回落默认，绝不回显非法值', () => {
    for (const bad of ['name; DROP TABLE x', 'created_at desc', 'unknown', '  ']) {
      const out = parseLedgerSort({ sort: bad, sortDir: 'desc' }, ['assetCode', 'name'], 'assetCode', 'asc');
      expect(out).toEqual({ key: 'assetCode', dir: 'asc', active: false });
      expect(['assetCode', 'name']).toContain(out.key);
    }
  });

  it('合法 sort 但非法 sortDir 回落 defaultDir（active=true）', () => {
    expect(parseLedgerSort({ sort: 'name', sortDir: 'sideways' }, ['assetCode', 'name'], 'assetCode', 'desc')).toEqual({
      key: 'name',
      dir: 'desc',
      active: true,
    });
    expect(parseLedgerSort({ sort: 'name', sortDir: 'ASC' }, ['name'], 'name', 'asc').dir).toBe('asc');
  });

  it('defaultKey 不在白名单时以 allowedKeys[0] 兜底', () => {
    expect(parseLedgerSort({}, ['assetCode', 'name'], 'notAllowed', 'asc')).toEqual({ key: 'assetCode', dir: 'asc', active: false });
  });

  it('支持数组形式参数（重复 query 键取第一个）', () => {
    expect(parseLedgerSort({ sort: ['name', 'assetCode'], sortDir: ['desc', 'asc'] }, ['assetCode', 'name'], 'assetCode')).toEqual({
      key: 'name',
      dir: 'desc',
      active: true,
    });
  });
});

describe('ledger/table：buildSortHref', () => {
  it('保留筛选/分页参数，去掉 page，写入 sort/sortDir', () => {
    const href = buildSortHref('/equipment', { q: '彩超', status: 'in_use', page: 3, pageSize: 20 }, { key: 'assetCode', dir: 'asc' }, 'name');
    expect(href.startsWith('/equipment?')).toBe(true);
    const sp = new URLSearchParams(href.slice(href.indexOf('?') + 1));
    expect(sp.get('q')).toBe('彩超');
    expect(sp.get('status')).toBe('in_use');
    expect(sp.get('page')).toBeNull();
    expect(sp.get('sort')).toBe('name');
    expect(sp.get('sortDir')).toBe('asc');
  });

  it('同列再次点击翻转 asc/desc；换列默认 asc', () => {
    const base = { q: 'x' };
    const flipFromAsc = new URLSearchParams(buildSortHref('/terminals', base, { key: 'name', dir: 'asc' }, 'name').split('?')[1]!);
    expect(flipFromAsc.get('sortDir')).toBe('desc');
    const flipFromDesc = new URLSearchParams(buildSortHref('/terminals', base, { key: 'name', dir: 'desc' }, 'name').split('?')[1]!);
    expect(flipFromDesc.get('sortDir')).toBe('asc');
    const otherCol = new URLSearchParams(buildSortHref('/terminals', base, { key: 'name', dir: 'desc' }, 'assetCode').split('?')[1]!);
    expect(otherCol.get('sort')).toBe('assetCode');
    expect(otherCol.get('sortDir')).toBe('asc');
  });

  it('忽略旧 sort/sortDir 与空值/undefined/null 参数；数组参数展开为多值', () => {
    const href = buildSortHref(
      '/fixed-assets',
      { sort: 'old', sortDir: 'desc', q: '', category: undefined, status: null, tag: ['a', 'b'] },
      { key: 'assetCode', dir: 'asc' },
      'amount',
    );
    const sp = new URLSearchParams(href.split('?')[1]!);
    expect(sp.get('q')).toBeNull();
    expect(sp.get('category')).toBeNull();
    expect(sp.get('status')).toBeNull();
    expect(sp.getAll('tag')).toEqual(['a', 'b']);
    expect(sp.get('sort')).toBe('amount');
    expect(sp.get('sortDir')).toBe('asc');
  });

  it('中文/特殊字符参数正确编码', () => {
    const href = buildSortHref('/equipment', { q: 'DR 主机&CT' }, { key: 'assetCode', dir: 'asc' }, 'name');
    const sp = new URLSearchParams(href.split('?')[1]!);
    expect(sp.get('q')).toBe('DR 主机&CT');
  });
});

describe('ledger/table：buildLedgerTableVm', () => {
  const baseInput = {
    columns: COLS,
    rows: [
      { id: 'EQ-1', cells: { assetCode: 'EQ-001', name: { text: 'DR 主机', href: '/equipment/EQ-1' }, amount: '120000.50', status: { text: '在用', tone: 'ok' as const } } },
      { id: 'EQ-2', cells: { assetCode: 'EQ-002', name: 'CT', amount: '880000.00', status: { text: '维修中', tone: 'warn' as const } }, selected: true },
    ],
    sort: { key: 'assetCode', dir: 'asc' as const, active: false },
    basePath: '/equipment',
    query: { q: '影像', page: 2 },
    selectable: true,
    caption: '医械台账',
    emptyText: '暂无医械记录。',
    emptyHref: '/equipment/new',
    emptyLinkLabel: '新增医械',
  };

  it('列 VM：aria-sort/排序链接/对齐/不可排序列', () => {
    const vm = buildLedgerTableVm({ ...baseInput, sort: { key: 'name', dir: 'desc', active: true } });
    expect(vm.columns.map((c) => c.key)).toEqual(['assetCode', 'name', 'amount', 'status']);
    const name = vm.columns[1]!;
    expect(name.ariaSort).toBe('descending');
    expect(name.sortActive).toBe(true);
    expect(name.sortIndicator).toBe('▼');
    expect(name.sortHref).toContain('sort=name');
    expect(name.sortHref).toContain('sortDir=asc');
    expect(name.sortHref).toContain('q=');
    expect(name.sortHref).not.toContain('page=');
    expect(name.sortAriaLabel).toBe('按名称升序排序');
    const code = vm.columns[0]!;
    expect(code.ariaSort).toBe('none');
    expect(code.sortHref).toContain('sort=assetCode');
    expect(code.sortIndicator).toBe('');
    const status = vm.columns[3]!;
    expect(status.sortable).toBe(false);
    expect(status.sortHref).toBe('');
    expect(status.ariaSort).toBe('none');
    expect(vm.columns[2]!.align).toBe('right');
    expect(vm.columns[0]!.align).toBe('left');
  });

  it('行 VM：勾选 checked（selected 与 selectedIds 并集）、tone/href 预计算、单元格数量与列一致', () => {
    const vm = buildLedgerTableVm({ ...baseInput, selectedIds: ['EQ-1'] });
    expect(vm.rows).toHaveLength(2);
    expect(vm.rows[0]!.checked).toBe(true);
    expect(vm.rows[1]!.checked).toBe(true);
    expect(vm.selectedCount).toBe(2);
    expect(vm.allOnPageChecked).toBe(true);
    expect(vm.rows[0]!.cells).toHaveLength(4);
    expect(vm.rows[0]!.cells[0]).toEqual({ text: 'EQ-001', tone: '', href: '', align: 'left' });
    expect(vm.rows[0]!.cells[1]).toEqual({ text: 'DR 主机', tone: '', href: '/equipment/EQ-1', align: 'left' });
    expect(vm.rows[0]!.cells[2]).toEqual({ text: '120000.50', tone: '', href: '', align: 'right' });
    expect(vm.rows[0]!.cells[3]).toEqual({ text: '在用', tone: 'ok', href: '', align: 'left' });
    expect(vm.rows[1]!.cells[3]).toEqual({ text: '维修中', tone: 'warn', href: '', align: 'left' });
  });

  it('未全选时 allOnPageChecked=false；selectedCount 可覆盖；非法 tone 归空；缺失单元格输出空串', () => {
    const vm = buildLedgerTableVm({
      columns: COLS,
      rows: [{ id: 'EQ-9', cells: { name: { text: 'X', tone: 'not-a-tone' as never } } }],
      sort: { key: 'assetCode', dir: 'asc', active: false },
      basePath: '/equipment',
      selectable: true,
      selectedCount: 5,
    });
    expect(vm.rows[0]!.checked).toBe(false);
    expect(vm.rows[0]!.cells[0]).toEqual({ text: '', tone: '', href: '', align: 'left' });
    expect(vm.rows[0]!.cells[1]).toEqual({ text: 'X', tone: '', href: '', align: 'left' });
    expect(vm.selectedCount).toBe(5);
    expect(vm.allOnPageChecked).toBe(false);
    expect(vm.caption).toBe('');
    expect(vm.emptyText).toBe('暂无记录。');
  });

  it('空态：hasRows=false、empty 契约与 empty-state partial 对齐、colSpan 计入勾选列', () => {
    const vm = buildLedgerTableVm({ ...baseInput, rows: [], selectable: true });
    expect(vm.hasRows).toBe(false);
    expect(vm.rows).toEqual([]);
    expect(vm.allOnPageChecked).toBe(false);
    expect(vm.selectedCount).toBe(0);
    expect(vm.colSpan).toBe(5);
    expect(vm.empty).toEqual({ text: '暂无医械记录。', href: '/equipment/new', linkLabel: '新增医械' });
    expect(vm.emptyText).toBe('暂无医械记录。');
    const plain = buildLedgerTableVm({ ...baseInput, rows: [], selectable: false });
    expect(plain.colSpan).toBe(4);
    expect(plain.selectable).toBe(false);
  });

  it('空单元格/数字/null 输入归一化为字符串，tone 仅接受词表内取值', () => {
    const vm = buildLedgerTableVm({
      columns: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B', align: 'center' }, { key: 'c', label: 'C' }],
      rows: [{ id: 'R1', cells: { a: null, b: 0, c: { text: '信息', tone: 'info' } } }],
      sort: { key: 'a', dir: 'asc', active: false },
      basePath: '/x',
    });
    expect(vm.rows[0]!.cells).toEqual([
      { text: '', tone: '', href: '', align: 'left' },
      { text: '0', tone: '', href: '', align: 'center' },
      { text: '信息', tone: 'info', href: '', align: 'left' },
    ]);
  });
});

describe('ledger/summary：buildLedgerSummaryVm', () => {
  it('items 预计算 tone/hint，保留 hasItems 与 ariaLabel', () => {
    const vm = buildLedgerSummaryVm([
      { label: '合计', value: '¥1,250,400.00' },
      { label: '在用', value: '12 台', tone: 'ok' },
      { label: '维修中', value: '3 台', tone: 'warn', hint: '含逾期 1 台' },
      { label: '异常', value: '1 台', tone: 'bogus' as never },
    ]);
    expect(vm.hasItems).toBe(true);
    expect(vm.ariaLabel).toBe('列表合计');
    expect(vm.items).toEqual([
      { label: '合计', value: '¥1,250,400.00', tone: '', hint: '' },
      { label: '在用', value: '12 台', tone: 'ok', hint: '' },
      { label: '维修中', value: '3 台', tone: 'warn', hint: '含逾期 1 台' },
      { label: '异常', value: '1 台', tone: '', hint: '' },
    ]);
    const custom = buildLedgerSummaryVm([{ label: '合计', value: '0' }], '固定资产合计');
    expect(custom.ariaLabel).toBe('固定资产合计');
    expect(buildLedgerSummaryVm([]).hasItems).toBe(false);
  });
});
