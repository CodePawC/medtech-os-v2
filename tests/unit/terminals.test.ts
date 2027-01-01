/** terminals 单元测试：schema 契约（.strict() / 校验 / 规范化）+ view-model 视图映射。 */
import { describe, it, expect } from 'vitest';
import {
  createTerminalBatchBodySchema,
  createTerminalBodySchema,
  createTerminalChangeBodySchema,
  createTerminalInventoryBodySchema,
  hostnameSchema,
  ipSchema,
  macSchema,
  terminalBatchActionBodySchema,
  terminalChangeActionFormSchema,
  terminalChangeDecideBodySchema,
  terminalDeviceFormSchema,
  terminalDeviceIdParamSchema,
  terminalInventoryFormSchema,
  terminalInventoryItemFormSchema,
  terminalsListPageQuerySchema,
  updateTerminalBodySchema,
  updateTerminalInventoryItemBodySchema,
} from '../../server/modules/terminals/schema.js';
import {
  TERMINAL_CHANGE_TYPE_LABELS,
  TERMINAL_DEVICE_TYPE_LABELS,
  TERMINAL_STATUS_LABELS,
  TERMINALS_ERROR_CODES,
} from '../../server/modules/terminals/constants.js';
import {
  batchStatusLabel,
  changeStatusLabel,
  changeTypeLabel,
  deviceTypeLabel,
  formatDate,
  formatDateTime,
  formatMoney,
  historyActionLabel,
  inventoryResultLabel,
  inventoryStatusLabel,
  statusLabel,
  toBatchView,
  toChangeView,
  toHistoryView,
  toInventoryItemView,
  toInventoryView,
  toTerminalView,
} from '../../server/modules/terminals/view-model.js';
import { BATCH_ROW, CHANGE_ROW, DEVICE_ROW, HISTORY_ROW, INV_ROW, ITEM_ROW, NOW } from './terminals-fixtures.js';

