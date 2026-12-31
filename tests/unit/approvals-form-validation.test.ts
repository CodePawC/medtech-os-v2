import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { blankDefaultNumberSchema } from '../../server/modules/approvals/definitions/money.js';
import {
  procurementIncreaseFormSchema,
  procurementIncreaseDetailsSchema,
  PROCUREMENT_INCREASE_DEFAULTS,
} from '../../server/modules/approvals/definitions/procurement-increase.js';
import {
  returnFactoryRepairFormSchema,
  returnFactoryRepairDetailsSchema,
  RETURN_FACTORY_REPAIR_DEFAULTS,
} from '../../server/modules/approvals/definitions/return-factory-repair.js';
import { overdueFilingFormSchema, OVERDUE_FILING_DEFAULTS } from '../../server/modules/approvals/definitions/overdue-filing.js';
import { partReplacementFormSchema, PART_REPLACEMENT_DEFAULTS } from '../../server/modules/approvals/definitions/part-replacement.js';
import {
  formSchemaFor,
  APPROVAL_TYPE_DEFINITIONS,
  type ApprovalType,
} from '../../server/modules/approvals/definitions/index.js';
import { formatFormIssues, FORM_ERROR_FALLBACK, FORM_ERROR_PREFIX } from '../../server/modules/approvals/form-errors.js';
import { DETAILS as SIX_DETAILS } from '../helpers/approvals-six-it-fixtures.js';

/** 采购增配合法明细（单测用；与集成夹具同形）。 */
const PROC_DETAILS: Record<string, unknown> = {
  deviceName: 'DR 球管',
  deviceCategory: 'imaging',
  deviceModel: 'X-100',
  quantity: 2,
  unitPrice: '1234.56',
  budgetAmount: '5000.00',
  budgetSource: '2026 年设备更新专项',
  supplierName: '某医疗设备公司',
  supplierPhone: '13800138000',
  procurementMethod: 'competitive',
  comparisonCount: 3,
  comparisonSummary: '三家比价',
  justification: '设备老化导致检查排队，需增配以保障临床诊疗需求。',
  expectedBenefit: '日均检查量提升 30%',
  expectedDeliveryAt: '2026-03-01',
  contactName: '张三',
  contactPhone: '13900139000',
};

/**
 * 选填数字框清空（空串）不再导致 400：空串/空白/null/缺省 → 默认值；显式 0 仍按 min 校验。
 * 覆盖采购/返厂/超期/配件的选填数字字段，并验证 API 嵌套 details 行为兼容。
 */
