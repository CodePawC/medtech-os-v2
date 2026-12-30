/**
 * lifecycle 纯函数单元测试（二）：command-kit（ID/日期/错误映射）+ view-model（时间/金额/标签 tone/行→视图）。
 * 不访问 DB / 网络；常量/状态机/角色矩阵/zod 契约见 lifecycle.test.ts。
 */
import { describe, it, expect } from 'vitest';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  addMonths,
  badRequest,
  dateOnly,
  duplicateCode,
  invalidTransition,
  newId,
  recordNotFound,
  stockInsufficient,
  validationError,
  versionConflict,
  withPgErrors,
} from '../../server/modules/lifecycle/command-kit.js';
import {
  activeTone,
  fmtDate,
  fmtMoney,
  formatDateTime,
  frequencyTone,
  instrumentStatusTone,
  loanStatusTone,
  mandatoryStatusTone,
  movementTypeTone,
  recordStatusTone,
  scrapStatusTone,
  sparePartTone,
  toCalibrationView,
  toInstrumentView,
  toLoanEventView,
  toLoanView,
  toMaintenancePlanView,
  toMaintenanceRecordView,
  toMandatoryView,
  toMovementView,
  toScrapDisposalView,
  toScrapView,
  toSparePartView,
} from '../../server/modules/lifecycle/view-model.js';
import type * as repo from '../../server/modules/lifecycle/repository.js';
import type * as instRepo from '../../server/modules/lifecycle/repository-instruments.js';
import type * as ops from '../../server/modules/lifecycle/repository-ops.js';
import type * as parts from '../../server/modules/lifecycle/repository-parts.js';

const T0 = new Date('2026-03-01T00:00:00Z');
const T1 = new Date('2026-03-02T01:02:03Z');

