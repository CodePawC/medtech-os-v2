# 台账公共层（P8-1）接口与模块适配器接入契约

> 适用范围：四类台账（医械 `equipment` / 非医设备 `non-medical-equipment` / 终端 `terminals` / 固定资产 `fixed-assets`）。
> 公共层只提供「表格 VM / 排序 / 批量条 / 批量结果 / 合计条 / CSV 行构建与截断」纯函数与展示 partial，不做 DB/IO、不做业务判断、不引入新依赖。
> 业务文案（label / tone / 金额 / 日期 / 权限）一律由各模块 view-model 预计算。

## 1. 文件清单

| 路径 | 职责 |
| --- | --- |
| `server/shared/ledger/types.ts` | 公共 VM 类型（列/排序/行/单元格/合计条/批量动作/批量结果/CSV 列/截断结果） |
| `server/shared/ledger/table.ts` | `parseLedgerSort` / `buildSortHref` / `buildLedgerTableVm` |
| `server/shared/ledger/summary.ts` | `buildLedgerSummaryVm` |
| `server/shared/ledger/batch.ts` | `LEDGER_BATCH_MAX` / `batchIdsSchema` / `parseBatchIds` / `chunkIds` / `buildLedgerBatchBarVm` / `buildBatchResultVm` |
| `server/shared/ledger/csv.ts` | `LEDGER_EXPORT_LIMIT` / `truncateLedgerRows` / `buildLedgerCsv` / `buildLedgerCsvResponseMeta` / `buildLedgerCsvDownloadHeaders` |
| `server/shared/ledger/index.ts` | 汇总导出（模块统一 `import ... from '../../shared/ledger/index.js'`） |
| `server/views/partials/ledger-table.eta` | 台账表格（caption / 排序表头 / 勾选列 `name="ids"` / tone 徽标 / 链接单元格 / 空态复用 `empty-state`） |
| `server/views/partials/ledger-batch-bar.eta` | 批量操作条（计数文案、动作按钮/下拉、危险动作二次确认、全选当前筛选结果确认块） |
| `server/views/partials/ledger-summary.eta` | 合计条（`role="status"`，循环 `items`） |
| `server/views/partials/ledger-batch-result.eta` | 批量结果明细（汇总徽标 + 逐条成功/失败） |
| `public/css/ledger.css` | 台账公共样式（经 `base.eta` 的 `ledgerCss` 槽按页加载，默认不进首页预算） |
| `server/shared/errors.ts` | 新增错误码 `LEDGER_BATCH_EMPTY` / `LEDGER_BATCH_LIMIT` / `LEDGER_BATCH_PARTIAL` |

## 2. 公共 API 签名

```ts
// table.ts
parseLedgerSort(params, allowedKeys: readonly string[], defaultKey: string, defaultDir?: 'asc' | 'desc'): LedgerSort
buildSortHref(basePath: string, query: LedgerQueryParams | undefined, sort: Pick<LedgerSort, 'key' | 'dir'>, columnKey: string): string
buildLedgerTableVm(input: LedgerTableInput): LedgerTableVm

// summary.ts
buildLedgerSummaryVm(items: readonly LedgerSummaryItemInput[], ariaLabel?: string): LedgerSummaryVm

// batch.ts
LEDGER_BATCH_MAX = 200
LEDGER_SELECT_ALL_FIELD = 'selectAllFiltered'
LEDGER_SELECT_ALL_CONFIRM_FIELD = 'confirmSelectAll'
batchIdsSchema // z.object({ ids: string | string[] }).transform(去重/去空).pipe(min 1, max 200)
parseBatchIds(body: unknown): string[] // 失败抛 AppError：EMPTY/LIMIT=422，其它=400 VALIDATION_ERROR
chunkIds(ids: readonly string[], size: number): string[][]
buildLedgerBatchBarVm(input: LedgerBatchBarInput): LedgerBatchBarVm
buildBatchResultVm(items: readonly BatchItemResult[]): BatchResultVm

// csv.ts（内部调用 shared/csv 的 toCsv / csvDownloadHeaders）
LEDGER_EXPORT_LIMIT = 10000
LEDGER_EXPORT_TRUNCATED_HEADER = 'X-Export-Truncated'
LEDGER_EXPORT_TRUNCATED_VALUE = 'true'
truncateLedgerRows<T>(rows: readonly T[], limit?: number): { rows: T[]; truncated: boolean; total: number }
buildLedgerCsv(columns: readonly LedgerCsvColumn[], rows: readonly Record<string, CsvCell>[]): string
buildLedgerCsvResponseMeta(truncated: boolean): Record<string, string>
buildLedgerCsvDownloadHeaders(filename: string, truncated: boolean): Record<string, string>
```

