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
  terminalIntakeBatchBodySchema,
  terminalIntakeRowSchema,
  terminalBatchIntakeFormSchema,
  parseIntakeRows,
  validateIntakeRows,
  TERMINAL_INTAKE_TEXT_COLUMNS,
  TERMINAL_INTAKE_DEVICE_TYPE_MAP,
  TERMINAL_INTAKE_MAX_ROWS,
  normalizeIntakeDeviceType,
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

  it('批量入库行契约：默认值、未知字段拒绝、保修日期顺序、行数上限与幂等键', () => {
    const row = terminalIntakeRowSchema.parse({ assetCode: 'TRM-B-001', name: ' 批量终端 ', categoryId: 'term_desktop' });
    expect(row).toMatchObject({ assetCode: 'TRM-B-001', name: '批量终端', deviceType: 'other', status: 'in_stock', hostname: '', ipAddress: '', macAddress: '', remark: '' });
    expect(terminalIntakeRowSchema.safeParse({ assetCode: 'TRM-B-001', name: 'PC', categoryId: 'term_desktop', extra: 1 }).success).toBe(false);
    expect(terminalIntakeRowSchema.safeParse({ assetCode: 'TRM-B-001', name: 'PC', categoryId: 'term_desktop', ipAddress: '999.1.1.1' }).success).toBe(false);
    expect(terminalIntakeRowSchema.safeParse({ assetCode: 'TRM-B-001', name: 'PC', categoryId: 'term_desktop', macAddress: '00-1A-2B-3C-4D-5E' }).success).toBe(false);
    expect(terminalIntakeRowSchema.safeParse({ assetCode: 'TRM-B-001', name: 'PC', categoryId: 'term_desktop', deviceType: 'server' }).success).toBe(false);
    const order = terminalIntakeRowSchema.safeParse({ assetCode: 'TRM-B-001', name: 'PC', categoryId: 'term_desktop', purchasedAt: '2025-06-01', warrantyUntil: '2025-05-01' });
    expect(order.success).toBe(false);
    if (!order.success) expect(order.error.issues[0]).toMatchObject({ path: ['warrantyUntil'], message: '保修截止日期不能早于采购日期' });
    const ok = terminalIntakeBatchBodySchema.parse({ rows: [{ assetCode: 'TRM-B-002', name: 'PC', categoryId: 'term_desktop' }], expectedVersion: 1, _idempotencyKey: 'k-intake' });
    expect(ok.rows).toHaveLength(1);
    expect(ok.rows[0]).toMatchObject({ deviceType: 'other', status: 'in_stock', hostname: '', macAddress: '' });
    expect(terminalIntakeBatchBodySchema.safeParse({ rows: [], expectedVersion: 1 }).success).toBe(false);
    expect(terminalIntakeBatchBodySchema.safeParse({ rows: [{ assetCode: 'TRM-B-002', name: 'PC', categoryId: 'term_desktop' }] }).success).toBe(false);
    expect(terminalIntakeBatchBodySchema.safeParse({ rows: Array.from({ length: 201 }, () => ({ assetCode: 'TRM-B-002', name: 'PC', categoryId: 'term_desktop' })), expectedVersion: 1 }).success).toBe(false);
    expect(terminalBatchIntakeFormSchema.parse({ rowsText: '', expectedVersion: 1 })).toEqual({ rowsText: '', expectedVersion: 1 });
    expect(terminalBatchIntakeFormSchema.safeParse({ rowsText: 'x', expectedVersion: 0 }).success).toBe(false);
    expect(TERMINAL_INTAKE_TEXT_COLUMNS).toHaveLength(17);
    expect(TERMINAL_INTAKE_MAX_ROWS).toBe(200);
  });

  it('设备类型归一：空串→other；英文枚举大小写不敏感；中文标签映射；非法返回 null', () => {
    expect(normalizeIntakeDeviceType('')).toBe('other');
    expect(normalizeIntakeDeviceType('Desktop')).toBe('desktop');
    expect(normalizeIntakeDeviceType('PDA')).toBe('pda');
    expect(normalizeIntakeDeviceType('台式机')).toBe('desktop');
    expect(normalizeIntakeDeviceType('笔记本')).toBe('laptop');
    expect(normalizeIntakeDeviceType('打印机')).toBe('printer');
    expect(normalizeIntakeDeviceType('网络设备')).toBe('network');
    expect(normalizeIntakeDeviceType('其他')).toBe('other');
    expect(normalizeIntakeDeviceType('服务器')).toBeNull();
    expect(TERMINAL_INTAKE_DEVICE_TYPE_MAP['台式机']).toBe('desktop');
  });

  it('parseIntakeRows：中英文逗号、空行忽略、中文设备类型映射、行号错误、空文本与列数上限', () => {
    const ok = parseIntakeRows(
      '\nTRM-001, 工作站 A, term_desktop, 台式机, WS-01, 192.168.1.10, 00:1a:2b:3c:4d:5e, Windows 11, i7/16G, OptiPlex, SN-1, Dell, 5200.00, 2025-06-01, 2028-06-01, 影像科 1 室, 首次入库\nTRM-002，笔记本 B，term_laptop，笔记本，,,,,,,,,,,,,\n',
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.rows).toHaveLength(2);
      expect(ok.rows[0]).toMatchObject({ assetCode: 'TRM-001', name: '工作站 A', categoryId: 'term_desktop', deviceType: 'desktop', hostname: 'ws-01', macAddress: '00:1A:2B:3C:4D:5E', purchaseAmount: '5200.00', location: '影像科 1 室' });
      expect(ok.rows[1]).toMatchObject({ assetCode: 'TRM-002', name: '笔记本 B', categoryId: 'term_laptop', deviceType: 'laptop', status: 'in_stock', ipAddress: '', remark: '' });
    }
    const empty = parseIntakeRows('  \n \n');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errors[0]).toMatchObject({ line: 0, field: 'rows' });
    const bad = parseIntakeRows('TRM-003, PC, term_desktop, 服务器\nTRM-004, PC, term_desktop, 台式机, WS, 999.1.1.1\nTRM-005, PC, term_desktop, 服务器');
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.map((e) => e.line)).toEqual([1, 2, 3]);
      expect(bad.errors[0]).toMatchObject({ field: 'deviceType' });
      expect(bad.errors[1]).toMatchObject({ line: 2, field: 'ipAddress' });
      expect(bad.errors[1]!.message).toContain('IP 地址每段需在 0–255');
      expect(bad.errors[2]).toMatchObject({ line: 3, field: 'deviceType' });
    }
    const order = parseIntakeRows('TRM-006, PC, term_desktop, , , , , , , , , , , 2025-06-01, 2025-05-01');
    expect(order.ok).toBe(false);
    if (!order.ok) expect(order.errors[0]).toMatchObject({ line: 1, field: 'warrantyUntil', message: '保修截止日期不能早于采购日期' });
    const tooMany = parseIntakeRows('TRM-007, PC, term_desktop, , , , , , , , , , , , , , , extra');
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.errors[0]).toMatchObject({ line: 1, field: 'line' });
    const many = parseIntakeRows(Array.from({ length: 201 }, (_, i) => `TRM-M-${i}, PC, term_desktop`).join('\n'));
    expect(many.ok).toBe(false);
    if (!many.ok) expect(many.errors[0]).toMatchObject({ line: 201, field: 'rows' });
  });

  it('validateIntakeRows：逐行校验返回 {line, field, message}；合法返回空数组', () => {
    expect(validateIntakeRows([{ assetCode: 'TRM-V-1', name: 'PC', categoryId: 'term_desktop' }])).toEqual([]);
    const errs = validateIntakeRows([
      { assetCode: 'x', name: 'PC', categoryId: 'term_desktop' },
      { assetCode: 'TRM-V-2', name: 'PC', categoryId: 'term_desktop', purchasedAt: '2025-06-01', warrantyUntil: '2025-01-01' },
    ]);
    expect(errs).toHaveLength(2);
    expect(errs[0]).toMatchObject({ line: 1, field: 'assetCode' });
    expect(errs[1]).toMatchObject({ line: 2, field: 'warrantyUntil', message: '保修截止日期不能早于采购日期' });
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