describe('approvals 选填数字框：空串落 default（显式 0 仍校验）', () => {
  const procFlat = (): Record<string, unknown> => ({
    ...PROCUREMENT_INCREASE_DEFAULTS,
    title: '选填数字框清空测试',
    department: '影像科',
    urgency: 'normal',
    deviceName: 'DR 球管',
    deviceCategory: 'imaging',
    quantity: '1',
    unitPrice: '100.00',
    budgetAmount: '500.00',
    budgetSource: '设备专项',
    supplierName: '供应商',
    procurementMethod: 'competitive',
    comparisonCount: '1',
    intent: 'draft',
  });

  it('采购增配：targetCount 空串/空白/缺省 → 1；显式 0/负数/小数 → 400；其他选填数字框空串通过', () => {
    const base = procFlat();
    for (const v of ['', '   ', null, undefined]) {
      const r = procurementIncreaseFormSchema.safeParse({ ...base, targetCount: v });
      expect(r.success, `targetCount=${JSON.stringify(v)}`).toBe(true);
      if (r.success) expect(r.data.targetCount).toBe(1);
    }
    for (const v of ['0', 0, '-1', '1.5', 'abc']) {
      expect(procurementIncreaseFormSchema.safeParse({ ...base, targetCount: v }).success, `targetCount=${String(v)}`).toBe(false);
    }
    // API 嵌套 details 走同一 detailsShape：显式 0 仍 400，空串/缺省 → 1
    const apiBase = { title: '采购 API', department: '影像科', urgency: 'normal', summary: '', details: { ...PROC_DETAILS } };
    const apiEmpty = procurementIncreaseDetailsSchema.safeParse({ ...PROC_DETAILS, targetCount: '' });
    expect(apiEmpty.success).toBe(true);
    if (apiEmpty.success) expect(apiEmpty.data.targetCount).toBe(1);
    const apiDefault = procurementIncreaseDetailsSchema.safeParse(PROC_DETAILS);
    expect(apiDefault.success).toBe(true);
    if (apiDefault.success) expect(apiDefault.data.targetCount).toBe(1);
    expect(procurementIncreaseDetailsSchema.safeParse({ ...PROC_DETAILS, targetCount: 0 }).success).toBe(false);
    expect(apiBase.details).toBeDefined();

    // 其余选填数字框清空：expectedMonthlyExams（default 180）、sameCategoryStockCount/Utilization/estimatedPaybackMonths（可选）均通过
    const cleared = procurementIncreaseFormSchema.safeParse({
      ...base,
      targetCount: '',
      expectedMonthlyExams: '',
      sameCategoryStockCount: '',
      sameCategoryAvgUtilization: '',
      estimatedPaybackMonths: '',
    });
    expect(cleared.success, cleared.success ? '' : JSON.stringify(cleared.error.issues)).toBe(true);
    if (cleared.success) {
      expect(cleared.data.targetCount).toBe(1);
      expect(cleared.data.expectedMonthlyExams).toBe(180);
      expect(cleared.data.sameCategoryStockCount).toBe(0);
      expect(cleared.data.sameCategoryAvgUtilization).toBe(0);
      expect(cleared.data.estimatedPaybackMonths).toBe(0);
    }
  });

  it('返厂大修：targetCount 空串 → 1、warrantyMonths 空串 → 12；显式 0 均 400；API 嵌套 details 同步', () => {
    const flat: Record<string, unknown> = {
      ...RETURN_FACTORY_REPAIR_DEFAULTS,
      title: '返厂选填数字测试',
      department: '影像科',
      targetEquipmentName: '输尿管硬镜',
      targetVendor: '返厂服务商',
      estimatedBudget: '14200.00',
      clinicalNecessityReason: '设备为泌尿外科手术关键器械，故障导致手术排程受阻，返厂大修具有必要性。',
      clinicalRiskAnalysis: '延误大修将影响急诊手术开展并带来医疗安全隐患。',
      intent: 'draft',
    };
    const empty = returnFactoryRepairFormSchema.safeParse({ ...flat, targetCount: '', warrantyMonths: '', ofContinuousRunHours: '', ofOriginalLifespanYears: '', ofOverdueYears: '' });
    expect(empty.success, empty.success ? '' : JSON.stringify(empty.error.issues)).toBe(true);
    if (empty.success) {
      expect(empty.data.targetCount).toBe(1);
      expect(empty.data.warrantyMonths).toBe(12);
      expect(empty.data.ofOriginalLifespanYears).toBe(0);
      expect(empty.data.ofOverdueYears).toBe(0);
    }
    expect(returnFactoryRepairFormSchema.safeParse({ ...flat, targetCount: '0' }).success).toBe(false);
    expect(returnFactoryRepairFormSchema.safeParse({ ...flat, warrantyMonths: '0' }).success).toBe(true);
    const apiEmpty = returnFactoryRepairDetailsSchema.safeParse({ ...(SIX_DETAILS.return_factory_repair as Record<string, unknown>), targetCount: '', warrantyMonths: '' });
    expect(apiEmpty.success).toBe(true);
    if (apiEmpty.success) {
      expect(apiEmpty.data.targetCount).toBe(1);
      expect(apiEmpty.data.warrantyMonths).toBe(12);
    }
    expect(returnFactoryRepairDetailsSchema.safeParse({ ...(SIX_DETAILS.return_factory_repair as Record<string, unknown>), targetCount: 0 }).success).toBe(false);
  });

  it('超期备案 continuousRunHours 空串 → 72；配件报价 q1_leadTimeDays/warrantyMonths 空串 → 0；显式非法仍 400', () => {
    const oFlat: Record<string, unknown> = {
      ...OVERDUE_FILING_DEFAULTS,
      title: '超期选填数字测试',
      department: '影像科',
      equipmentName: 'DR 球管',
      continuousRunHours: '',
    };
    const o = overdueFilingFormSchema.safeParse(oFlat);
    expect(o.success, o.success ? '' : JSON.stringify(o.error.issues)).toBe(true);
    if (o.success) expect(o.data.continuousRunHours).toBe(72);
    expect(overdueFilingFormSchema.safeParse({ ...oFlat, continuousRunHours: '-1' }).success).toBe(false);

    const pFlat: Record<string, unknown> = {
      ...PART_REPLACEMENT_DEFAULTS,
      title: '配件报价选填数字测试',
      department: '影像科',
      urgency: 'urgent',
      equipmentName: 'DR',
      partName: '主控板',
      partEstimatedCost: '50000.00',
      faultSymptoms: '设备运行中频繁弹出 0x107F 硬件错误代码并死机锁屏。',
      technicalAssessment: '经示波器量测主控板供电异常，芯片烧毁，不可板级自修。',
      q1_supplier: '供应商甲',
      q1_price: '48000.00',
      q1_leadTimeDays: '',
      q1_warrantyMonths: '',
    };
    const p = partReplacementFormSchema.safeParse(pFlat);
    expect(p.success, p.success ? '' : JSON.stringify(p.error.issues)).toBe(true);
    if (p.success) {
      const pd = p.data as Record<string, unknown>;
      expect(pd.q1_leadTimeDays).toBe(0);
      expect(pd.q1_warrantyMonths).toBe(0);
    }
    expect(partReplacementFormSchema.safeParse({ ...pFlat, q1_leadTimeDays: '0' }).success).toBe(true);
    expect(partReplacementFormSchema.safeParse({ ...pFlat, q1_warrantyMonths: '-1' }).success).toBe(false);
    // 6 类表单 schema 仍可构造
    for (const t of Object.keys(APPROVAL_TYPE_DEFINITIONS) as ApprovalType[]) expect(formSchemaFor(t)).toBeDefined();
  });

  it('blankDefaultNumberSchema 语义：空串/空白/null/undefined → default；0 按 min 判定', () => {
    const s = blankDefaultNumberSchema(1, 10, 1);
    expect(s.parse('')).toBe(1);
    expect(s.parse('  ')).toBe(1);
    expect(s.parse(null)).toBe(1);
    expect(s.parse(undefined)).toBe(1);
    expect(s.parse('3')).toBe(3);
    expect(() => s.parse('0')).toThrow();
    expect(() => s.parse(0)).toThrow();
    expect(() => s.parse('11')).toThrow();
    expect(() => s.parse('1.5')).toThrow();
    const f = blankDefaultNumberSchema(0, 100, 5, false);
    expect(f.parse('')).toBe(5);
    expect(f.parse(0)).toBe(0);
    expect(f.parse('2.5')).toBe(2.5);
  });
});