describe('lifecycle command-kit：ID 生成、日期计算、错误映射', () => {
  it('newId：前缀 + 20 位小写十六进制；唯一', () => {
    const a = newId('MP-');
    expect(a).toMatch(/^MP-[a-f0-9]{20}$/);
    expect(a).toHaveLength(23);
    expect(newId('MR-')).toMatch(/^MR-[a-f0-9]{20}$/);
    expect(newId('MP-')).not.toBe(a);
    expect(new Set(Array.from({ length: 50 }, () => newId('SP-'))).size).toBe(50);
  });

  it('addMonths：自然月加减、月末收敛、跨年、闰年', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29'); // 闰年
    expect(addMonths('2026-01-31', 3)).toBe('2026-04-30');
    expect(addMonths('2026-03-31', 12)).toBe('2027-03-31');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
    expect(addMonths('2026-05-31', -3)).toBe('2026-02-28');
    expect(addMonths('2026-01-15', 0)).toBe('2026-01-15');
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
  });

  it('dateOnly：Date → 本地 YYYY-MM-DD；字符串截断；null/undefined → null', () => {
    expect(dateOnly(new Date(2026, 2, 5))).toBe('2026-03-05');
    expect(dateOnly(new Date(2026, 11, 31))).toBe('2026-12-31');
    expect(dateOnly('2026-03-05T00:00:00.000Z')).toBe('2026-03-05');
    expect(dateOnly(null)).toBeNull();
    expect(dateOnly(undefined)).toBeNull();
  });

  it('业务错误：状态码/错误码/details 与 errors.ts 一致', () => {
    const nf = recordNotFound();
    expect(nf).toMatchObject({ code: ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND, status: 404, message: '记录不存在' });
    expect(recordNotFound('维保计划不存在').message).toBe('维保计划不存在');

    expect(versionConflict(3)).toMatchObject({ code: ERROR_CODES.VERSION_CONFLICT, status: 409, details: { expectedVersion: 3 } });
    expect(invalidTransition('不允许')).toMatchObject({ code: ERROR_CODES.STATE_INVALID_TRANSITION, status: 422, message: '不允许' });
    expect(validationError('参数错误')).toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR, status: 422, details: undefined });
    expect(validationError('编码已存在', 'code')).toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR, status: 422, details: { field: 'code' } });
    expect(badRequest('请求无效')).toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR, status: 400 });
    expect(duplicateCode('SP-1')).toMatchObject({ code: ERROR_CODES.CONFLICT, status: 409, details: { field: 'code' } });
    expect(duplicateCode('SP-1').message).toContain('SP-1');

    const st = stockInsufficient(2, 5);
    expect(st).toMatchObject({ code: ERROR_CODES.LIFECYCLE_STOCK_INSUFFICIENT, status: 422, details: { available: 2, requested: 5 } });
    expect(st.message).toContain('2');
    expect(st.message).toContain('5');
  });

  it('withPgErrors：透传成功值；FK(23503)/CHECK(23514)/UNIQUE(23505) 映射为 422/409；其余原样抛出', async () => {
    await expect(withPgErrors(async () => 42)).resolves.toBe(42);

    const fk = (constraint: string) => Object.assign(new Error('fk'), { code: '23503', constraint });
    for (const [c, field] of [
      ['lifecycle_maintenance_plans_equipment_id_fkey', 'equipmentId'],
      ['lifecycle_maintenance_plans_supplier_id_fkey', 'supplierId'],
      ['lifecycle_measuring_instruments_department_id_fkey', 'departmentId'],
      ['lifecycle_maintenance_records_plan_id_fkey', 'planId'],
      ['lifecycle_calibration_records_instrument_id_fkey', 'instrumentId'],
      ['lifecycle_scrap_disposals_scrap_request_id_fkey', 'scrapRequestId'],
      ['lifecycle_loan_events_loan_id_fkey', 'loanId'],
      ['lifecycle_spare_part_movements_part_id_fkey', 'partId'],
    ] as const) {
      await expect(withPgErrors(async () => { throw fk(c); })).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_ERROR, status: 422, details: { field },
      });
    }
    await expect(withPgErrors(async () => { throw fk('lifecycle_maintenance_plans_created_by_fkey'); })).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_ERROR, status: 422,
    });
    await expect(withPgErrors(async () => { throw fk('other_table_some_fkey'); })).rejects.toMatchObject({
      message: '关联的基础数据不存在',
    });

    const chk = (constraint: string) => Object.assign(new Error('chk'), { code: '23514', constraint });
    await expect(withPgErrors(async () => { throw chk('lifecycle_loans_due_order_chk'); })).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_ERROR, status: 422, message: '日期先后顺序不合法',
    });
    await expect(withPgErrors(async () => { throw chk('lifecycle_measuring_instruments_code_format_chk'); })).rejects.toMatchObject({
      details: { field: 'code' },
    });
    await expect(withPgErrors(async () => { throw chk('lifecycle_scrap_requests_approval_id_format_chk'); })).rejects.toMatchObject({
      details: { field: 'approvalId' },
    });
    await expect(withPgErrors(async () => { throw chk('lifecycle_loans_status_chk'); })).rejects.toMatchObject({ message: '枚举值不合法' });
    await expect(withPgErrors(async () => { throw chk('something_else'); })).rejects.toMatchObject({ message: '数据不满足约束条件' });

    const uniq = (constraint: string) => Object.assign(new Error('uniq'), { code: '23505', constraint });
    await expect(withPgErrors(async () => { throw uniq('lifecycle_measuring_instruments_code_key'); })).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_ERROR, status: 422, details: { field: 'code' },
    });
    await expect(withPgErrors(async () => { throw uniq('any_key'); }, '备件编码「SP-1」已存在')).rejects.toMatchObject({
      code: ERROR_CODES.CONFLICT, status: 409, message: '备件编码「SP-1」已存在',
    });
    await expect(withPgErrors(async () => { throw uniq('unknown_key'); })).rejects.toMatchObject({
      code: ERROR_CODES.CONFLICT, status: 409, message: '数据已存在',
    });

    const other = Object.assign(new Error('boom'), { code: '57014' });
    await expect(withPgErrors(async () => { throw other; })).rejects.toBe(other);
    await expect(withPgErrors(async () => { throw new Error('plain'); })).rejects.toThrow('plain');
  });
});

