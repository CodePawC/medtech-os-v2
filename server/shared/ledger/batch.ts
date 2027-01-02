/**
 * 台账公共层（P8-1）：批量勾选解析 / 批量操作条 VM / 批量结果汇总 / 分块。
 * 纯函数 + zod；不写 sessionStorage/JS。跨页勾选采用「当前页勾选 + 文案提示 + 全选当前筛选结果单独动作并二次确认」。
 */
import { z } from 'zod';
import { ERROR_CODES, badRequest, unprocessable } from '../errors.js';
import type {
  BatchActionConfig,
  BatchItemResult,
  BatchResultItemVm,
  BatchResultVm,
  LedgerBatchActionVm,
  LedgerBatchBarInput,
  LedgerBatchBarVm,
  LedgerSelectAllVm,
} from './types.js';

/** 单次批量操作上限（与服务端 limit 校验、UI 提示共用）。 */
export const LEDGER_BATCH_MAX = 200;

/** 全选当前筛选结果的表单字段名（模块 route 读取 `body[LEDGER_SELECT_ALL_FIELD] === '1'` 时按筛选条件服务端解析 ID）。 */
export const LEDGER_SELECT_ALL_FIELD = 'selectAllFiltered';
/** 全选当前筛选结果二次确认字段名（必须同时为 '1' 才允许执行）。 */
export const LEDGER_SELECT_ALL_CONFIRM_FIELD = 'confirmSelectAll';

