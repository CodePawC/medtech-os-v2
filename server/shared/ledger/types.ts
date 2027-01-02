/**
 * 台账公共层（P8-1）公共 VM 类型：列配置 / 排序 / 行与单元格 / 合计条 / 批量动作与结果。
 * 纯类型声明，无运行时依赖；四类台账（医械/非医设备/终端/固定资产）的适配器只填数据、不写 HTML 逻辑。
 * 约定：label/tone/金额/日期等业务文案一律由调用方 view-model 预计算，公共层不做业务判断。
 */

/** 单元格与列对齐方式。 */
export type LedgerAlign = 'left' | 'right' | 'center';

/** 排序方向（URL 参数 `sortDir`）。 */
export type LedgerSortDir = 'asc' | 'desc';

/** 状态/合计条 tone 词表（对应 tokens.css `.badge-<tone>`；info 由 ledger.css 补充）。 */
export type LedgerTone = 'ok' | 'warn' | 'danger' | 'info' | 'muted';

/** 列配置：模块适配器声明列顺序/标题/是否可排序/对齐。不输出内联 style（列宽由模块 CSS 控制）。 */
export interface LedgerColumnConfig {
  readonly key: string;
  readonly label: string;
  readonly sortable?: boolean;
  readonly align?: LedgerAlign;
}

/** 排序解析结果：`key` 必在 allowedKeys 白名单内；`active` 表示请求显式携带了合法 sort 参数（非默认回落）。 */
export interface LedgerSort {
  readonly key: string;
  readonly dir: LedgerSortDir;
  readonly active: boolean;
}

/** 列表查询参数（筛选/分页/排序）：值为标量或标量数组；undefined/null/空串在生成链接时忽略。 */
export type LedgerQueryValue = string | number | boolean | null | undefined | readonly (string | number)[];
export type LedgerQueryParams = Readonly<Record<string, LedgerQueryValue>>;

/** 单元格原始输入：字符串简写或预计算对象（tone 为空串表示普通文本，href 为空串表示非链接）。 */
export interface LedgerCellRaw {
  readonly text: string;
  readonly tone?: LedgerTone | '';
  readonly href?: string;
}

export type LedgerCellInput = string | number | null | undefined | LedgerCellRaw;

/** 行原始输入：cells 以列 key 为键；selected=true 或出现在 selectedIds 中即勾选。 */
export interface LedgerRowRaw {
  readonly id: string;
  readonly cells: Readonly<Record<string, LedgerCellInput>>;
  readonly href?: string;
  readonly selected?: boolean;
}

/** 表格 VM 输入。 */
export interface LedgerTableInput {
  readonly columns: readonly LedgerColumnConfig[];
  readonly rows: readonly LedgerRowRaw[];
  readonly sort: LedgerSort;
  readonly basePath: string;
  readonly query?: LedgerQueryParams;
  readonly selectable?: boolean;
  readonly caption?: string;
  readonly emptyText?: string;
  readonly emptyHref?: string;
  readonly emptyLinkLabel?: string;
  /** 已勾选 ID 列表（表单回显用）；与 row.selected 取并集。 */
  readonly selectedIds?: readonly string[];
  /** 覆盖选中计数（默认按当前页已勾选行数计算）。 */
  readonly selectedCount?: number;
}

/** 表头列 VM：sortHref 为空串表示不可排序；ariaSort 为 WAI-ARIA `aria-sort` 取值。 */
export interface LedgerColumnVm {
  readonly key: string;
  readonly label: string;
  readonly sortable: boolean;
  readonly ariaSort: 'ascending' | 'descending' | 'none';
  readonly sortHref: string;
  readonly sortActive: boolean;
  readonly sortIndicator: string;
  readonly sortAriaLabel: string;
  readonly align: LedgerAlign;
}

/** 单元格 VM：text 已转义由模板输出；tone 非空时渲染 `.badge.badge-<tone>`。 */
export interface LedgerCellVm {
  readonly text: string;
  readonly tone: LedgerTone | '';
  readonly href: string;
  readonly align: LedgerAlign;
}

/** 行 VM：勾选框 name="ids"、value=row.id。 */
export interface LedgerRowVm {
  readonly id: string;
  readonly checked: boolean;
  readonly href: string;
  readonly cells: readonly LedgerCellVm[];
}

/** 空态 VM：与 `partials/empty-state.eta` 的 `it.empty` 契约一致。 */
export interface LedgerEmptyVm {
  readonly text: string;
  readonly href: string;
  readonly linkLabel: string;
}

