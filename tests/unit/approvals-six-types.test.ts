/**
 * S3-c 审批 6 类单测第 1 部分：声明式定义注册表/字段元数据/formGroupsFor + API body 判别联合 + SSR 扁平表单转换 + normalizeApproval。
 * 第 2 部分（守卫 + 通用 view-model）见 approvals-six-types-p2.test.ts。
 */
import { describe, it, expect } from 'vitest';
import {
  APPROVAL_TYPES,
  APPROVAL_TYPE_DEFINITIONS,
  APPROVAL_TYPE_LABELS,
  APPROVAL_TYPE_SHORT_LABELS,
  getApprovalDefinition,
  requireApprovalDefinition,
  isApprovalType,
  APPROVAL_TYPE_OPTIONS,
  createApprovalBodySchema,
  updateApprovalBodySchema,
  formSchemaFor,
  formGroupsFor,
  formToBody,
  normalizeApproval,
} from '../../server/modules/approvals/definitions/index.js';
import {
  procurementIncreaseDefinition,
  PROCUREMENT_INCREASE_FIELDS,
  URGENCY_OPTIONS,
} from '../../server/modules/approvals/definitions/procurement-increase.js';
import {
  partReplacementDefinition,
  PART_REPLACEMENT_FIELDS,
  PART_REPLACEMENT_DEFAULTS,
  partReplacementFormSchema,
} from '../../server/modules/approvals/definitions/part-replacement.js';
import { SCRAP_DISPOSAL_FIELDS } from '../../server/modules/approvals/definitions/scrap-disposal.js';
import { loanExtensionDefinition, LOAN_EXTENSION_FIELDS } from '../../server/modules/approvals/definitions/loan-extension.js';
import {
  overdueFilingDefinition,
  OVERDUE_FILING_FIELDS,
  OVERDUE_FILING_DEFAULTS,
  overdueFilingFormSchema,
  parsePartsText,
} from '../../server/modules/approvals/definitions/overdue-filing.js';
import { returnFactoryRepairDefinition, RETURN_FACTORY_FIELDS } from '../../server/modules/approvals/definitions/return-factory-repair.js';
import { SIX_DETAILS, SIX_TYPES } from '../helpers/approvals-six-fixtures.js';

const TYPES = SIX_TYPES;
const DETAILS = SIX_DETAILS;

function base(type: (typeof TYPES)[number], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { type, title: `S3-c ${type} 测试申请`, department: '影像科', urgency: 'normal', summary: '摘要', details: DETAILS[type], ...overrides };
}