function normalizeIds(input: string | readonly string[]): string[] {
  const list = Array.isArray(input) ? input : [input];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    for (const piece of String(raw).split(',')) {
      const id = piece.trim();
      if (id === '' || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * 批量 IDs 基础 schema（zod strict）：
 * - 接受单个字符串（重复 `ids` 键被表单解析器折叠时的兜底）、逗号分隔字符串或字符串数组；
 * - 去重、去空、至少 1 条、上限 LEDGER_BATCH_MAX（200）；单 ID ≤ 128 字符；
 * - 模块可 `.extend({ expectedVersions: ..., comment: ... })` 追加通用字段。
 */
export const batchIdsSchema = z
  .object({
    ids: z
      .union([z.string(), z.array(z.string())])
      .transform((value) => normalizeIds(value))
      .pipe(z.array(z.string().min(1).max(128)).min(1).max(LEDGER_BATCH_MAX)),
  })
  .strict();

export type BatchIdsInput = z.infer<typeof batchIdsSchema>;

/** 解析批量 IDs：空选择 → LEDGER_BATCH_EMPTY(422)；超过 200 → LEDGER_BATCH_LIMIT(422)；其它格式问题（未知字段/非字符串项/超长 ID）→ VALIDATION_ERROR(400)。 */
export function parseBatchIds(body: unknown): string[] {
  const parsed = batchIdsSchema.safeParse(body);
  if (parsed.success) return parsed.data.ids;
  const raw = typeof body === 'object' && body !== null ? (body as { ids?: unknown }).ids : undefined;
  const rawList = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : null;
  const stringItems = rawList !== null ? rawList.filter((v): v is string => typeof v === 'string') : [];
  const normalized = normalizeIds(stringItems);
  if (normalized.length > LEDGER_BATCH_MAX) {
    throw unprocessable(ERROR_CODES.LEDGER_BATCH_LIMIT, `单次批量操作最多 ${LEDGER_BATCH_MAX} 条记录`, {
      max: LEDGER_BATCH_MAX,
    });
  }
  const emptySelection =
    raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0) || (rawList !== null && normalized.length === 0);
  if (emptySelection) {
    throw unprocessable(ERROR_CODES.LEDGER_BATCH_EMPTY, '请至少勾选 1 条记录');
  }
  throw badRequest(ERROR_CODES.VALIDATION_ERROR, '批量参数校验失败', parsed.error.issues);
}

/** 按固定大小分块（保持顺序；size 非正整数抛 RangeError）。 */
export function chunkIds(ids: readonly string[], size: number): string[][] {
  if (!Number.isInteger(size) || size <= 0) throw new RangeError('chunk size 必须为正整数');
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

function buttonClassOf(kind: string): string {
  if (kind === 'danger') return 'button button-danger';
  if (kind === 'field') return 'button button-secondary';
  return 'button';
}

function buildActionVm(action: BatchActionConfig, hasSelection: boolean): LedgerBatchActionVm {
  const requiresValue = action.requiresValue === true && (action.valueOptions?.length ?? 0) > 0;
  const defaultValue = action.defaultValue ?? '';
  const valueOptions = requiresValue
    ? (action.valueOptions ?? []).map((opt) => ({ value: opt.value, label: opt.label, selected: opt.value === defaultValue }))
    : [];
  const confirmText =
    action.confirmText !== undefined && action.confirmText !== ''
      ? action.confirmText
      : action.kind === 'danger'
        ? `确认执行「${action.label}」？此操作将改变已选记录。`
        : '';
  return {
    key: action.key,
    label: action.label,
    kind: action.kind,
    buttonClass: buttonClassOf(action.kind),
    disabled: !hasSelection,
    requiresValue,
    valueField: `${action.key}Value`,
    valueLabel: action.valueLabel ?? '目标值',
    valueOptions,
    confirmText,
  };
}

/**
 * 构建批量操作条 VM（`partials/ledger-batch-bar.eta` 的 `it.bar`）：
 * - 0 选中：全部动作按钮 disabled，计数文案提示先勾选；
 * - 全选当前筛选结果：筛选结果多于当前页（或已全选本页）时显示；超过上限 200 条时禁用并提示缩小筛选范围；
 * - 所有文案（含二次确认文案）预计算，模板只展示。
 */
export function buildLedgerBatchBarVm(input: LedgerBatchBarInput): LedgerBatchBarVm {
  const max = input.max ?? LEDGER_BATCH_MAX;
  const selectedCount = Math.max(0, Math.floor(input.selectedCount));
  const pageCount = Math.max(0, Math.floor(input.pageCount));
  const filterTotal = Math.max(0, Math.floor(input.filterTotal));
  const hasSelection = selectedCount > 0;
  const allOnPageChecked = input.allOnPageChecked === true;

  const actions = input.actions.map((action) => buildActionVm(action, hasSelection));
  const overLimit = filterTotal > max;
  const visible = filterTotal > 0 && (allOnPageChecked || filterTotal > pageCount);
  const disabled = overLimit || filterTotal === 0;

  const label = overLimit
    ? `当前筛选结果 ${filterTotal} 条，超过单次上限 ${max} 条，请先缩小筛选范围`
    : `全选当前筛选结果（${filterTotal} 条，上限 ${max} 条）`;
  const hint = overLimit
    ? `全选当前筛选结果仅支持不超过 ${max} 条；当前筛选结果 ${filterTotal} 条，请增加筛选条件后重试。`
    : allOnPageChecked
      ? '已全选本页；勾选仅对当前页生效，如需跨页处理请勾选下方「全选当前筛选结果」并二次确认。'
      : '勾选仅对当前页生效，翻页后需重新勾选；如需跨页处理请使用「全选当前筛选结果」。';
  const confirmText =
    input.confirmAllText !== undefined && input.confirmAllText !== ''
      ? input.confirmAllText
      : `将选中当前筛选结果全部 ${filterTotal} 条记录并执行批量操作，是否继续？`;

  const selectAll: LedgerSelectAllVm = {
    visible,
    disabled,
    overLimit,
    label,
    hint,
    confirmText,
    fieldName: LEDGER_SELECT_ALL_FIELD,
    confirmName: LEDGER_SELECT_ALL_CONFIRM_FIELD,
    value: '1',
    filteredTotal: filterTotal,
    max,
  };

  return {
    selectedCount,
    selectedText: hasSelection ? `已选 ${selectedCount} 条` : '未选择记录，请先勾选下方表格中的记录',
    hasSelection,
    allDisabled: !hasSelection,
    actions,
    hasActions: actions.length > 0,
    actionField: input.actionField ?? 'action',
    selectAll,
  };
}

/** 构建批量结果明细 VM：成功/失败计数、汇总文案 `批量完成：成功 X 条，失败 Y 条`、items 供模板循环。 */
export function buildBatchResultVm(items: readonly BatchItemResult[]): BatchResultVm {
  const vmItems: BatchResultItemVm[] = items.map((item) => ({
    id: item.id,
    label: item.label,
    ok: item.ok,
    tone: item.ok ? 'ok' : 'danger',
    statusLabel: item.ok ? '成功' : '失败',
    code: item.code ?? '',
    message: item.message ?? '',
  }));
  const total = vmItems.length;
  const successCount = vmItems.reduce((count, item) => (item.ok ? count + 1 : count), 0);
  const failureCount = total - successCount;
  return {
    items: vmItems,
    hasItems: total > 0,
    total,
    successCount,
    failureCount,
    allOk: total > 0 && failureCount === 0,
    hasFailure: failureCount > 0,
    summaryTone: total > 0 && failureCount === 0 ? 'ok' : failureCount > 0 ? 'danger' : 'muted',
    summary: `批量完成：成功 ${successCount} 条，失败 ${failureCount} 条`,
    partial: successCount > 0 && failureCount > 0,
  };
}