describe('lifecycle view-model：时间/金额/日期格式化、标签 tone、行→视图', () => {
  it('formatDateTime：固定 Asia/Shanghai（+08:00）；空/非法 → 空串', () => {
    expect(formatDateTime('2026-03-01T00:00:00Z')).toBe('2026-03-01 08:00');
    expect(formatDateTime('2026-03-01T16:30:00Z')).toBe('2026-03-02 00:30');
    expect(formatDateTime(new Date('2026-12-31T23:59:00Z'))).toBe('2027-01-01 07:59');
    expect(formatDateTime(T1)).toBe('2026-03-02 09:02');
    expect(formatDateTime('')).toBe('');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
  });

  it('fmtDate：Date → 本地 YYYY-MM-DD；字符串截断；空 → null', () => {
    expect(fmtDate(new Date(2026, 2, 5))).toBe('2026-03-05');
    expect(fmtDate('2026-03-05')).toBe('2026-03-05');
    expect(fmtDate('2026-03-05T00:00:00.000Z')).toBe('2026-03-05');
    expect(fmtDate(null)).toBeNull();
    expect(fmtDate(undefined)).toBeNull();
  });

  it('fmtMoney：两位小数；空/非法 → 0.00', () => {
    expect(fmtMoney('12.5')).toBe('12.50');
    expect(fmtMoney(12.5)).toBe('12.50');
    expect(fmtMoney('0')).toBe('0.00');
    expect(fmtMoney(0)).toBe('0.00');
    expect(fmtMoney('123456.789')).toBe('123456.79');
    expect(fmtMoney('')).toBe('0.00');
    expect(fmtMoney(null)).toBe('0.00');
    expect(fmtMoney(undefined)).toBe('0.00');
    expect(fmtMoney('abc')).toBe('0.00');
  });

  it('tone 查表：状态/类型 → 语义 tone（模板只读 tone）', () => {
    expect(frequencyTone('monthly')).toBe('muted');
    expect(activeTone('active')).toBe('ok');
    expect(activeTone('inactive')).toBe('muted');
    expect(mandatoryStatusTone('certified')).toBe('ok');
    expect(mandatoryStatusTone('overdue')).toBe('danger');
    expect(mandatoryStatusTone('suspended')).toBe('muted');
    expect(mandatoryStatusTone('planned')).toBe('warn');
    expect(mandatoryStatusTone('other')).toBe('warn');
    expect(instrumentStatusTone('active')).toBe('ok');
    expect(instrumentStatusTone('retired')).toBe('muted');
    expect(scrapStatusTone('approved')).toBe('ok');
    expect(scrapStatusTone('rejected')).toBe('danger');
    expect(scrapStatusTone('disposed')).toBe('muted');
    expect(scrapStatusTone('pending')).toBe('warn');
    expect(scrapStatusTone('draft')).toBe('muted');
    expect(loanStatusTone('returned')).toBe('ok');
    expect(loanStatusTone('overdue')).toBe('danger');
    expect(loanStatusTone('cancelled')).toBe('muted');
    expect(loanStatusTone('pending')).toBe('warn');
    expect(loanStatusTone('approved')).toBe('warn');
    expect(loanStatusTone('loaned')).toBe('ok');
    expect(recordStatusTone('completed')).toBe('ok');
    expect(recordStatusTone('cancelled')).toBe('muted');
    expect(sparePartTone('active', true)).toBe('danger');
    expect(sparePartTone('active', false)).toBe('ok');
    expect(sparePartTone('inactive', false)).toBe('muted');
    expect(sparePartTone('inactive', true)).toBe('danger');
    expect(movementTypeTone('in')).toBe('ok');
    expect(movementTypeTone('out')).toBe('warn');
    expect(movementTypeTone('adjust')).toBe('muted');
  });

  it('toMaintenancePlanView / toMaintenanceRecordView：标签/日期/金额/逾期判定', () => {
    const planRow: repo.MaintenancePlanRow = {
      id: 'MP-1', name: '季度保养', equipment_id: 'EQ-1', equipment_name: 'DR', equipment_asset_code: 'A-1',
      supplier_id: null, supplier_name: null, frequency: 'quarterly', next_due_date: '2026-03-01',
      description: '', status: 'active', created_by: 'u1', version: 2, created_at: T0, updated_at: T1,
    };
    const p = toMaintenancePlanView(planRow, '2026-03-02');
    expect(p).toMatchObject({
      frequencyLabel: '每季度', nextDueDate: '2026-03-01', overdue: true, statusLabel: '启用',
      createdAt: '2026-03-01 08:00', updatedAt: '2026-03-02 09:02',
    });
    expect(toMaintenancePlanView(planRow, '2026-03-01').overdue).toBe(false); // 当日不算逾期
    expect(toMaintenancePlanView({ ...planRow, status: 'inactive' }, '2026-03-02').overdue).toBe(false);
    expect(toMaintenancePlanView({ ...planRow, next_due_date: null }, '2026-03-02').overdue).toBe(false);
    expect(toMaintenancePlanView({ ...planRow, supplier_id: 'S1', supplier_name: '某供应商' }, '2026-03-02').supplierName).toBe('某供应商');

    const recRow: repo.MaintenanceRecordRow = {
      id: 'MR-1', plan_id: 'MP-1', plan_name: '季度保养', equipment_id: 'EQ-1', equipment_name: 'DR', equipment_asset_code: 'A-1',
      maintenance_type: 'preventive', performed_on: '2026-02-15', performed_by_name: '王工', cost: '120.5', summary: '更换滤网',
      status: 'completed', created_by: 'u1', version: 1, created_at: T0, updated_at: T0,
    };
    expect(toMaintenanceRecordView(recRow)).toMatchObject({
      maintenanceTypeLabel: '预防性维护', performedOn: '2026-02-15', cost: '120.50', statusLabel: '已完成', planName: '季度保养',
    });
    expect(toMaintenanceRecordView({ ...recRow, status: 'cancelled' }).statusLabel).toBe('已作废');
    expect(toMaintenanceRecordView({ ...recRow, maintenance_type: 'corrective' }).maintenanceTypeLabel).toBe('故障维修');
  });

  it('toMandatoryView / toInstrumentView：到期逾期（certified/suspended 不算逾期）', () => {
    const mRow: repo.MandatoryRow = {
      id: 'SI-1', equipment_id: 'EQ-1', equipment_name: '灭菌器', equipment_asset_code: 'A-2', inspection_type: '压力容器',
      cycle_months: 12, last_inspected_on: '2025-03-01', next_due_on: '2026-03-01', certificate_no: 'C1', agency_name: '特检院',
      result: 'passed', status: 'planned', note: '', created_by: 'u1', version: 1, created_at: T0, updated_at: T0,
    };
    const m = toMandatoryView(mRow, '2026-03-02');
    expect(m).toMatchObject({ resultLabel: '合格', statusLabel: '计划中', overdue: true, nextDueOn: '2026-03-01', lastInspectedOn: '2025-03-01' });
    expect(toMandatoryView({ ...mRow, status: 'certified' }, '2026-03-02').overdue).toBe(false);
    expect(toMandatoryView({ ...mRow, status: 'suspended' }, '2026-03-02').overdue).toBe(false);
    expect(toMandatoryView({ ...mRow, status: 'overdue' }, '2026-03-02').overdue).toBe(true);
    expect(toMandatoryView({ ...mRow, next_due_on: null }, '2026-03-02').overdue).toBe(false);

    const iRow: instRepo.InstrumentRow = {
      id: 'MI-1', code: 'MI-001', name: '血压计', equipment_id: null, equipment_name: null, equipment_asset_code: null,
      department_id: null, department_name: null, model: 'HEM-100', range_text: '0-300', accuracy_class: '±3',
      calibration_cycle_months: 12, last_calibrated_on: '2025-03-01', next_due_on: '2026-03-01', status: 'active', note: '',
      created_by: 'u1', version: 1, created_at: T0, updated_at: T0,
    };
    expect(toInstrumentView(iRow, '2026-03-02')).toMatchObject({ statusLabel: '在用', overdue: true, nextDueOn: '2026-03-01', lastCalibratedOn: '2025-03-01' });
    expect(toInstrumentView({ ...iRow, status: 'retired' }, '2026-03-02').overdue).toBe(false);
    expect(toInstrumentView({ ...iRow, next_due_on: '2026-03-02' }, '2026-03-02').overdue).toBe(false);
  });

  it('toCalibrationView / toScrapView / toScrapDisposalView：金额两位小数、处置单嵌套', () => {
    const cRow: instRepo.CalibrationRow = {
      id: 'CR-1', instrument_id: 'MI-1', instrument_name: '血压计', calibrated_on: '2026-01-31', result: 'adjusted',
      certificate_no: 'CAL-1', agency_name: '计量院', cost: '88.5', calibrated_by: 'u1', calibrated_by_name: '李工', note: '',
      version: 1, created_at: T0, updated_at: T0,
    };
    expect(toCalibrationView(cRow)).toMatchObject({ calibratedOn: '2026-01-31', resultLabel: '调整后合格', cost: '88.50', calibratedByName: '李工' });

    const dRow: ops.DisposalRow = {
      id: 'SD-1', scrap_request_id: 'SR-1', disposed_on: '2026-03-10', disposal_method: 'sale', salvage_income: '500',
      handled_by: 'u1', handled_by_name: '王工', remark: '残值变卖', version: 1, created_at: T0, updated_at: T1,
    };
    expect(toScrapDisposalView(dRow)).toMatchObject({ disposedOn: '2026-03-10', disposalMethodLabel: '残值出售', salvageIncome: '500.00', handledByName: '王工' });

    const base: ops.ScrapRequestRow = {
      id: 'SR-1', equipment_id: 'EQ-1', equipment_name: 'CT', equipment_asset_code: 'A-3', approval_id: 'APR-1',
      reason: '老化', appraisal_note: '', salvage_value: '100', suggested_method: 'scrap', status: 'approved',
      decided_at: T1, decided_by: 'u2', decided_by_name: '管理员', decision_note: '同意', created_by: 'u1',
      version: 3, created_at: T0, updated_at: T1,
    };
    const noDisposal = toScrapView(base);
    expect(noDisposal).toMatchObject({ salvageValue: '100.00', suggestedMethodLabel: '报废拆解', statusLabel: '已批准', disposal: null, decidedAt: '2026-03-02 09:02' });
    expect(toScrapView({ ...base, decided_at: null, decided_by: null }).decidedAt).toBeNull();

    const withDisposal = toScrapView({
      ...base, status: 'disposed', disposal_id: 'SD-1', disposed_on: '2026-03-10', disposal_method: 'sale', salvage_income: '500.00',
      handled_by: 'u1', handled_by_name: '王工', disposal_remark: '残值变卖', disposal_version: 1, disposal_created_at: T0, disposal_updated_at: T1,
    });
    expect(withDisposal.statusLabel).toBe('已处置');
    expect(withDisposal.disposal).toMatchObject({ id: 'SD-1', scrapRequestId: 'SR-1', disposalMethodLabel: '残值出售', salvageIncome: '500.00', handledByName: '王工', version: 1 });
    // 处置方法字段为空时回落 scrap 标签
    const fallback = toScrapView({ ...base, disposal_id: 'SD-2', disposed_on: '2026-03-10', disposal_method: null, salvage_income: null, handled_by: null, disposal_created_at: T0 });
    expect(fallback.disposal).toMatchObject({ disposalMethod: 'scrap', disposalMethodLabel: '报废拆解', salvageIncome: '0.00', handledBy: '' });
  });

  it('toLoanView / toLoanEventView：逾期判定、状态/动作标签、操作者', () => {
    const lRow: ops.LoanRow = {
      id: 'LN-1', equipment_id: 'EQ-1', equipment_name: '监护仪', equipment_asset_code: 'A-4',
      from_department_id: 'D1', from_department_name: '急诊科', to_department_id: 'D2', to_department_name: 'ICU',
      borrower_name: '张三', borrower_phone: '13800000000', reason: '应急', loaned_on: '2026-03-01', due_on: '2026-03-10',
      returned_on: null, status: 'loaned', approval_id: null, extension_count: 0, created_by: 'u1', version: 3,
      created_at: T0, updated_at: T1,
    };
    expect(toLoanView(lRow, '2026-03-05')).toMatchObject({ statusLabel: '借用中', overdue: false, loanedOn: '2026-03-01', dueOn: '2026-03-10', returnedOn: null });
    expect(toLoanView(lRow, '2026-03-11').overdue).toBe(true);
    expect(toLoanView({ ...lRow, status: 'approved' }, '2026-03-11').overdue).toBe(true);
    expect(toLoanView({ ...lRow, status: 'approved' }, '2026-03-10').overdue).toBe(false);
    expect(toLoanView({ ...lRow, status: 'overdue' }, '2026-03-01').overdue).toBe(true);
    expect(toLoanView({ ...lRow, status: 'returned', returned_on: '2026-03-08' }, '2026-03-11').overdue).toBe(false);
    expect(toLoanView({ ...lRow, status: 'cancelled' }, '2026-03-11').overdue).toBe(false);
    expect(toLoanView({ ...lRow, status: 'pending' }, '2026-03-11').overdue).toBe(false);
    expect(toLoanView({ ...lRow, status: 'returned', returned_on: '2026-03-08' }, '2026-03-11').returnedOn).toBe('2026-03-08');

    const eRow: ops.LoanEventRow = {
      id: '12', loan_id: 'LN-1', loan_version: 2, action: 'approve', from_status: 'pending', to_status: 'approved',
      operator_id: 'u1', operator_name: '管理员', comment: '', decided_at: T1, created_at: T1,
    };
    expect(toLoanEventView(eRow)).toEqual({
      id: '12', loanId: 'LN-1', loanVersion: 2, action: 'approve', actionLabel: '批准借用',
      fromStatus: 'pending', fromStatusLabel: '待审批', toStatus: 'approved', toStatusLabel: '已批准',
      operatorId: 'u1', operatorName: '管理员', comment: '', decidedAt: '2026-03-02 09:02',
    });
    expect(toLoanEventView({ ...eRow, action: 'create', from_status: null, to_status: 'pending' })).toMatchObject({ actionLabel: '创建借用单', fromStatusLabel: '—', toStatusLabel: '待审批' });
    expect(toLoanEventView({ ...eRow, action: 'extend', from_status: 'loaned', to_status: 'overdue' })).toMatchObject({ actionLabel: '借用延期', fromStatusLabel: '借用中', toStatusLabel: '已逾期' });
  });

  it('toSparePartView / toMovementView：低库存判定、库存版本、数字串 ID', () => {
    const pRow: parts.SparePartRow = {
      id: 'SP-1', code: 'SP-001', name: '球管', specification: 'DURA', unit: '个', category: '影像', safety_stock: 2,
      unit_price: '48000', status: 'active', note: '', created_by: 'u1', version: 1, created_at: T0, updated_at: T1,
      quantity: 2, location: 'A-01', stock_version: 4,
    };
    expect(toSparePartView(pRow)).toMatchObject({
      quantity: 2, safetyStock: 2, lowStock: true, stockVersion: 4, unitPrice: '48000.00', statusLabel: '启用', location: 'A-01',
    });
    expect(toSparePartView({ ...pRow, quantity: 3 }).lowStock).toBe(false);
    // 无库存行（LEFT JOIN 缺省）时 quantity=0、stockVersion 缺省 1
    const noStock = toSparePartView({ ...pRow, quantity: undefined, location: undefined, stock_version: undefined });
    expect(noStock).toMatchObject({ quantity: 0, location: '', stockVersion: 1, lowStock: true });
    expect(toSparePartView({ ...pRow, safety_stock: 0, quantity: 0 }).lowStock).toBe(true);
    expect(toSparePartView({ ...pRow, status: 'inactive' }).statusLabel).toBe('停用');

    const mRow: parts.MovementRow = {
      id: '7', part_id: 'SP-1', part_name: '球管', movement_type: 'out', quantity: 2, stock_before: 5, stock_after: 3,
      ref_type: 'workorder', ref_id: 'WO-1', remark: '领用', operator_id: 'u1', operator_name: '工程师', created_at: T1, updated_at: T1,
    };
    expect(toMovementView(mRow)).toEqual({
      id: '7', partId: 'SP-1', partName: '球管', movementType: 'out', movementTypeLabel: '出库', quantity: 2,
      stockBefore: 5, stockAfter: 3, refType: 'workorder', refId: 'WO-1', remark: '领用',
      operatorId: 'u1', operatorName: '工程师', createdAt: '2026-03-02 09:02',
    });
    expect(toMovementView({ ...mRow, movement_type: 'adjust', part_name: undefined })).toMatchObject({ movementTypeLabel: '盘点调整', partName: '' });
  });
});