## 3. 页面接入契约（列表页）

1. **加载样式**：页面 `baseVm.assets` 显式给 `ledgerCss: '/public/css/ledger.css'`（不默认加载，不改首页预算）。
2. **排序解析**：模块 page-model 用 `parseLedgerSort(query, allowedSortKeys, defaultKey, defaultDir)`；`sort.key` 必在 `allowedSortKeys` 白名单内，repository 只把白名单 key 映射成固定列名（禁止把用户串拼进 SQL）。
3. **列配置**：模块 `constants.ts` 或 `page-model.ts` 声明 `LedgerColumnConfig[]`（`key` 用 camelCase，对应行 cells 键）；`align: 'right'` 用于金额/数量列；不写内联 `style`/宽度。
4. **行映射**：把列表行映射为 `LedgerRowRaw { id, cells: Record<colKey, string | { text, tone?, href? }>, href?, selected? }`；状态列给 `{ text: 状态中文, tone: 'ok'|'warn'|'danger'|'info'|'muted' }`；主键列可给 `href`。
5. **构建 VM**：`buildLedgerTableVm({ columns, rows, sort, basePath, query, selectable, caption, emptyText, emptyHref, emptyLinkLabel, selectedIds })`；`query` 传当前筛选参数（`buildSortHref` 自动去掉 `page` 并保留其余筛选）。
6. **模板**：列表页外层 `<form method="post" action="<批量路由>">` 包裹 `<%~ include("../partials/ledger-table", { table: it.table }) %>` 与 `<%~ include("../partials/ledger-batch-bar", { bar: it.bar }) %>`；合计条 `<%~ include("../partials/ledger-summary", { summary: it.summary }) %>`；批量结果 `<%~ include("../partials/ledger-batch-result", { result: it.batchResult }) %>`。`ledger-batch-bar.eta` 自身不输出 `<form>`。
7. **排序链接**：表头由 VM 输出 `aria-sort`（`ascending`/`descending`/`none`）与 `sortHref`，模板不写比较逻辑。

## 4. 批量操作接入契约

### 4.1 跨页勾选（纯表单，无 sessionStorage/JS）

- 勾选框固定 `name="ids"`、`value="<row.id>"`；提交到批量路由时得到 `ids: string[]`（当前页勾选）。
- 页面文案明确提示「勾选仅对当前页生效；如需跨页处理请使用全选当前筛选结果并二次确认」（由 `buildLedgerBatchBarVm` 的 `selectAll.hint` / 模板静态文案提供）。
- **全选当前筛选结果**：`ledger-batch-bar.eta` 在 `<details>` 二次确认块中提交 `selectAllFiltered=<actionKey>` + `confirmSelectAll=1`（隐藏字段）+ 当前筛选隐藏字段（模块模板在 `<form>` 内自行输出筛选 hidden，如 `q`/`status` 等）。
- 模块批量路由判定：`body.selectAllFiltered` 存在且 `body.confirmSelectAll === '1'` 时，按当前筛选条件在服务端解析全部匹配 ID（复用列表 WHERE），超过 `LEDGER_BATCH_MAX` 返回 `LEDGER_BATCH_LIMIT`（422），并复用 `chunkIds` 分块处理；未带确认字段时拒绝（`LEDGER_BATCH_EMPTY` 或模块既有校验错误）。

### 4.2 路由解析

```ts
const ids = parseBatchIds(req.body); // 去重/非空/上限 200；空→LEDGER_BATCH_EMPTY，超限→LEDGER_BATCH_LIMIT
// 需要附加字段时用 batchIdsSchema.extend({ comment: z.string().max(500).optional(), ... }) 后 safeParse
```