/** 台账表格 VM（`partials/ledger-table.eta` 的 `it.table`）。 */
export interface LedgerTableVm {
  readonly caption: string;
  readonly selectable: boolean;
  readonly columns: readonly LedgerColumnVm[];
  readonly rows: readonly LedgerRowVm[];
  readonly hasRows: boolean;
  readonly empty: LedgerEmptyVm;
  readonly emptyText: string;
  readonly selectedCount: number;
  readonly allOnPageChecked: boolean;
  /** 空态/表头跨列数：columns.length + (selectable ? 1 : 0)。 */
  readonly colSpan: number;
}

/** 合计条单项输入：label/value 预格式化字符串；tone 可空。 */
export interface LedgerSummaryItemInput {
  readonly label: string;
  readonly value: string;
  readonly tone?: LedgerTone | '';
  readonly hint?: string;
}

/** 合计条 VM（`partials/ledger-summary.eta` 的 `it.summary`）。 */
export interface LedgerSummaryVm {
  readonly ariaLabel: string;
  readonly items: readonly LedgerSummaryItemVm[];
  readonly hasItems: boolean;
}

export interface LedgerSummaryItemVm {
  readonly label: string;
  readonly value: string;
  readonly tone: LedgerTone | '';
  readonly hint: string;
}

/** 批量动作配置（模块适配器声明；按钮 kind 决定样式与确认提示）。 */
export interface BatchActionConfig {
  readonly key: string;
  readonly label: string;
  readonly kind: 'status' | 'field' | 'danger' | string;
  readonly confirmText?: string;
  readonly requiresValue?: boolean;
  readonly valueOptions?: readonly { readonly value: string; readonly label: string }[];
  readonly valueLabel?: string;
  /** 默认选中值（requiresValue 时可选）。 */
  readonly defaultValue?: string;
}

/** 批量操作条输入。 */
export interface LedgerBatchBarInput {
  readonly actions: readonly BatchActionConfig[];
  readonly selectedCount: number;
  readonly allOnPageChecked?: boolean;
  readonly pageCount: number;
  readonly filterTotal: number;
  readonly confirmAllText?: string;
  readonly actionField?: string;
  readonly max?: number;
}

/** 批量动作按钮 VM（全部字段预计算，模板只展示）。 */
export interface LedgerBatchActionVm {
  readonly key: string;
  readonly label: string;
  readonly kind: string;
  readonly buttonClass: string;
  readonly disabled: boolean;
  readonly requiresValue: boolean;
  readonly valueField: string;
  readonly valueLabel: string;
  readonly valueOptions: readonly { readonly value: string; readonly label: string; readonly selected: boolean }[];
  readonly confirmText: string;
}

/** 「全选当前筛选结果」二次确认块 VM。 */
export interface LedgerSelectAllVm {
  readonly visible: boolean;
  readonly disabled: boolean;
  readonly overLimit: boolean;
  readonly label: string;
  readonly hint: string;
  readonly confirmText: string;
  readonly fieldName: string;
  readonly confirmName: string;
  readonly value: string;
  readonly filteredTotal: number;
  readonly max: number;
}

/** 批量操作条 VM（`partials/ledger-batch-bar.eta` 的 `it.bar`；外层由页面提供 `<form method="post">`）。 */
export interface LedgerBatchBarVm {
  readonly selectedCount: number;
  readonly selectedText: string;
  readonly hasSelection: boolean;
  readonly allDisabled: boolean;
  readonly actions: readonly LedgerBatchActionVm[];
  readonly hasActions: boolean;
  readonly actionField: string;
  readonly selectAll: LedgerSelectAllVm;
}

/** 批量单条结果输入。 */
export interface BatchItemResult {
  readonly id: string;
  readonly label: string;
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
}

/** 批量结果明细 VM（`partials/ledger-batch-result.eta` 的 `it.result`）。 */
export interface BatchResultVm {
  readonly items: readonly BatchResultItemVm[];
  readonly hasItems: boolean;
  readonly total: number;
  readonly successCount: number;
  readonly failureCount: number;
  readonly allOk: boolean;
  readonly hasFailure: boolean;
  readonly summaryTone: 'ok' | 'danger' | 'muted';
  readonly summary: string;
  readonly partial: boolean;
}

export interface BatchResultItemVm {
  readonly id: string;
  readonly label: string;
  readonly ok: boolean;
  readonly tone: 'ok' | 'danger';
  readonly statusLabel: string;
  readonly code: string;
  readonly message: string;
}

/** CSV 列定义：key 对应行对象字段，header 为表头文案。 */
export interface LedgerCsvColumn {
  readonly key: string;
  readonly header: string;
}

/** 截断结果：rows 为截断后的行；truncated 表示是否发生截断；total 为原始总行数。 */
export interface LedgerTruncateResult<T> {
  readonly rows: T[];
  readonly truncated: boolean;
  readonly total: number;
}