describe('S3-c definitions：6 类注册表与字段元数据', () => {
  it('APPROVAL_TYPES 6 类；每类均有定义、中文长标签、短标签、新建/面板/打印标题与默认值', () => {
    expect([...APPROVAL_TYPES]).toEqual([...TYPES]);
    for (const t of TYPES) {
      const def = APPROVAL_TYPE_DEFINITIONS[t];
      expect(def.type).toBe(t);
      expect(def.label.length).toBeGreaterThan(0);
      expect(APPROVAL_TYPE_LABELS[t]).toBeTruthy();
      expect(APPROVAL_TYPE_SHORT_LABELS[t]).toBeTruthy();
      expect(def.createTitle).toContain('发起');
      expect(def.panelTitle.length).toBeGreaterThan(0);
      expect(def.print.title.length).toBeGreaterThan(0);
      expect(def.print.redHeader).toContain('MEDTECH OS');
      expect(def.print.footerNote.length).toBeGreaterThan(0);
      expect(Object.keys(def.defaults).length).toBeGreaterThan(0);
      expect(def.fields.some((f) => f.name === 'title' && f.required === true)).toBe(true);
      expect(def.fields.some((f) => f.name === 'department' && f.required === true)).toBe(true);
      expect(def.fields.some((f) => f.name === 'urgency' && f.type === 'select')).toBe(true);
      expect(getApprovalDefinition(t)).toBe(def);
      expect(requireApprovalDefinition(t)).toBe(def);
      expect(isApprovalType(t)).toBe(true);
    }
    expect(isApprovalType('bogus')).toBe(false);
    expect(getApprovalDefinition('bogus')).toBeUndefined();
    expect(() => requireApprovalDefinition('bogus')).toThrow('未知审批类型');
    expect(APPROVAL_TYPE_OPTIONS.map((o) => o.value)).toEqual([...TYPES]);
    // 采购短标签保持旧断言值（列表/首页/旧 e2e）；长标签为 v1 语义
    expect(APPROVAL_TYPE_LABELS.procurement_increase).toBe('采购增配');
    expect(APPROVAL_TYPE_SHORT_LABELS.procurement_increase).toBe('临床增配/采购论证');
  });

  it('6 类字段元数据完整：唯一字段名、默认值覆盖字段、分组非空、敏感金额、拍照字段 capture、quickFill 仅配件故障现象', () => {
    for (const t of TYPES) {
      const def = APPROVAL_TYPE_DEFINITIONS[t];
      const names = def.fields.map((f) => f.name);
      expect(new Set(names).size, `${t} 字段名重复`).toBe(names.length);
      for (const f of def.fields) {
        expect(f.label.length, `${t}.${f.name} 缺标签`).toBeGreaterThan(0);
        expect(f.group && f.group.trim().length > 0, `${t}.${f.name} 缺分组`).toBe(true);
        expect(typeof f.stepNo).toBe('number');
        if (t !== 'part_replacement') expect(f.name in def.defaults, `${t}.${f.name} 缺默认值`).toBe(true);
      }
      expect(def.fields.some((f) => f.type === 'image' && f.capture === true), `${t} 缺拍照字段`).toBe(true);
      expect(def.fieldLabels.title).toBeTruthy();
      expect(def.fieldGroups.equipmentName ?? def.fieldGroups.targetEquipmentName ?? def.fieldGroups.deviceName).toBeTruthy();
    }
    // 采购旧 21 字段（公共 4 + 17）保持旧顺序与 urgency 顺序；定义层合计 4 + 17 + 22 扩展 = 43 字段
    expect(PROCUREMENT_INCREASE_FIELDS.length).toBe(21);
    expect(procurementIncreaseDefinition.fields.length).toBe(43);
    expect(procurementIncreaseDefinition.fields.filter((f) => !['title', 'department', 'urgency', 'summary'].includes(f.name)).length).toBe(39);
    expect(PROCUREMENT_INCREASE_FIELDS.find((f) => f.name === 'urgency')?.options?.map((o) => o.value)).toEqual(URGENCY_OPTIONS.map((o) => o.value));
    expect(URGENCY_OPTIONS.map((o) => o.value)).toEqual(['normal', 'urgent', 'critical']);
    // 配件：默认加急，故障现象 quickFill ≥4 条，子表 quotations 元数据存在
    expect(PART_REPLACEMENT_DEFAULTS.urgency).toBe('urgent');
    const fault = PART_REPLACEMENT_FIELDS.find((f) => f.name === 'faultSymptoms');
    expect(fault?.quickFill?.length).toBeGreaterThanOrEqual(4);
    expect(partReplacementDefinition.childTables?.[0]?.key).toBe('quotations');
    // 报废/借用：金额敏感字段；借用默认加急
    expect(SCRAP_DISPOSAL_FIELDS.find((f) => f.name === 'salvageValueEstimate')?.sensitive).toBe(true);
    expect(LOAN_EXTENSION_FIELDS.find((f) => f.name === 'requestedDueDate')?.required).toBe(true);
    expect(loanExtensionDefinition.defaults.urgency).toBe('urgent');
    // 超期：默认值含机构/报告号/准用截止；子表 parts
    expect(OVERDUE_FILING_DEFAULTS.stabilityTestAgency).toContain('检验中心');
    expect(OVERDUE_FILING_DEFAULTS.extendedValidUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(overdueFilingDefinition.childTables?.[0]?.key).toBe('parts');
    expect(OVERDUE_FILING_FIELDS.find((f) => f.name === 'partsReplacedText')?.type).toBe('textarea');
    // 返厂：默认特急、厂家/预算/质保默认值；of* 14 项
    expect(returnFactoryRepairDefinition.defaults.urgency).toBe('critical');
    expect(RETURN_FACTORY_FIELDS.filter((f) => f.name.startsWith('of')).length).toBe(14);
    expect(SCRAP_DISPOSAL_FIELDS.find((f) => f.name === 'scrapCategory')?.options?.length).toBe(4);
  });

  it('formGroupsFor：按 group 聚合字段（不丢字段、不重复），配件额外追加 4 组报价字段（q1_*..q4_*）', () => {
    for (const t of TYPES) {
      const def = APPROVAL_TYPE_DEFINITIONS[t];
      const groups = formGroupsFor(t);
      const flat = groups.flatMap((g) => g.fields.map((f) => f.name));
      for (const f of def.fields) expect(flat).toContain(f.name);
      if (t !== 'part_replacement') expect(flat.length).toBe(def.fields.length);
      expect(new Set(groups.map((g) => g.title)).size).toBe(groups.length);
      expect(groups[0]?.title).toBe('申请基本信息');
    }
    const partGroups = formGroupsFor('part_replacement');
    expect(partGroups.filter((g) => g.title.includes('供应商报价比选'))).toHaveLength(4);
    const qNames = partGroups.filter((g) => g.title.includes('供应商报价比选')).flatMap((g) => g.fields.map((f) => f.name));
    expect(qNames).toContain('q1_supplier');
    expect(qNames).toContain('q4_notes');
    expect(qNames).toHaveLength(28);
  });
});

describe('S3-c definitions：API body 判别联合与 SSR 表单转换', () => {
  it('createApprovalBodySchema：6 类按 type 判别通过；缺省 type 兼容采购旧载荷；未知 type / 错配 details 拒绝', () => {
    for (const t of TYPES) {
      const parsed = createApprovalBodySchema.safeParse(base(t));
      expect(parsed.success, `${t}: ${parsed.success ? '' : JSON.stringify(parsed.error.issues)}`).toBe(true);
      if (parsed.success) expect(parsed.data.type).toBe(t);
    }
    const legacy = { title: '旧载荷采购', department: '影像科', urgency: 'normal', summary: '', details: DETAILS.procurement_increase };
    const p = createApprovalBodySchema.safeParse(legacy);
    expect(p.success).toBe(true);
    if (p.success) expect(p.data.type).toBe('procurement_increase');
    expect(createApprovalBodySchema.safeParse(base('bogus' as never)).success).toBe(false);
    // 错配：type=part_replacement 但 details 是采购的（缺 equipmentName/partName）→ 拒绝
    expect(createApprovalBodySchema.safeParse(base('part_replacement', { details: DETAILS.procurement_increase })).success).toBe(false);
    // updateApprovalBodySchema 要求 expectedVersion
    expect(updateApprovalBodySchema.safeParse(base('loan_extension')).success).toBe(false);
    for (const t of TYPES) {
      expect(updateApprovalBodySchema.safeParse(base(t, { expectedVersion: 1 })).success, `update ${t}`).toBe(true);
    }
  });

  it('6 类 details 校验：配件故障现象<5/技术鉴定<10；报废技术鉴定<10；借用延期日期早于原定/原因<10；超期缺三要素/报告号；返厂必要性<10/风险分析<5', () => {
    const bad = (t: (typeof TYPES)[number], patch: Record<string, unknown>): boolean =>
      createApprovalBodySchema.safeParse(base(t, { details: { ...DETAILS[t], ...patch } })).success;
    expect(bad('part_replacement', { faultSymptoms: '太短' })).toBe(false);
    expect(bad('part_replacement', { technicalAssessment: '太短' })).toBe(false);
    expect(bad('part_replacement', { partEstimatedCost: '12.345' })).toBe(false);
    expect(bad('part_replacement', { quotations: [{ supplier: '', partModel: '', price: '1.00', leadTimeDays: 0, warrantyMonths: 0, isRecommended: false, notes: '' }] })).toBe(false);
    expect(bad('scrap_disposal', { technicalEvaluation: '太短' })).toBe(false);
    expect(bad('scrap_disposal', { scrapCategory: 'unknown' })).toBe(false);
    expect(bad('loan_extension', { requestedDueDate: '2026-04-01', originalDueDate: '2026-05-01' })).toBe(false);
    expect(bad('loan_extension', { extensionReason: '太短' })).toBe(false);
    expect(bad('loan_extension', { requestedDueDate: '' })).toBe(false);
    expect(bad('overdue_filing', { stabilityTestAgency: '' })).toBe(false);
    expect(bad('overdue_filing', { stabilityTestReportNo: '' })).toBe(false);
    expect(bad('overdue_filing', { extendedValidUntil: '' })).toBe(false);
    expect(bad('overdue_filing', { extendedValidUntil: '2027-13-40' })).toBe(false);
    expect(bad('return_factory_repair', { clinicalNecessityReason: '太短' })).toBe(false);
    expect(bad('return_factory_repair', { clinicalRiskAnalysis: '短' })).toBe(false);
    expect(bad('return_factory_repair', { targetVendor: '' })).toBe(false);
    // 合法边界：借用日期相等允许；配件故障现象 5 字/鉴定 10 字
    expect(bad('loan_extension', { requestedDueDate: '2026-05-01', originalDueDate: '2026-05-01' })).toBe(true);
    expect(bad('part_replacement', { faultSymptoms: '五字故障现', technicalAssessment: '十字技术鉴定意见说明' })).toBe(true);
  });

  it('formSchemaFor 6 类扁平表单 strict 校验（含 intent/expectedVersion/_idempotencyKey），formToBody 生成嵌套 details', () => {
    for (const t of TYPES) {
      const schema = formSchemaFor(t);
      const def = APPROVAL_TYPE_DEFINITIONS[t];
      const flat: Record<string, unknown> = { ...def.defaults, title: `表单 ${t}`, department: '影像科', intent: 'draft', expectedVersion: '2', _idempotencyKey: 'ssr-key' };
      for (const [k, v] of Object.entries(DETAILS[t])) {
        if (Array.isArray(v)) continue;
        flat[k] = typeof v === 'number' ? String(v) : v;
      }
      if (t === 'overdue_filing') flat.partsReplacedText = (DETAILS.overdue_filing.partsReplaced as string[]).join('\n');
      const ok = schema.safeParse(flat);
      expect(ok.success, `${t} 表单应通过: ${ok.success ? '' : JSON.stringify(ok.error.issues)}`).toBe(true);
      expect(schema.safeParse({ ...flat, unknownField: 'x' }).success).toBe(false);
      const body = formToBody(t, flat);
      expect(body.type).toBe(t);
      expect(body.title).toBe(`表单 ${t}`);
      expect(body.details.title).toBeUndefined();
      expect(body.details.department).toBeUndefined();
    }
  });

  it('formToBody：配件 4 组报价 q1_*..q4_*（供应商非空才生成；price 空→0.00；isRecommended 字符串 true）；超期 partsReplacedText → partsReplaced 去重', () => {
    const pFlat = {
      ...PART_REPLACEMENT_DEFAULTS,
      title: '配件报价表单', department: '影像科', urgency: 'urgent',
      equipmentName: 'DR', partName: '主控板', partEstimatedCost: '50000.00',
      faultSymptoms: '设备运行中频繁弹出 0x107F 硬件错误代码并死机锁屏。', technicalAssessment: '经示波器量测主控板供电异常，芯片烧毁，不可板级自修。',
      q1_supplier: '供应商甲', q1_partModel: 'M1', q1_price: '48000.00', q1_leadTimeDays: '7', q1_warrantyMonths: '12', q1_isRecommended: 'true', q1_notes: '原厂',
      q2_supplier: '', q2_price: '999.00',
      q3_supplier: '供应商丙', q3_partModel: '', q3_price: '', q3_leadTimeDays: '0', q3_warrantyMonths: '0', q3_isRecommended: '', q3_notes: '',
    };
    expect(partReplacementFormSchema.safeParse(pFlat).success).toBe(true);
    const pParsed = partReplacementFormSchema.parse(pFlat) as Record<string, unknown>;
    const pBody = formToBody('part_replacement', pParsed);
    const qs = pBody.details.quotations as Record<string, unknown>[];
    expect(qs).toHaveLength(2);
    expect(qs[0]).toMatchObject({ supplier: '供应商甲', partModel: 'M1', price: '48000.00', leadTimeDays: 7, warrantyMonths: 12, isRecommended: true, notes: '原厂' });
    expect(qs[1]).toMatchObject({ supplier: '供应商丙', price: '0.00', isRecommended: false });
    // 归一化后数字/金额格式（经 API body schema 校验后再归一化，等价真实链路）
    const pBodyParsed = createApprovalBodySchema.parse({ ...pBody, urgency: 'urgent' });
    const pNorm = normalizeApproval('part_replacement', pBodyParsed);
    const pd = pNorm.details as { quotations: Array<{ price: string; leadTimeDays: number; isRecommended: boolean }>; partEstimatedCost: string };
    expect(pd.partEstimatedCost).toBe('50000.00');
    expect(pd.quotations[0]).toMatchObject({ price: '48000.00', leadTimeDays: 7, isRecommended: true });

    const oFlat = {
      ...OVERDUE_FILING_DEFAULTS, title: '超期备案表单', department: '影像科', equipmentName: 'DR 球管',
      partsReplacedText: '高压滤波电容组\n主控电源板\n\n高压滤波电容组\n 管路密封圈组 ',
    };
    const oSchema = overdueFilingFormSchema.safeParse(oFlat);
    expect(oSchema.success, oSchema.success ? '' : JSON.stringify(oSchema.error.issues)).toBe(true);
    const oBody = formToBody('overdue_filing', oFlat);
    expect(oBody.details.partsReplaced).toEqual(['高压滤波电容组', '主控电源板', '管路密封圈组']);
    expect(parsePartsText('a\nb\na')).toEqual(['a', 'b']);
  });

  it('normalizeApproval：6 类金额按分计算与空值归一化（null/两位小数/整数/字符串）', () => {
    const norm = (t: (typeof TYPES)[number], patch: Record<string, unknown>) =>
      normalizeApproval(t, createApprovalBodySchema.parse(base(t, { details: { ...DETAILS[t], ...patch } })));
    const p = norm('procurement_increase', { quantity: 3, unitPrice: '1234.56', estimatedBudget: '98000' });
    expect(p.details).toMatchObject({ totalAmount: '3703.68', unitPrice: '1234.56', budgetAmount: '5000.00', estimatedBudget: '98000.00' });

    const pr = norm('part_replacement', { equipmentPurchasePrice: '', equipmentPurchaseDate: '', quotations: [] });
    expect(pr.details).toMatchObject({ equipmentPurchasePrice: null, equipmentPurchaseDate: null, partEstimatedCost: '50000.00', quotations: [] });

    const sd = norm('scrap_disposal', { salvageValueEstimate: '500', equipmentPurchasePrice: '120000', equipmentPurchaseDate: '' });
    expect(sd.details).toMatchObject({ salvageValueEstimate: '500.00', equipmentPurchasePrice: '120000.00', equipmentPurchaseDate: null, equipmentCumulativeMaintenanceCost: null });

    const le = norm('loan_extension', { originalDueDate: '' });
    expect(le.details).toMatchObject({ originalDueDate: null, requestedDueDate: '2026-05-15', loanId: 'LOAN-2026-0001' });

    const of = norm('overdue_filing', { refurbishCost: '12000', equipmentPurchasePrice: '' });
    expect(of.details).toMatchObject({ refurbishCost: '12000.00', equipmentPurchasePrice: null, equipmentPurchaseDate: null, partsReplaced: ['高压滤波电容组', '主控电源板'] });

    const rf = norm('return_factory_repair', { estimatedBudget: '14200', originalPrice: '', ofContinuousRunHours: '' });
    expect(rf.details).toMatchObject({ estimatedBudget: '14200.00', estimatedCost: null, originalPrice: '0.00', ofContinuousRunHours: 0, ofRefurbishDate: null, ofValidUntil: null });
  });
});