- 批量动作 `key` 来自 `BatchActionConfig.key`（提交字段 `name="action"`，可由 `actionField` 改）；`requiresValue` 动作的下拉字段为 `<key>Value`。
- 逐条执行：每条独立校验/状态机/留痕（与单条命令同规则），收集 `BatchItemResult[]`；部分失败返回 `LEDGER_BATCH_PARTIAL` 错误码用于 API 响应或结果页标识（HTTP 语义由模块 route 决定，SSR 直接渲染结果页）。

### 4.3 批量操作条与结果

```ts
const bar = buildLedgerBatchBarVm({
  actions,                 // BatchActionConfig[]：kind 'status'|'field'|'danger'；danger/confirmText 走 <details> 二次确认
  selectedCount,           // 提交后回显或 0
  allOnPageChecked,        // 来自 table.allOnPageChecked
  pageCount,               // 当前页行数
  filterTotal,             // 当前筛选总条数（> pageCount 或已全选本页时显示全选块；>200 禁用）
});
const result = buildBatchResultVm(items); // summary = `批量完成：成功 X 条，失败 Y 条`；summaryTone ok/danger/muted
```

## 5. CSV 导出接入契约

```ts
const { rows, truncated, total } = truncateLedgerRows(allRows); // 上限 LEDGER_EXPORT_LIMIT=10000（四模块统一截断，不再全量导出）
const csv = buildLedgerCsv(columns, rows);                      // 列顺序=columns；转义/BOM/公式注入由 shared/csv.toCsv 负责
const filename = csvFilename('医械台账', new Date());          // shared/csv.ts
reply.headers(buildLedgerCsvDownloadHeaders(filename, truncated)); // = csvDownloadHeaders + X-Export-Truncated: true（仅截断时）
return reply.type('text/csv; charset=utf-8').send(csv);
```

- 响应头约定：截断时 `X-Export-Truncated: true`，未截断不输出该头（`buildLedgerCsvResponseMeta` 返回 `{}`）；与 `equipment/routes-export.ts` 既有口径一致。
- 固定资产导出由「全量不截断」改为统一走 `truncateLedgerRows`（截断时带 `X-Export-Truncated: true`），由模块线在接入 PR 中落地。

## 6. 错误码（`server/shared/errors.ts` 新增）

| 错误码 | 默认 HTTP | 含义 |
| --- | --- | --- |
| `LEDGER_BATCH_EMPTY` | 422 | 批量请求未勾选任何记录（`ids` 为空） |
| `LEDGER_BATCH_LIMIT` | 422 | 单次批量超过 `LEDGER_BATCH_MAX`（200）条，`details: { max }` |
| `LEDGER_BATCH_PARTIAL` | 422/200（模块定） | 批量部分成功部分失败，结果明细见 `BatchResultVm` |

## 7. 模块适配器检查清单（B2/C/D/E 派单用）

- [ ] `assets.ledgerCss = '/public/css/ledger.css'` 仅列表页（及批量结果页）加载。
- [ ] 列配置 ≥ 关键台账字段（编码/名称/分类/科室/责任人/状态/金额/日期），至少编码/名称/金额/状态可排序。
- [ ] `parseLedgerSort` 白名单 → repository 固定列名映射；`buildSortHref` 保留全部筛选参数。
- [ ] 行 cells 的 `tone` 仅用 `ok|warn|danger|info|muted`；模板不写状态判断。
- [ ] 批量路由用 `parseBatchIds` / `batchIdsSchema.extend`；逐条写留痕；`selectAllFiltered` + `confirmSelectAll` 二次确认；超 200 拒绝。
- [ ] 批量结果页用 `buildBatchResultVm` + `ledger-batch-result.eta`。
- [ ] 导出统一 `truncateLedgerRows` + `buildLedgerCsv` + `buildLedgerCsvDownloadHeaders`，保留 `X-Export-Truncated: true`。
- [ ] 单测覆盖排序非法回落、勾选、空态、批量上限/去重/结果汇总、CSV 列顺序与截断标记。
