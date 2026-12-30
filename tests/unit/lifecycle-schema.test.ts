/**
 * lifecycle 纯函数单元测试（二）：zod 契约（API 查询/参数/请求体 + SSR 表单 schema）与 dropEmptyStrings。
 * 不访问 DB / 网络；常量/状态机/角色矩阵见 lifecycle.test.ts，视图/日期/错误工具见 lifecycle-kit.test.ts。
 */
import { describe, it, expect } from 'vitest';
import {
  actionBodySchema,
  activeStatusBodySchema,
  createCalibrationBodySchema,
  createInstrumentBodySchema,
  createLoanBodySchema,
  createMaintenanceRecordBodySchema,
  createMandatoryBodySchema,
  createMovementBodySchema,
  createScrapBodySchema,
  createSparePartBodySchema,
  instrumentStatusBodySchema,
  listInstrumentsQuerySchema,
  listLoansQuerySchema,
  listMaintenancePlansQuerySchema,
  listMandatoryQuerySchema,
  listMovementsQuerySchema,
  listScrapQuerySchema,
  listSparePartsQuerySchema,
  loanCancelBodySchema,
  loanExtendBodySchema,
  loanLoanBodySchema,
  loanReturnBodySchema,
  maintenancePlanBodySchema,
  mandatoryRecordBodySchema,
  scrapDecisionBodySchema,
  scrapDisposeBodySchema,
  scrapSubmitBodySchema,
  updateInstrumentBodySchema,
  updateMaintenancePlanBodySchema,
  updateMandatoryBodySchema,
  updateScrapBodySchema,
  updateSparePartBodySchema,
} from '../../server/modules/lifecycle/schema-api.js';
import {
  crIdSchema,
  lnIdSchema,
  miIdSchema,
  moneySchema,
  mpIdSchema,
  mrIdSchema,
  sdIdSchema,
  siIdSchema,
  spIdSchema,
  srIdSchema,
  dateSchema,
} from '../../server/modules/lifecycle/schema-base.js';
import {
  maintenanceListPageQuerySchema,
  maintenancePlanFormSchema,
  maintenanceRecordFormSchema,
  mandatoryFormSchema,
  instrumentFormSchema,
  scrapFormSchema,
  loanFormSchema,
  sparePartFormSchema,
  movementFormSchema,
  scrapDecisionFormSchema,
  scrapSubmitFormSchema,
  scrapDisposeFormSchema,
  dropEmptyStrings,
} from '../../server/modules/lifecycle/schema-ssr.js';

