/**
 * 台账公共层（P8-1）：排序解析 / 排序链接 / 表格 VM 构建。
 * 纯函数、无 DB、无 IO、无模块内部 import；业务文案（label/tone/金额/日期）由调用方 view-model 预计算。
 * URL 约定：`sort=<列 key>`、`sortDir=asc|desc`；sort 只接受 allowedKeys 白名单，防注入。
 */
import type {
  LedgerAlign,
  LedgerCellInput,
  LedgerCellVm,
  LedgerColumnConfig,
  LedgerColumnVm,
  LedgerQueryParams,
  LedgerQueryValue,
  LedgerRowRaw,
  LedgerRowVm,
  LedgerSort,
  LedgerSortDir,
  LedgerTableInput,
  LedgerTableVm,
  LedgerTone,
} from './types.js';

const DEFAULT_EMPTY_TEXT = '暂无记录。';
const TONES: ReadonlySet<string> = new Set<LedgerTone>(['ok', 'warn', 'danger', 'info', 'muted']);

function firstString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    const first: unknown = value[0];
    return typeof first === 'string' ? first : '';
  }
  return '';
}

function normalizeDir(value: unknown): LedgerSortDir | undefined {
  const dir = firstString(value).trim().toLowerCase();
  if (dir === 'asc' || dir === 'desc') return dir;
  return undefined;
}

/**
 * 解析排序参数：`sort` 必须在 allowedKeys 内，`sortDir` 仅接受 asc/desc；非法值回落默认。
 * `active` 仅在请求携带合法 `sort` 时为 true（缺省/非法回落默认时为 false）。
 * 若 defaultKey 不在 allowedKeys 内且 allowedKeys 非空，则以 allowedKeys[0] 兜底，保证输出永远是白名单字段名。
 */
export function parseLedgerSort(
  params: Readonly<Record<string, unknown>> | undefined,
  allowedKeys: readonly string[],
  defaultKey: string,
  defaultDir: LedgerSortDir = 'asc',
): LedgerSort {
  const fallbackKey = allowedKeys.length > 0 && !allowedKeys.includes(defaultKey) ? (allowedKeys[0] as string) : defaultKey;
  const fallbackDir: LedgerSortDir = defaultDir === 'desc' ? 'desc' : 'asc';
  const requestedKey = firstString(params?.sort).trim();
  if (requestedKey === '' || !allowedKeys.includes(requestedKey)) {
    return { key: fallbackKey, dir: fallbackDir, active: false };
  }
  const requestedDir = normalizeDir(params?.sortDir);
  return { key: requestedKey, dir: requestedDir ?? fallbackDir, active: true };
}

function appendQueryValue(sp: URLSearchParams, key: string, value: LedgerQueryValue): void {
  if (value === undefined || value === null || value === '') return;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item === undefined || item === null || item === '') continue;
      sp.append(key, String(item));
    }
    return;
  }
  sp.set(key, String(value));
}

/**
 * 生成列排序链接：保留筛选/分页参数（去掉 `page`），同列再次点击翻转 asc/desc，换列默认 asc。
 * `sort`/`sortDir` 由本函数统一覆盖写入，避免旧排序参数残留。
 */
export function buildSortHref(
  basePath: string,
  query: LedgerQueryParams | undefined,
  sort: Pick<LedgerSort, 'key' | 'dir'>,
  columnKey: string,
): string {
  const sp = new URLSearchParams();
  if (query !== undefined) {
    for (const [key, value] of Object.entries(query)) {
      if (key === 'page' || key === 'sort' || key === 'sortDir') continue;
      appendQueryValue(sp, key, value);
    }
  }
  const nextDir: LedgerSortDir = columnKey === sort.key ? (sort.dir === 'asc' ? 'desc' : 'asc') : 'asc';
  sp.set('sort', columnKey);
  sp.set('sortDir', nextDir);
  return `${basePath}?${sp.toString()}`;
}

function normalizeCell(raw: LedgerCellInput, align: LedgerAlign): LedgerCellVm {
  if (raw === null || raw === undefined) return { text: '', tone: '', href: '', align };
  if (typeof raw === 'string' || typeof raw === 'number') {
    return { text: String(raw), tone: '', href: '', align };
  }
  const tone = raw.tone !== undefined && TONES.has(raw.tone) ? raw.tone : '';
  return { text: raw.text, tone, href: raw.href ?? '', align };
}

function normalizeAlign(align: LedgerAlign | undefined): LedgerAlign {
  return align === 'right' || align === 'center' ? align : 'left';
}

/**
 * 构建台账表格 VM：列配置 + 预渲染行 + 当前排序 → 模板可直接展示的 `LedgerTableVm`。
 * 勾选语义：`name="ids"`、`value=row.id`；当前页勾选（selected / selectedIds 并集），跨页由「全选当前筛选结果」单独动作处理。
 */
export function buildLedgerTableVm(input: LedgerTableInput): LedgerTableVm {
  const selectable = input.selectable === true;
  const selectedIds = new Set(input.selectedIds ?? []);
  const query = input.query;

  const columns: LedgerColumnVm[] = input.columns.map((col: LedgerColumnConfig) => {
    const align = normalizeAlign(col.align);
    const sortable = col.sortable === true;
    const sortActive = sortable && input.sort.key === col.key;
    const ariaSort: LedgerColumnVm['ariaSort'] = sortActive
      ? input.sort.dir === 'desc'
        ? 'descending'
        : 'ascending'
      : 'none';
    const sortHref = sortable ? buildSortHref(input.basePath, query, input.sort, col.key) : '';
    const nextDir: LedgerSortDir = sortActive && input.sort.dir === 'asc' ? 'desc' : 'asc';
    const sortIndicator = sortActive ? (input.sort.dir === 'desc' ? '▼' : '▲') : '';
    const sortAriaLabel = sortable ? `按${col.label}${nextDir === 'desc' ? '降序' : '升序'}排序` : '';
    return { key: col.key, label: col.label, sortable, ariaSort, sortHref, sortActive, sortIndicator, sortAriaLabel, align };
  });

  const rows: LedgerRowVm[] = input.rows.map((row: LedgerRowRaw) => {
    const checked = row.selected === true || selectedIds.has(row.id);
    const cells: LedgerCellVm[] = input.columns.map((col) =>
      normalizeCell(row.cells[col.key], normalizeAlign(col.align)),
    );
    return { id: row.id, checked, href: row.href ?? '', cells };
  });

  const checkedOnPage = rows.reduce((count, row) => (row.checked ? count + 1 : count), 0);
  const selectedCount = input.selectedCount !== undefined ? input.selectedCount : checkedOnPage;
  const emptyText = input.emptyText !== undefined && input.emptyText !== '' ? input.emptyText : DEFAULT_EMPTY_TEXT;
  const hasRows = rows.length > 0;

  return {
    caption: input.caption ?? '',
    selectable,
    columns,
    rows,
    hasRows,
    empty: { text: emptyText, href: input.emptyHref ?? '', linkLabel: input.emptyLinkLabel ?? '' },
    emptyText,
    selectedCount,
    allOnPageChecked: hasRows && checkedOnPage === rows.length,
    colSpan: columns.length + (selectable ? 1 : 0),
  };
}