describe('terminals schema：.strict() 与字段校验', () => {
  it('创建终端设备：默认值、未知字段拒绝、编码/分类/金额/日期/状态校验', () => {
    const ok = createTerminalBodySchema.parse({ assetCode: 'TRM-PC-001', name: ' 工作站 ', categoryId: 'term_desktop' });
    expect(ok).toMatchObject({
      assetCode: 'TRM-PC-001',
      name: '工作站',
      categoryId: 'term_desktop',
      deviceType: 'other',
      hostname: '',
      ipAddress: '',
      macAddress: '',
      status: 'in_stock',
      remark: '',
    });
    expect(createTerminalBodySchema.safeParse({ assetCode: 'TRM-PC-001', name: 'PC', categoryId: 'term_desktop', extra: 1 }).success).toBe(false);
    expect(createTerminalBodySchema.safeParse({ assetCode: 'x', name: 'PC', categoryId: 'term_desktop' }).success).toBe(false);
    expect(createTerminalBodySchema.safeParse({ assetCode: 'TRM PC', name: 'PC', categoryId: 'term_desktop' }).success).toBe(false);
    expect(createTerminalBodySchema.safeParse({ assetCode: 'TRM-PC-001', name: 'PC', categoryId: 'Bad' }).success).toBe(false);
    expect(createTerminalBodySchema.safeParse({ assetCode: 'TRM-PC-001', name: 'PC', categoryId: 'term_desktop', purchaseAmount: '1.234' }).success).toBe(false);
    expect(createTerminalBodySchema.safeParse({ assetCode: 'TRM-PC-001', name: 'PC', categoryId: 'term_desktop', purchasedAt: '2025/01/01' }).success).toBe(false);
    expect(createTerminalBodySchema.safeParse({ assetCode: 'TRM-PC-001', name: 'PC', categoryId: 'term_desktop', status: 'lost' }).success).toBe(false);
    expect(createTerminalBodySchema.safeParse({ assetCode: 'TRM-PC-001', name: 'PC', categoryId: 'term_desktop', deviceType: 'server' }).success).toBe(false);
    const full = createTerminalBodySchema.parse({
      assetCode: 'TRM-PC-001',
      name: 'PC',
      categoryId: 'term_desktop',
      deviceType: 'desktop',
      purchaseAmount: '5200.00',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2028-06-01',
      intakeBatchId: 'TEB-ABCDEF12345678901234',
    });
    expect(full).toMatchObject({ purchaseAmount: '5200.00', intakeBatchId: 'TEB-ABCDEF12345678901234' });
  });

  it('IP / MAC / 主机名：空串允许；IP 每段 ≤255；MAC 转大写；主机名转小写；非法拒绝', () => {
    expect(ipSchema.parse('')).toBe('');
    expect(ipSchema.parse('192.168.1.10')).toBe('192.168.1.10');
    expect(ipSchema.safeParse('256.1.1.1').success).toBe(false);
    expect(ipSchema.safeParse('1.2.3').success).toBe(false);
    expect(ipSchema.safeParse('abc').success).toBe(false);
    expect(macSchema.parse('')).toBe('');
    expect(macSchema.parse('00:1a:2b:3c:4d:5e')).toBe('00:1A:2B:3C:4D:5E');
    expect(macSchema.safeParse('00-1A-2B-3C-4D-5E').success).toBe(false);
    expect(macSchema.safeParse('00:1A:2B:3C:4D').success).toBe(false);
    expect(hostnameSchema.parse(' WS-001 ')).toBe('ws-001');
    expect(hostnameSchema.safeParse('a'.repeat(121)).success).toBe(false);
    const parsed = createTerminalBodySchema.parse({
      assetCode: 'TRM-PC-002',
      name: 'PC',
      categoryId: 'term_desktop',
      ipAddress: '10.0.0.5',
      macAddress: 'aa:bb:cc:dd:ee:ff',
      hostname: 'PC-WS-02',
    });
    expect(parsed).toMatchObject({ ipAddress: '10.0.0.5', macAddress: 'AA:BB:CC:DD:EE:FF', hostname: 'pc-ws-02' });
  });

  it('更新设备：expectedVersion 必填正整数；不含 assetCode；未知字段拒绝', () => {
    expect(updateTerminalBodySchema.safeParse({ name: 'PC', categoryId: 'term_desktop' }).success).toBe(false);
    expect(updateTerminalBodySchema.safeParse({ expectedVersion: 0, name: 'PC', categoryId: 'term_desktop' }).success).toBe(false);
    const ok = updateTerminalBodySchema.parse({ expectedVersion: 2, name: 'PC', categoryId: 'term_desktop', status: 'idle' });
    expect(ok).toMatchObject({ expectedVersion: 2, status: 'idle', comment: '' });
    expect(ok).not.toHaveProperty('assetCode');
    expect(updateTerminalBodySchema.safeParse({ expectedVersion: 2, name: 'PC', categoryId: 'term_desktop', x: 1 }).success).toBe(false);
  });

  it('列表查询与路径参数：筛选 + 分页；SSR 空串归一化；ID 前缀校验', () => {
    expect(terminalsListPageQuerySchema.parse({ q: '', page: '', deviceType: '', status: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(
      terminalsListPageQuerySchema.parse({ q: 'TRM', deviceType: 'pda', categoryId: 'term_pda', departmentId: 'DEP-ABCDEF', status: 'in_use', page: '2', pageSize: '10' }),
    ).toMatchObject({ q: 'TRM', deviceType: 'pda', status: 'in_use', page: 2, pageSize: 10 });
    expect(terminalsListPageQuerySchema.safeParse({ status: 'lost' }).success).toBe(false);
    expect(terminalsListPageQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(terminalDeviceIdParamSchema.safeParse({ id: 'TRM-ABCDEF123456' }).success).toBe(true);
    expect(terminalDeviceIdParamSchema.safeParse({ id: 'EQ-ABCDEF123456' }).success).toBe(false);
  });

  it('SSR 设备表单：空串默认、expectedVersion 可空、MAC 转大写/主机名转小写、未知字段拒绝', () => {
    const parsed = terminalDeviceFormSchema.parse({
      assetCode: 'TRM-PC-003',
      name: 'CT 工作站',
      categoryId: 'term_desktop',
      departmentId: '',
      supplierId: '',
      responsibleStaffId: '',
      intakeBatchId: '',
      purchaseAmount: '',
      purchasedAt: '',
      warrantyUntil: '',
      macAddress: 'aa:bb:cc:dd:ee:ff',
      hostname: 'WS-03',
      _idempotencyKey: 'ssr-1',
    });
    expect(parsed).toMatchObject({
      assetCode: 'TRM-PC-003',
      departmentId: '',
      purchaseAmount: '',
      status: 'in_stock',
      macAddress: 'AA:BB:CC:DD:EE:FF',
      hostname: 'ws-03',
      _idempotencyKey: 'ssr-1',
    });
    expect(parsed.expectedVersion).toBeUndefined();
    expect(terminalDeviceFormSchema.safeParse({ assetCode: 'TRM-PC-003', name: 'PC', categoryId: 'term_desktop', purchaseAmount: '1.234' }).success).toBe(false);
    expect(terminalDeviceFormSchema.safeParse({ assetCode: 'TRM-PC-003', name: 'PC', categoryId: 'term_desktop', foo: 1 }).success).toBe(false);
  });

  it('批次 / 变动单 / 盘点单契约：合法载荷、非法枚举、动作体与明细体', () => {
    const batch = createTerminalBatchBodySchema.parse({ batchNo: 'TEB-2027-001', intakeDate: '2027-01-01', supplierId: '', departmentId: null });
    expect(batch).toMatchObject({ batchNo: 'TEB-2027-001', intakeDate: '2027-01-01', supplierId: '', departmentId: null, remark: '' });
    expect(createTerminalBatchBodySchema.safeParse({ batchNo: 'TEB-2027-001', intakeDate: '2027/01/01' }).success).toBe(false);
    expect(terminalBatchActionBodySchema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1 });
    expect(terminalBatchActionBodySchema.safeParse({}).success).toBe(false);

    const change = createTerminalChangeBodySchema.parse({ deviceId: DEVICE_ROW.id, changeType: 'transfer', toDepartmentId: 'DEP-ABCDEF123456', reason: '科室调整' });
    expect(change).toMatchObject({ changeType: 'transfer', toDepartmentId: 'DEP-ABCDEF123456' });
    expect(createTerminalChangeBodySchema.safeParse({ deviceId: 'EQ-00000000000000000000', changeType: 'transfer', reason: 'x' }).success).toBe(false);
    expect(createTerminalChangeBodySchema.safeParse({ deviceId: DEVICE_ROW.id, changeType: 'lost', reason: 'x' }).success).toBe(false);
    expect(createTerminalChangeBodySchema.safeParse({ deviceId: DEVICE_ROW.id, changeType: 'transfer', reason: 'x', extra: 1 }).success).toBe(false);
    expect(terminalChangeDecideBodySchema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1, comment: '' });
    expect(terminalChangeActionFormSchema.safeParse({ expectedVersion: 1, comment: '同意', _idempotencyKey: 'k' }).success).toBe(true);

    const inv = createTerminalInventoryBodySchema.parse({ title: ' 2027Q1 盘点 ', departmentId: '' });
    expect(inv).toMatchObject({ title: '2027Q1 盘点', departmentId: '', remark: '' });
    expect(createTerminalInventoryBodySchema.safeParse({ title: '', departmentId: '' }).success).toBe(false);
    const item = updateTerminalInventoryItemBodySchema.parse({ result: 'matched' });
    expect(item).toEqual({ result: 'matched', actualLocation: '', remark: '' });
    expect(updateTerminalInventoryItemBodySchema.safeParse({ result: 'ok' }).success).toBe(false);
    expect(terminalInventoryFormSchema.parse({ title: '盘点', departmentId: '' })).toMatchObject({ title: '盘点', departmentId: '', remark: '' });
    expect(terminalInventoryItemFormSchema.parse({ result: 'missing', actualLocation: '仓库', remark: '' })).toMatchObject({ result: 'missing', actualLocation: '仓库' });
  });
});

describe('terminals view-model：时间/金额/文案/视图映射', () => {
  it('formatDateTime / formatDate 固定 Asia/Shanghai；formatMoney 两位小数 + ¥', () => {
    expect(formatDateTime(NOW)).toBe('2026-01-02 11:04');
    expect(formatDate(NOW)).toBe('2026-01-02');
    expect(formatDate(null)).toBe('');
    expect(formatDateTime('bad')).toBe('');
    expect(formatMoney('5200.5')).toBe('¥5200.50');
    expect(formatMoney(null)).toBe('');
    expect(formatMoney('abc')).toBe('abc');
  });

  it('枚举文案与未知值回退', () => {
    expect(statusLabel('in_stock')).toBe('在库');
    expect(statusLabel('x')).toBe('x');
    expect(deviceTypeLabel('pda')).toBe('PDA 终端');
    expect(deviceTypeLabel('x')).toBe('x');
    expect(historyActionLabel('change')).toBe('变更单执行');
    expect(historyActionLabel('x')).toBe('x');
    expect(batchStatusLabel('draft')).toBe('草稿');
    expect(changeTypeLabel('scrap')).toBe('报废');
    expect(changeStatusLabel('pending')).toBe('待审批');
    expect(inventoryStatusLabel('in_progress')).toBe('盘点中');
    expect(inventoryResultLabel('mismatch')).toBe('位置不符');
    expect(TERMINAL_STATUS_LABELS.retired).toBe('已报废');
    expect(TERMINAL_DEVICE_TYPE_LABELS.network).toBe('网络设备');
    expect(TERMINAL_CHANGE_TYPE_LABELS.dispose).toBe('处置');
    expect(TERMINALS_ERROR_CODES.LEDGER_INVALID_STATE).toBe('LEDGER_INVALID_STATE');
  });

  it('toTerminalView / toHistoryView：camelCase 输出、日期 YYYY-MM-DD、金额字符串保留', () => {
    const v = toTerminalView(DEVICE_ROW);
    expect(v).toMatchObject({
      id: DEVICE_ROW.id,
      assetCode: 'TRM-PC-001',
      categoryName: '台式电脑',
      departmentName: '影像科',
      supplierName: '某电脑公司',
      responsibleStaffName: '李四',
      deviceType: 'desktop',
      deviceTypeLabel: '台式电脑',
      hostname: 'ws-001',
      macAddress: '00:1A:2B:3C:4D:5E',
      status: 'in_use',
      statusLabel: '在用',
      purchaseAmount: '5200.00',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2028-06-01',
      intakeBatchId: 'TEB-ABCDEF12345678901234',
      intakeBatchNo: 'TEB-2025-001',
      version: 2,
      createdAt: '2026-01-02 11:04',
    });
    const empty = toTerminalView({ ...DEVICE_ROW, department_id: null, department_name: undefined, purchase_amount: null, purchased_at: null, warranty_until: null, intake_batch_id: null, intake_batch_no: undefined });
    expect(empty).toMatchObject({ departmentId: null, departmentName: null, purchaseAmount: null, purchasedAt: null, warrantyUntil: null, intakeBatchId: null, intakeBatchNo: null });

    expect(toHistoryView(HISTORY_ROW)).toEqual({
      id: 1,
      terminalDeviceId: DEVICE_ROW.id,
      deviceVersion: 1,
      action: 'create',
      actionLabel: '新增入库',
      fromStatus: null,
      fromStatusLabel: '',
      toStatus: 'in_stock',
      toStatusLabel: '在库',
      operatorId: 'USR-T-ENG',
      operatorName: 'it_engineer',
      comment: '入库',
      decidedAt: '2026-01-02 11:04',
    });
  });

  it('toBatchView / toChangeView / toInventoryView / toInventoryItemView：字段与文案', () => {
    expect(toBatchView(BATCH_ROW)).toMatchObject({ batchNo: 'TEB-2025-001', intakeDate: '2025-06-01', itemCount: 2, totalAmount: '10400.00', statusLabel: '草稿', createdByName: 'it_engineer' });
    expect(toChangeView(CHANGE_ROW)).toMatchObject({ changeTypeLabel: '科室调拨', fromDepartmentName: '影像科', toDepartmentName: '检验科', statusLabel: '待审批', decidedAt: null, version: 1 });
    expect(toInventoryView(INV_ROW)).toMatchObject({ title: '2027Q1 终端盘点', statusLabel: '盘点中', itemTotal: 3, itemChecked: 1, itemMatched: 1, completedAt: null });
    expect(toInventoryItemView(ITEM_ROW)).toMatchObject({ id: 10, inventoryId: INV_ROW.id, deviceTypeLabel: '台式电脑', result: 'matched', resultLabel: '账实相符', checkedByName: 'it_engineer' });
  });
});