describe('lifecycle schema：API 查询/参数/请求体（.strict() 拒绝未知字段）', () => {
  it('ID 正则：各前缀 + 6–64 位后缀；非法/过短/错误前缀拒绝', () => {
    const pairs = [
      [mpIdSchema, 'MP-ABCDEF123456', 'MR-ABCDEF123456'],
      [mrIdSchema, 'MR-ABCDEF123456', 'MP-ABCDEF123456'],
      [siIdSchema, 'SI-ABCDEF123456', 'MI-ABCDEF123456'],
      [miIdSchema, 'MI-ABCDEF123456', 'SI-ABCDEF123456'],
      [crIdSchema, 'CR-ABCDEF123456', 'SD-ABCDEF123456'],
      [srIdSchema, 'SR-ABCDEF123456', 'SD-ABCDEF123456'],
      [sdIdSchema, 'SD-ABCDEF123456', 'SR-ABCDEF123456'],
      [lnIdSchema, 'LN-ABCDEF123456', 'SP-ABCDEF123456'],
      [spIdSchema, 'SP-ABCDEF123456', 'LN-ABCDEF123456'],
    ] as const;
    for (const [schema, ok, bad] of pairs) {
      expect(schema.safeParse(ok).success).toBe(true);
      expect(schema.safeParse(bad).success).toBe(false);
      expect(schema.safeParse('XX-123').success).toBe(false);
    }
    expect(mpIdSchema.safeParse('MP-abc').success).toBe(false); // 少于 6 位
    expect(mpIdSchema.safeParse('MP-ABCDEF123456!').success).toBe(false);
  });

  it('日期/金额：YYYY-MM-DD 合法日期；金额非负最多两位小数，数字转两位字符串', () => {
    expect(dateSchema.parse('2026-02-28')).toBe('2026-02-28');
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(dateSchema.safeParse('2026/02/28').success).toBe(false);
    expect(moneySchema.parse('0')).toBe('0');
    expect(moneySchema.parse('12.5')).toBe('12.5');
    expect(moneySchema.parse(12.5)).toBe('12.50');
    expect(moneySchema.parse(0)).toBe('0.00');
    expect(moneySchema.safeParse('-1').success).toBe(false);
    expect(moneySchema.safeParse('1.234').success).toBe(false);
    expect(moneySchema.safeParse('abc').success).toBe(false);
    expect(moneySchema.safeParse('1234567890123').success).toBe(false);
  });

  it('列表查询 schema：默认分页 1/20；枚举筛选；未知字段拒绝', () => {
    expect(listMaintenancePlansQuerySchema.parse({})).toMatchObject({ page: 1, pageSize: 20 });
    expect(listMaintenancePlansQuerySchema.parse({ status: 'active', frequency: 'monthly', page: '2', pageSize: '50', q: ' DR ' })).toMatchObject({ status: 'active', frequency: 'monthly', page: 2, pageSize: 50, q: 'DR' });
    expect(listMaintenancePlansQuerySchema.safeParse({ status: 'bogus' }).success).toBe(false);
    expect(listMaintenancePlansQuerySchema.safeParse({ extra: 'x' }).success).toBe(false);
    expect(listMaintenancePlansQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(listMandatoryQuerySchema.safeParse({ status: 'certified' }).success).toBe(true);
    expect(listInstrumentsQuerySchema.safeParse({ status: 'retired' }).success).toBe(true);
    expect(listScrapQuerySchema.safeParse({ status: 'disposed' }).success).toBe(true);
    expect(listLoansQuerySchema.safeParse({ status: 'overdue' }).success).toBe(true);
    expect(listSparePartsQuerySchema.safeParse({ lowStock: 'true', status: 'active' }).success).toBe(true);
    expect(listSparePartsQuerySchema.safeParse({ lowStock: '1' }).success).toBe(false);
    expect(listMovementsQuerySchema.parse({})).toMatchObject({ page: 1, pageSize: 20 });
    expect(listMovementsQuerySchema.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('维保计划/记录/动作 body：默认值、严格模式、expectedVersion 必填', () => {
    const plan = maintenancePlanBodySchema.parse({ name: ' 月度维保 ', equipmentId: 'EQ-1' });
    expect(plan).toMatchObject({ name: '月度维保', equipmentId: 'EQ-1', frequency: 'quarterly', description: '' });
    expect(plan.supplierId).toBeUndefined();
    expect(maintenancePlanBodySchema.safeParse({ name: 'x', equipmentId: 'EQ-1', frequency: 'weekly' }).success).toBe(false);
    expect(maintenancePlanBodySchema.safeParse({ name: 'x', equipmentId: 'EQ-1', extra: 1 }).success).toBe(false);
    const upd = updateMaintenancePlanBodySchema.parse({ name: 'x', equipmentId: 'EQ-1', expectedVersion: 3 });
    expect(upd.expectedVersion).toBe(3);
    expect(updateMaintenancePlanBodySchema.safeParse({ name: 'x', equipmentId: 'EQ-1' }).success).toBe(false);

    const rec = createMaintenanceRecordBodySchema.parse({ equipmentId: 'EQ-1', performedOn: '2026-03-01', cost: 100 });
    expect(rec).toMatchObject({ maintenanceType: 'preventive', cost: '100.00', performedByName: '', summary: '' });
    expect(createMaintenanceRecordBodySchema.safeParse({ equipmentId: 'EQ-1', performedOn: '2026-03-01', planId: 'XX-1' }).success).toBe(false);
    expect(createMaintenanceRecordBodySchema.parse({ equipmentId: 'EQ-1', performedOn: '2026-03-01', planId: 'MP-ABCDEF123456' }).planId).toBe('MP-ABCDEF123456');
    expect(actionBodySchema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1, note: '' });
    expect(actionBodySchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(activeStatusBodySchema.parse({ expectedVersion: '2', status: 'inactive' })).toEqual({ expectedVersion: 2, status: 'inactive' });
    expect(activeStatusBodySchema.safeParse({ expectedVersion: 1, status: 'retired' }).success).toBe(false);
  });

  it('强检/计量 body：周期 1..120、日期先后 refine、结论枚举、状态动作', () => {
    const m = createMandatoryBodySchema.parse({ equipmentId: 'EQ-1', inspectionType: '压力容器定期检验' });
    expect(m).toMatchObject({ cycleMonths: 12, status: 'planned', result: 'pending', certificateNo: '', agencyName: '', note: '' });
    expect(createMandatoryBodySchema.safeParse({ equipmentId: 'EQ-1', inspectionType: 'x', lastInspectedOn: '2026-06-01', nextDueOn: '2026-05-01' }).success).toBe(false);
    expect(createMandatoryBodySchema.safeParse({ equipmentId: 'EQ-1', inspectionType: 'x', cycleMonths: 121 }).success).toBe(false);
    expect(updateMandatoryBodySchema.safeParse({ equipmentId: 'EQ-1', inspectionType: 'x', status: 'planned', expectedVersion: 1 }).success).toBe(true);
    expect(mandatoryRecordBodySchema.parse({ expectedVersion: 1, inspectedOn: '2026-03-01', result: 'passed' })).toMatchObject({ result: 'passed', certificateNo: '', agencyName: '' });
    expect(mandatoryRecordBodySchema.safeParse({ expectedVersion: 1, inspectedOn: '2026-03-01', result: 'pending' }).success).toBe(false);

    const inst = createInstrumentBodySchema.parse({ code: 'MI-001', name: '电子血压计' });
    expect(inst).toMatchObject({ code: 'MI-001', calibrationCycleMonths: 12, status: 'active' });
    expect(createInstrumentBodySchema.safeParse({ code: 'x', name: 'n' }).success).toBe(false);
    expect(createInstrumentBodySchema.safeParse({ code: 'C001', name: 'n', lastCalibratedOn: '2026-06-01', nextDueOn: '2026-05-01' }).success).toBe(false);
    expect(updateInstrumentBodySchema.safeParse({ code: 'C001', name: 'n', status: 'active', expectedVersion: 1 }).success).toBe(true);
    expect(instrumentStatusBodySchema.parse({ expectedVersion: 1, status: 'retired' })).toEqual({ expectedVersion: 1, status: 'retired' });
    expect(createCalibrationBodySchema.parse({ calibratedOn: '2026-03-01' })).toMatchObject({ result: 'passed', cost: '0' });
    expect(createCalibrationBodySchema.safeParse({ calibratedOn: '2026-03-01', result: 'adjusted' }).success).toBe(true);
    expect(createCalibrationBodySchema.safeParse({ calibratedOn: '2026-03-01', result: 'bogus' }).success).toBe(false);
  });

  it('报废/调配/备件 body：状态动作、到期日 refine、库存/流水校验', () => {
    const s = createScrapBodySchema.parse({ equipmentId: 'EQ-1', reason: '球管老化' });
    expect(s).toMatchObject({ salvageValue: '0', suggestedMethod: 'scrap', appraisalNote: '' });
    expect(createScrapBodySchema.safeParse({ equipmentId: 'EQ-1', reason: 'x', approvalId: 'BAD-1' }).success).toBe(false);
    expect(createScrapBodySchema.parse({ equipmentId: 'EQ-1', reason: 'x', approvalId: 'APR-ABCDEF123456' }).approvalId).toBe('APR-ABCDEF123456');
    expect(updateScrapBodySchema.safeParse({ equipmentId: 'EQ-1', reason: 'x', expectedVersion: 1 }).success).toBe(true);
    expect(scrapSubmitBodySchema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1 });
    expect(scrapDecisionBodySchema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1, note: '' });
    expect(scrapDisposeBodySchema.parse({ expectedVersion: 1, disposedOn: '2026-03-01' })).toMatchObject({ disposalMethod: 'scrap', salvageIncome: '0', handledByName: '', remark: '' });

    const l = createLoanBodySchema.parse({ equipmentId: 'EQ-1', borrowerName: '张三', reason: '应急', dueOn: '2026-04-01' });
    expect(l).toMatchObject({ borrowerPhone: '', borrowerName: '张三', dueOn: '2026-04-01' });
    expect(createLoanBodySchema.safeParse({ equipmentId: 'EQ-1', borrowerName: '张三', reason: 'x', loanedOn: '2026-04-02', dueOn: '2026-04-01' }).success).toBe(false);
    expect(loanLoanBodySchema.safeParse({ expectedVersion: 1, loanedOn: '2026-04-01' }).success).toBe(true);
    expect(loanReturnBodySchema.safeParse({ expectedVersion: 1, returnedOn: '2026-04-02' }).success).toBe(true);
    expect(loanExtendBodySchema.parse({ expectedVersion: 1, dueOn: '2026-05-01' })).toEqual({ expectedVersion: 1, dueOn: '2026-05-01', note: '' });
    expect(loanCancelBodySchema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1, note: '' });

    const p = createSparePartBodySchema.parse({ code: 'SP-001', name: '球管', unitPrice: 10 });
    expect(p).toMatchObject({ code: 'SP-001', unit: '件', category: '通用', safetyStock: 0, unitPrice: '10.00', status: 'active', specification: '', location: '', note: '' });
    expect(createSparePartBodySchema.safeParse({ code: 'x', name: 'n' }).success).toBe(false);
    expect(updateSparePartBodySchema.safeParse({ code: 'SP-001', name: 'n', status: 'active', expectedVersion: 1 }).success).toBe(true);
    const mv = createMovementBodySchema.parse({ expectedVersion: 1, movementType: 'in', quantity: 5 });
    expect(mv).toMatchObject({ movementType: 'in', quantity: 5, refType: '', refId: '', remark: '' });
    expect(createMovementBodySchema.safeParse({ expectedVersion: 1, movementType: 'in', quantity: 0 }).success).toBe(false);
    expect(createMovementBodySchema.safeParse({ expectedVersion: 1, movementType: 'out', quantity: 1.5 }).success).toBe(false);
    expect(createMovementBodySchema.safeParse({ expectedVersion: 1, movementType: 'adjust', quantity: 999999 }).success).toBe(true);
  });
});

describe('lifecycle schema-ssr：dropEmptyStrings 预处理、表单默认值、expectedVersion 可选', () => {
  it('dropEmptyStrings：丢弃空串；列表页查询默认分页；枚举校验', () => {
    expect(dropEmptyStrings({ a: '', b: 'x', c: 1, d: null })).toEqual({ b: 'x', c: 1, d: null });
    expect(dropEmptyStrings(null)).toBeNull();
    expect(dropEmptyStrings([''])).toEqual(['']);
    expect(maintenanceListPageQuerySchema.parse({ q: '', status: '', frequency: '', page: '', pageSize: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(maintenanceListPageQuerySchema.parse({ status: 'active', frequency: 'annual', q: 'DR', page: '2' })).toMatchObject({ status: 'active', frequency: 'annual', q: 'DR', page: 2 });
    expect(maintenanceListPageQuerySchema.safeParse({ status: 'bogus' }).success).toBe(false);
    expect(maintenanceListPageQuerySchema.safeParse({ extra: 'x' }).success).toBe(false);
    expect(sparePartFormSchema.parse({ code: 'SP-001', name: '球管', unitPrice: '', safetyStock: '' })).toMatchObject({ unitPrice: '0', safetyStock: 0 });
  });

  it('表单 schema：创建 expectedVersion 可选、编辑带 expectedVersion；未知字段拒绝', () => {
    const p = maintenancePlanFormSchema.parse({ name: '计划', equipmentId: 'EQ-1', supplierId: '', frequency: 'monthly', nextDueDate: '', description: '', _idempotencyKey: 'k' });
    expect(p).toMatchObject({ name: '计划', equipmentId: 'EQ-1', frequency: 'monthly', description: '', _idempotencyKey: 'k' });
    expect(p.supplierId).toBeUndefined();
    expect(p.expectedVersion).toBeUndefined();
    expect(maintenancePlanFormSchema.parse({ name: '计划', equipmentId: 'EQ-1', expectedVersion: '4' }).expectedVersion).toBe(4);
    expect(maintenancePlanFormSchema.safeParse({ name: '', equipmentId: 'EQ-1' }).success).toBe(false);
    expect(maintenancePlanFormSchema.safeParse({ name: 'x', equipmentId: 'EQ-1', extra: 1 }).success).toBe(false);

    const r = maintenanceRecordFormSchema.parse({ planId: '', equipmentId: 'EQ-1', performedOn: '2026-03-01', cost: '' });
    expect(r).toMatchObject({ equipmentId: 'EQ-1', maintenanceType: 'preventive', cost: '0' });
    expect(r.planId).toBeUndefined();
    expect(maintenanceRecordFormSchema.safeParse({ equipmentId: 'EQ-1', performedOn: '2026-03-01', extra: 1 }).success).toBe(false);

    expect(mandatoryFormSchema.parse({ equipmentId: 'EQ-1', inspectionType: '检定', cycleMonths: '6', lastInspectedOn: '' })).toMatchObject({ cycleMonths: 6, inspectionType: '检定' });
    expect(mandatoryFormSchema.safeParse({ equipmentId: 'EQ-1', inspectionType: '' }).success).toBe(false);
    expect(instrumentFormSchema.parse({ code: 'MI-001', name: '器具', equipmentId: '', departmentId: '' })).toMatchObject({ code: 'MI-001', calibrationCycleMonths: 12 });
    expect(instrumentFormSchema.safeParse({ code: 'x', name: 'n' }).success).toBe(false);
    expect(scrapFormSchema.parse({ equipmentId: 'EQ-1', reason: '老化', approvalId: '', salvageValue: '' })).toMatchObject({ suggestedMethod: 'scrap', salvageValue: '0' });
    expect(scrapFormSchema.safeParse({ equipmentId: 'EQ-1', reason: '' }).success).toBe(false);
    expect(scrapSubmitFormSchema.parse({ expectedVersion: '1', approvalId: '' })).toMatchObject({ expectedVersion: 1 });
    expect(scrapDecisionFormSchema.safeParse({ expectedVersion: 1, note: 'x'.repeat(2001) }).success).toBe(false);
    expect(scrapDisposeFormSchema.parse({ expectedVersion: '2', disposedOn: '2026-03-01', disposalMethod: 'sale', salvageIncome: 10 })).toMatchObject({ expectedVersion: 2, salvageIncome: '10.00' });
    expect(loanFormSchema.parse({ equipmentId: 'EQ-1', borrowerName: '张三', reason: '应急', dueOn: '2026-04-01', fromDepartmentId: '', toDepartmentId: '' })).toMatchObject({ borrowerName: '张三', dueOn: '2026-04-01' });
    expect(loanFormSchema.safeParse({ equipmentId: 'EQ-1', borrowerName: '', reason: 'x', dueOn: '2026-04-01' }).success).toBe(false);
    expect(sparePartFormSchema.safeParse({ code: 'SP-001', name: '球管', extra: 1 }).success).toBe(false);
    expect(movementFormSchema.parse({ expectedVersion: '1', movementType: 'out', quantity: '3', refType: '', refId: '', remark: '' })).toEqual({ expectedVersion: 1, movementType: 'out', quantity: 3, refType: '', refId: '', remark: '' });
    expect(movementFormSchema.safeParse({ expectedVersion: 1, movementType: 'out', quantity: 0 }).success).toBe(false);
  });
});
