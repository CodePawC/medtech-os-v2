/**
 * 台账公共层（P8-1）批量操作纯函数单元测试：
 * batchIdsSchema/parseBatchIds（去重/空/超 200 拒绝/逗号分隔/单值）、chunkIds、buildLedgerBatchBarVm（禁用态/全选确认/超上限）、
 * buildBatchResultVm（成功失败计数与汇总文案）。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { AppError, ERROR_CODES } from '../../server/shared/errors.js';
import {
  LEDGER_BATCH_MAX,
  LEDGER_SELECT_ALL_CONFIRM_FIELD,
  LEDGER_SELECT_ALL_FIELD,
  batchIdsSchema,
  buildBatchResultVm,
  buildLedgerBatchBarVm,
  chunkIds,
  parseBatchIds,
  type BatchActionConfig,
} from '../../server/shared/ledger/index.js';

const ACTIONS: BatchActionConfig[] = [
  { key: 'set_status', label: '批量变更状态', kind: 'status', requiresValue: true, valueOptions: [{ value: 'in_use', label: '在用' }, { value: 'idle', label: '闲置' }], defaultValue: 'in_use', valueLabel: '目标状态' },
  { key: 'update_department', label: '批量修改科室', kind: 'field', requiresValue: true, valueOptions: [{ value: 'D1', label: '影像科' }] },
  { key: 'scrap', label: '批量报废', kind: 'danger', confirmText: '确认将已选设备批量报废？报废后不可恢复。' },
];

describe('ledger/batch：batchIdsSchema 与 parseBatchIds', () => {
  it('去重并保留首次出现顺序（数组/单值/逗号分隔/去空白）', () => {
    expect(parseBatchIds({ ids: ['EQ-1', 'EQ-2', 'EQ-1', ' EQ-3 ', ''] })).toEqual(['EQ-1', 'EQ-2', 'EQ-3']);
    expect(parseBatchIds({ ids: 'EQ-1, EQ-2,EQ-1' })).toEqual(['EQ-1', 'EQ-2']);
    expect(parseBatchIds({ ids: 'EQ-9' })).toEqual(['EQ-9']);
  });

  it('空选择拒绝：LEDGER_BATCH_EMPTY / 422', () => {
    for (const body of [{ ids: [] }, { ids: '' }, { ids: '  ,  ' }, { ids: ['', '  '] }, {}, { ids: null }]) {
      let caught: unknown;
      try {
        parseBatchIds(body);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      const e = caught as AppError;
      expect(e.code).toBe(ERROR_CODES.LEDGER_BATCH_EMPTY);
      expect(e.status).toBe(422);
    }
  });

  it('有内容但类型错误（数字/非字符串项）→ VALIDATION_ERROR / 400', () => {
    for (const body of [{ ids: 123 }, { ids: ['EQ-1', 2] }, { ids: { a: 1 } }]) {
      let caught: unknown;
      try {
        parseBatchIds(body);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe(ERROR_CODES.VALIDATION_ERROR);
      expect((caught as AppError).status).toBe(400);
    }
  });

  it('上限 200：恰好 200 通过，201 拒绝 LEDGER_BATCH_LIMIT / 422（含 details.max）', () => {
    expect(LEDGER_BATCH_MAX).toBe(200);
    const atMax = Array.from({ length: 200 }, (_, i) => `EQ-${i}`);
    expect(parseBatchIds({ ids: atMax })).toHaveLength(200);
    // 去重后 200 也通过（重复项不计数）
    expect(parseBatchIds({ ids: [...atMax, ...atMax.slice(0, 50)] })).toHaveLength(200);
    let caught: unknown;
    try {
      parseBatchIds({ ids: [...atMax, 'EQ-200'] });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AppError);
    const e = caught as AppError;
    expect(e.code).toBe(ERROR_CODES.LEDGER_BATCH_LIMIT);
    expect(e.status).toBe(422);
    expect(e.details).toEqual({ max: 200 });
  });

  it('上限 200：逗号分隔字符串超 200 同样 LEDGER_BATCH_LIMIT；超限优先于非字符串项校验', () => {
    const csv = Array.from({ length: 201 }, (_, i) => `EQ-${i}`).join(',');
    expect(() => parseBatchIds({ ids: csv })).toThrowError(/最多 200 条/);
    try {
      parseBatchIds({ ids: csv });
    } catch (err) {
      expect((err as AppError).code).toBe(ERROR_CODES.LEDGER_BATCH_LIMIT);
    }
    const mixed = [...Array.from({ length: 201 }, (_, i) => `EQ-${i}`), 42];
    try {
      parseBatchIds({ ids: mixed });
      throw new Error('should throw');
    } catch (err) {
      expect((err as AppError).code).toBe(ERROR_CODES.LEDGER_BATCH_LIMIT);
    }
  });

  it('未知字段/超长 ID → VALIDATION_ERROR / 400；batchIdsSchema 可被模块 extend', () => {
    let caught: unknown;
    try {
      parseBatchIds({ ids: ['EQ-1'], hacker: 'x' });
    } catch (err) {
      caught = err;
    }
    expect((caught as AppError).code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect((caught as AppError).status).toBe(400);
    expect(batchIdsSchema.safeParse({ ids: ['x'.repeat(129)] }).success).toBe(false);
    // 模块扩展：extend 追加 comment 后仍保持 strict 与 ids 归一化/上限校验
    const extended = batchIdsSchema.extend({ comment: z.string().max(5).optional() });
    expect(extended.safeParse({ ids: ['EQ-1', 'EQ-1'], comment: 'x' })).toMatchObject({ success: true, data: { ids: ['EQ-1'], comment: 'x' } });
    expect(extended.safeParse({ ids: ['EQ-1'], comment: 'toolong' }).success).toBe(false);
    expect(extended.safeParse({ ids: ['EQ-1'], hacker: 1 }).success).toBe(false);
    expect(extended.safeParse({ ids: [] }).success).toBe(false);
  });
});

describe('ledger/batch：chunkIds', () => {
  it('按 size 分块保持顺序；空数组返回空；非正整数抛 RangeError', () => {
    expect(chunkIds(['a', 'b', 'c', 'd', 'e'], 2)).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
    expect(chunkIds([], 10)).toEqual([]);
    expect(chunkIds(['a'], 10)).toEqual([['a']]);
    expect(() => chunkIds(['a'], 0)).toThrow(RangeError);
    expect(() => chunkIds(['a'], -1)).toThrow(RangeError);
    expect(() => chunkIds(['a'], 1.5)).toThrow(RangeError);
  });
});

describe('ledger/batch：buildLedgerBatchBarVm', () => {
  it('0 选中：全部动作禁用、hasSelection=false、文案提示先勾选、不显示全选块', () => {
    const vm = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 0, pageCount: 20, filterTotal: 20 });
    expect(vm.hasSelection).toBe(false);
    expect(vm.selectedCount).toBe(0);
    expect(vm.selectedText).toContain('未选择记录');
    expect(vm.allDisabled).toBe(true);
    expect(vm.actions).toHaveLength(3);
    expect(vm.actions.every((a) => a.disabled)).toBe(true);
    expect(vm.selectAll.visible).toBe(false);
    expect(vm.hasActions).toBe(true);
    expect(vm.actionField).toBe('action');
  });

  it('动作 VM：kind→按钮样式、requiresValue 下拉选项 selected、危险动作默认确认文案', () => {
    const vm = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 3, pageCount: 20, filterTotal: 120 });
    expect(vm.selectedText).toBe('已选 3 条');
    expect(vm.actions[0]!.buttonClass).toBe('button');
    expect(vm.actions[0]!.requiresValue).toBe(true);
    expect(vm.actions[0]!.valueField).toBe('set_statusValue');
    expect(vm.actions[0]!.valueOptions).toEqual([
      { value: 'in_use', label: '在用', selected: true },
      { value: 'idle', label: '闲置', selected: false },
    ]);
    expect(vm.actions[1]!.buttonClass).toBe('button button-secondary');
    expect(vm.actions[1]!.valueOptions[0]!.selected).toBe(false);
    expect(vm.actions[2]!.buttonClass).toBe('button button-danger');
    expect(vm.actions[2]!.confirmText).toBe('确认将已选设备批量报废？报废后不可恢复。');
    expect(vm.actions[2]!.disabled).toBe(false);
  });

  it('无 confirmText 的 danger 动作生成默认确认文案；非危险动作不生成确认', () => {
    const vm = buildLedgerBatchBarVm({
      actions: [
        { key: 'disable', label: '批量停用', kind: 'danger' },
        { key: 'move', label: '批量调拨', kind: 'status' },
      ],
      selectedCount: 1,
      pageCount: 10,
      filterTotal: 10,
    });
    expect(vm.actions[0]!.confirmText).toBe('确认执行「批量停用」？此操作将改变已选记录。');
    expect(vm.actions[1]!.confirmText).toBe('');
  });

  it('全选当前筛选结果：筛选结果多于当前页时显示，确认文案/字段名预计算', () => {
    const vm = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 2, pageCount: 20, filterTotal: 120 });
    const sa = vm.selectAll;
    expect(sa.visible).toBe(true);
    expect(sa.disabled).toBe(false);
    expect(sa.overLimit).toBe(false);
    expect(sa.label).toBe('全选当前筛选结果（120 条，上限 200 条）');
    expect(sa.confirmText).toBe('将选中当前筛选结果全部 120 条记录并执行批量操作，是否继续？');
    expect(sa.fieldName).toBe(LEDGER_SELECT_ALL_FIELD);
    expect(sa.confirmName).toBe(LEDGER_SELECT_ALL_CONFIRM_FIELD);
    expect(sa.value).toBe('1');
    expect(sa.filteredTotal).toBe(120);
    expect(sa.max).toBe(200);
    expect(sa.hint).toContain('当前页');
  });

  it('全选当前筛选结果：已全选本页时也显示并提示已全选本页；单页且未全选不显示', () => {
    const checked = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 10, allOnPageChecked: true, pageCount: 10, filterTotal: 10 });
    expect(checked.selectAll.visible).toBe(true);
    expect(checked.selectAll.hint).toContain('已全选本页');
    const unchecked = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 1, allOnPageChecked: false, pageCount: 10, filterTotal: 10 });
    expect(unchecked.selectAll.visible).toBe(false);
  });

  it('全选当前筛选结果超过上限（>200）：禁用、不提供确认动作、文案说明缩小筛选范围', () => {
    const vm = buildLedgerBatchBarVm({ actions: ACTIONS, selectedCount: 5, pageCount: 20, filterTotal: 201 });
    expect(vm.selectAll.visible).toBe(true);
    expect(vm.selectAll.overLimit).toBe(true);
    expect(vm.selectAll.disabled).toBe(true);
    expect(vm.selectAll.label).toContain('201 条');
    expect(vm.selectAll.label).toContain('超过单次上限 200 条');
    expect(vm.selectAll.hint).toContain('请增加筛选条件');
  });

  it('confirmAllText 可覆盖默认确认文案；自定义 max/actionField 生效', () => {
    const vm = buildLedgerBatchBarVm({
      actions: [],
      selectedCount: 1,
      pageCount: 10,
      filterTotal: 50,
      confirmAllText: '自定义确认',
      actionField: 'batchAction',
      max: 100,
    });
    expect(vm.selectAll.confirmText).toBe('自定义确认');
    expect(vm.selectAll.max).toBe(100);
    expect(vm.actionField).toBe('batchAction');
    expect(vm.hasActions).toBe(false);
  });
});

describe('ledger/batch：buildBatchResultVm', () => {
  it('全部成功：summaryTone=ok、allOk=true、无失败项', () => {
    const vm = buildBatchResultVm([
      { id: 'EQ-1', label: 'DR 主机', ok: true },
      { id: 'EQ-2', label: 'CT', ok: true },
    ]);
    expect(vm.total).toBe(2);
    expect(vm.successCount).toBe(2);
    expect(vm.failureCount).toBe(0);
    expect(vm.allOk).toBe(true);
    expect(vm.hasFailure).toBe(false);
    expect(vm.partial).toBe(false);
    expect(vm.summaryTone).toBe('ok');
    expect(vm.summary).toBe('批量完成：成功 2 条，失败 0 条');
    expect(vm.items[0]).toEqual({ id: 'EQ-1', label: 'DR 主机', ok: true, tone: 'ok', statusLabel: '成功', code: '', message: '' });
  });

  it('部分失败：计数、partial=true、summaryTone=danger、失败项携带 code/message', () => {
    const vm = buildBatchResultVm([
      { id: 'EQ-1', label: 'DR 主机', ok: true },
      { id: 'EQ-2', label: 'CT', ok: false, code: ERROR_CODES.LEDGER_INVALID_STATE, message: '当前状态不允许报废' },
    ]);
    expect(vm.successCount).toBe(1);
    expect(vm.failureCount).toBe(1);
    expect(vm.allOk).toBe(false);
    expect(vm.hasFailure).toBe(true);
    expect(vm.partial).toBe(true);
    expect(vm.summaryTone).toBe('danger');
    expect(vm.summary).toBe('批量完成：成功 1 条，失败 1 条');
    expect(vm.items[1]).toEqual({
      id: 'EQ-2',
      label: 'CT',
      ok: false,
      tone: 'danger',
      statusLabel: '失败',
      code: 'LEDGER_INVALID_STATE',
      message: '当前状态不允许报废',
    });
  });

  it('全部失败/空列表：summaryTone=danger/muted、hasItems=false', () => {
    const allFail = buildBatchResultVm([{ id: 'EQ-1', label: 'X', ok: false }]);
    expect(allFail.summary).toBe('批量完成：成功 0 条，失败 1 条');
    expect(allFail.summaryTone).toBe('danger');
    expect(allFail.partial).toBe(false);
    const empty = buildBatchResultVm([]);
    expect(empty.hasItems).toBe(false);
    expect(empty.total).toBe(0);
    expect(empty.allOk).toBe(false);
    expect(empty.summaryTone).toBe('muted');
    expect(empty.summary).toBe('批量完成：成功 0 条，失败 0 条');
  });
});