/**
 * 表单错误文案细化：基于 zod issues 的 path 末级字段名 → def.fields 的中文 label，
 * 输出「请检查必填项与格式：拟购数量（需为 1–10000 的整数）；单价（元）（金额最多 12 位整数、2 位小数）」；
 * 最多列前 3 个字段，其余「等 N 项」；root 级 issue 回退通用文案。
 */
describe('approvals 表单错误文案：formatFormIssues 具体字段与规则', () => {
  const procDef = APPROVAL_TYPE_DEFINITIONS.procurement_increase;

  it('采购增配：unitPrice=12.345 → 单价（元）与金额规则；quantity=0 → 数量与整数范围；多字段最多 3 项', () => {
    const price = procurementIncreaseFormSchema.safeParse({
      ...PROCUREMENT_INCREASE_DEFAULTS,
      title: '测试标题',
      department: '影像科',
      deviceName: 'DR 球管',
      deviceCategory: 'imaging',
      quantity: '1',
      unitPrice: '12.345',
      budgetAmount: '500.00',
      budgetSource: '专项',
      supplierName: '供应商',
      procurementMethod: 'competitive',
      comparisonCount: '1',
    });
    expect(price.success).toBe(false);
    if (!price.success) {
      const msg = formatFormIssues(procDef, price.error.issues);
      expect(msg).not.toBeNull();
      expect(msg).toContain(FORM_ERROR_PREFIX);
      expect(msg).toContain('单价（元）');
      expect(msg).toContain('2 位小数');
      expect(msg).not.toContain('守卫未通过');
    }

    const qty = procurementIncreaseFormSchema.safeParse({
      ...PROCUREMENT_INCREASE_DEFAULTS,
      title: '测试标题',
      department: '影像科',
      deviceName: 'DR 球管',
      deviceCategory: 'imaging',
      quantity: '0',
      unitPrice: '100.00',
      budgetAmount: '500.00',
      budgetSource: '专项',
      supplierName: '供应商',
      procurementMethod: 'competitive',
      comparisonCount: '1',
    });
    expect(qty.success).toBe(false);
    if (!qty.success) {
      const msg = formatFormIssues(procDef, qty.error.issues);
      expect(msg).toContain('数量（需为 1–10000 的整数）');
    }

    const many = procurementIncreaseFormSchema.safeParse({
      ...PROCUREMENT_INCREASE_DEFAULTS,
      title: '',
      department: '',
      deviceName: '',
      deviceCategory: 'imaging',
      quantity: '0',
      unitPrice: '1.234',
      budgetAmount: 'x',
      budgetSource: '专项',
      supplierName: '供应商',
      procurementMethod: 'competitive',
      comparisonCount: '1',
    });
    expect(many.success).toBe(false);
    if (!many.success) {
      const msg = formatFormIssues(procDef, many.error.issues) as string;
      expect(msg).toContain('等');
      expect(msg).toContain('项');
      expect(msg.split('；').length).toBeLessThanOrEqual(3);
    }
  });

  it('root 级 issue（strict 未知 key，path 为空）回退通用文案；6 类字段均可映射中文 label', () => {
    const unknown = procurementIncreaseFormSchema.safeParse({ ...PROCUREMENT_INCREASE_DEFAULTS, title: '测试标题', department: '影像科', deviceName: 'DR 球管', deviceCategory: 'imaging', quantity: '1', unitPrice: '100.00', budgetAmount: '500.00', budgetSource: '专项', supplierName: '供应商', procurementMethod: 'competitive', comparisonCount: '1', evil: '1' });
    expect(unknown.success).toBe(false);
    if (!unknown.success) {
      expect(unknown.error.issues.some((i) => i.code === 'unrecognized_keys' && i.path.length === 0)).toBe(true);
      // 仅 root 级 issue 时返回 null → 回退通用文案；混合字段 issue 时只列字段项
      const onlyRoot: z.core.$ZodIssue[] = [{ code: 'unrecognized_keys', path: [], message: 'Unrecognized key: "evil"', keys: ['evil'] }];
      expect(formatFormIssues(procDef, onlyRoot)).toBeNull();
    }
    expect(FORM_ERROR_FALLBACK).toContain('请检查必填项与格式');

    // 未知字段名（不在 def.fields）兜底用字段名本身
    const synthetic: z.core.$ZodIssue[] = [{ code: 'custom', path: ['someUnknownField'], message: '格式不正确' }];
    expect(formatFormIssues(procDef, synthetic)).toContain('someUnknownField');

    // 6 类任取必填字段缺失都能映射到中文 label（不是裸字段名）
    for (const t of Object.keys(APPROVAL_TYPE_DEFINITIONS) as ApprovalType[]) {
      const def = APPROVAL_TYPE_DEFINITIONS[t];
      const schema = formSchemaFor(t);
      const parsed = schema.safeParse({});
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        const msg = formatFormIssues(def, parsed.error.issues);
        expect(msg, t).not.toBeNull();
        expect(msg).toContain(FORM_ERROR_PREFIX);
        expect(msg).not.toBe('请检查必填项与格式：');
      }
    }
  });
});
