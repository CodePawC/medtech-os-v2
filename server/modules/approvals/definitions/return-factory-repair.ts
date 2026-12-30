/**
 * 精密器械返厂大修（return_factory_repair）声明式定义（S3-c；本目录豁免行数门禁）：
 * 字段语义对齐 v1 return_factory_repair（呈批公文标题/紧迫等级/拟委托返厂服务商/厂家对接人/预估大修预算/占新机购置金额比例/质保期/临床必要性/风险分析 + overdueFilingDetails 嵌套字段扁平化）。
 * 关系落表：approval_return_factory_repair_details（of_* 列；无 JSONB）。
 */
import { z } from 'zod';
import type { ApprovalTypeDefinition, FieldMeta, ApprovalGuardData, ListSummaryView } from './shared.js';
import {
  COMMON_FIELDS,
  applicationShape,
  dateStringSchema,
  moneyStringSchema,
  optionalMoneyStringSchema,
  optionalNumberSchema,
  buildFieldLabels,
  buildFieldGroups,
  detailFieldsFromRow,
  toCentsSafe,
  formatMoneyNumber,
  formatCents,
  parseMoneyToCents,
} from './shared.js';

export const RETURN_FACTORY_VENDOR_DEFAULT = '德国狼牌医疗 (Richard Wolf GmbH) 技术服务中心';
export const RETURN_FACTORY_VENDOR_CONTACT_DEFAULT = '李海明 (大区售后技术服务经理)';
export const RETURN_FACTORY_VENDOR_PHONE_DEFAULT = '400-820-8703 / 10000000000';

export const RETURN_FACTORY_FIELDS: readonly FieldMeta[] = [
  ...COMMON_FIELDS,
  { name: 'targetEquipmentName', label: '拟返厂大修设备名称', type: 'text', required: true, maxLength: 200, placeholder: '如：德国狼牌输尿管硬镜', group: '返厂大修呈批信息', stepNo: 2 },
  { name: 'targetEquipmentId', label: '设备台账编号', type: 'text', required: false, maxLength: 64, placeholder: '如：EQ-2023-09855', group: '返厂大修呈批信息', stepNo: 2 },
  { name: 'targetModel', label: '设备型号规格', type: 'text', required: false, maxLength: 200, placeholder: '如：Richard Wolf 8703.534 (8/9.8Fr 430mm 12°)', group: '返厂大修呈批信息', stepNo: 2 },
  { name: 'targetCount', label: '返厂数量', type: 'number', required: false, min: 1, max: 100, inputMode: 'numeric', group: '返厂大修呈批信息', stepNo: 2 },
  { name: 'targetVendor', label: '拟委托返厂大修服务商', type: 'text', required: true, maxLength: 200, group: '返厂大修呈批信息', stepNo: 2 },
  { name: 'vendorContact', label: '厂家对接人', type: 'text', required: false, maxLength: 120, group: '返厂大修呈批信息', stepNo: 2 },
  { name: 'vendorPhone', label: '厂家联系方式', type: 'tel', required: false, maxLength: 60, inputMode: 'tel', sensitive: true, group: '返厂大修呈批信息', stepNo: 2 },
  { name: 'estimatedBudget', label: '预估大修总预算（元）', type: 'money', required: true, inputMode: 'decimal', sensitive: true, group: '预算与质保', stepNo: 3 },
  { name: 'originalPrice', label: '新机购置金额（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '预算与质保', stepNo: 3 },
  { name: 'estimatedCost', label: '预估大修成本（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '预算与质保', stepNo: 3 },
  { name: 'warrantyMonths', label: '大修承诺原厂整机质保期（月）', type: 'number', required: false, min: 0, max: 120, inputMode: 'numeric', group: '预算与质保', stepNo: 3 },
  { name: 'draftedBy', label: '呈批拟稿人', type: 'text', required: false, maxLength: 100, group: '预算与质保', stepNo: 3 },
  { name: 'draftedRole', label: '拟稿人职务', type: 'text', required: false, maxLength: 120, group: '预算与质保', stepNo: 3 },
  { name: 'clinicalNecessityReason', label: '临床必要性与返厂大修依据', type: 'textarea', required: true, maxLength: 8000, placeholder: '说明设备临床不可替代性、故障对诊疗的影响及返厂大修必要性...', group: '临床论证与风险分析', stepNo: 4 },
  { name: 'borrowingHistorySummary', label: '应急借调历史摘要', type: 'textarea', required: false, maxLength: 4000, group: '临床论证与风险分析', stepNo: 4 },
  { name: 'clinicalRiskAnalysis', label: '延误大修将导致的医疗安全与经济风险分析', type: 'textarea', required: true, maxLength: 8000, placeholder: '说明延误大修对临床抢救/手术排程及设备资产的影响...', group: '临床论证与风险分析', stepNo: 4 },
  { name: 'aiRecommendationReport', label: 'AI 推荐论证报告', type: 'textarea', required: false, maxLength: 8000, group: '临床论证与风险分析', stepNo: 4 },
  { name: 'ofFilingNo', label: '超期备案编号', type: 'text', required: false, maxLength: 64, group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofOriginalLifespanYears', label: '原厂设计使用寿命（年）', type: 'number', required: false, min: 0, max: 999, inputMode: 'decimal', group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofOverdueYears', label: '已超期服役年限（年）', type: 'number', required: false, min: 0, max: 999, inputMode: 'decimal', group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofRefurbishDate', label: '上次整修日期', type: 'date', required: false, group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofRefurbishSummary', label: '上次整修摘要', type: 'textarea', required: false, maxLength: 4000, group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofStabilityTestAgency', label: '稳定性检验机构', type: 'text', required: false, maxLength: 200, group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofStabilityTestReportNo', label: '稳定性检测报告编号', type: 'text', required: false, maxLength: 120, group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofContinuousRunHours', label: '连续运行时长（小时）', type: 'number', required: false, min: 0, max: 10000, inputMode: 'numeric', group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofDriftRate', label: '参数漂移率', type: 'text', required: false, maxLength: 120, placeholder: '如：±0.28% (标准限值≤±1.5%)', group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofGb9706Result', label: 'GB 9706.1 电气安全结论', type: 'text', required: false, maxLength: 120, placeholder: '如：PASS', group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofValidUntil', label: '特许准用截止日期', type: 'date', required: false, group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofLeadEngineer', label: '主检工程师', type: 'text', required: false, maxLength: 100, group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'ofMonitoringFrequency', label: '巡检频次', type: 'select', required: false, group: '原超期服役备案信息（如适用）', stepNo: 4, options: [
    { value: '', label: '不适用' },
    { value: 'MONTHLY', label: '按月重点巡检' },
    { value: 'BIMONTHLY', label: '双月巡检' },
    { value: 'QUARTERLY', label: '季度巡检' },
  ] },
  { name: 'ofApprovalDocNo', label: '原批复文号', type: 'text', required: false, maxLength: 120, group: '原超期服役备案信息（如适用）', stepNo: 4 },
  { name: 'scenePhoto', label: '返厂设备铭牌/故障照片（拍照上传）', type: 'image', required: false, maxLength: 255, capture: true, group: '临床论证与风险分析', stepNo: 4, hint: '手机端可直接拍照；当前为占位字段（附件对象存储由通用 attachments 模块承接，不在本模块范围）' },
];

const detailsShape = {
  targetEquipmentId: z.string().trim().max(64).default(''),
  targetEquipmentName: z.string().trim().min(1).max(200),
  targetModel: z.string().trim().max(200).default(''),
  targetCount: z.coerce.number().int().min(1).max(100).default(1),
  targetVendor: z.string().trim().min(1).max(200),
  vendorContact: z.string().trim().max(120).default(''),
  vendorPhone: z.string().trim().max(60).default(''),
  estimatedBudget: moneyStringSchema,
  estimatedCost: optionalMoneyStringSchema.default(''),
  originalPrice: optionalMoneyStringSchema.default(''),
  warrantyMonths: z.coerce.number().int().min(0).max(120).default(12),
  draftedBy: z.string().trim().max(100).default(''),
  draftedRole: z.string().trim().max(120).default(''),
  borrowingHistorySummary: z.string().trim().max(4000).default(''),
  clinicalNecessityReason: z.string().trim().min(10).max(8000),
  clinicalRiskAnalysis: z.string().trim().min(5).max(8000),
  aiRecommendationReport: z.string().trim().max(8000).default(''),
  ofFilingNo: z.string().trim().max(64).default(''),
  ofOriginalLifespanYears: optionalNumberSchema(0, 999).default(0),
  ofOverdueYears: optionalNumberSchema(0, 999).default(0),
  ofRefurbishDate: dateStringSchema.default(''),
  ofRefurbishSummary: z.string().trim().max(4000).default(''),
  ofStabilityTestAgency: z.string().trim().max(200).default(''),
  ofStabilityTestReportNo: z.string().trim().max(120).default(''),
  ofContinuousRunHours: z.union([z.coerce.number().int().min(0).max(10000), z.literal('')]).optional(),
  ofDriftRate: z.string().trim().max(120).default(''),
  ofGb9706Result: z.string().trim().max(120).default(''),
  ofValidUntil: dateStringSchema.default(''),
  ofLeadEngineer: z.string().trim().max(100).default(''),
  ofMonitoringFrequency: z.enum(['', 'MONTHLY', 'BIMONTHLY', 'QUARTERLY']).default(''),
  ofApprovalDocNo: z.string().trim().max(120).default(''),
  scenePhoto: z.string().trim().max(255).default(''),
};

export const returnFactoryRepairDetailsSchema = z.object(detailsShape).strict();
export type ReturnFactoryRepairDetailsValues = z.infer<typeof returnFactoryRepairDetailsSchema>;

export const createReturnFactoryRepairBodySchema = z
  .object({ ...applicationShape, details: returnFactoryRepairDetailsSchema, submit: z.boolean().default(false) })
  .strict();
export type CreateReturnFactoryRepairBody = z.infer<typeof createReturnFactoryRepairBodySchema>;

export const updateReturnFactoryRepairBodySchema = z
  .object({ expectedVersion: z.number().int().min(1), ...applicationShape, details: returnFactoryRepairDetailsSchema })
  .strict();
export type UpdateReturnFactoryRepairBody = z.infer<typeof updateReturnFactoryRepairBodySchema>;

export const returnFactoryRepairFormSchema = z
  .object({
    ...applicationShape,
    ...detailsShape,
    intent: z.enum(['draft', 'submit']).default('draft'),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ReturnFactoryRepairFormValues = z.infer<typeof returnFactoryRepairFormSchema>;

export interface ReturnFactoryRepairDetailsInput {
  readonly targetEquipmentId: string;
  readonly targetEquipmentName: string;
  readonly targetModel: string;
  readonly targetCount: number;
  readonly targetVendor: string;
  readonly vendorContact: string;
  readonly vendorPhone: string;
  readonly estimatedBudget: string;
  readonly estimatedCost: string | null;
  readonly originalPrice: string;
  readonly warrantyMonths: number;
  readonly draftedBy: string;
  readonly draftedRole: string;
  readonly borrowingHistorySummary: string;
  readonly clinicalNecessityReason: string;
  readonly clinicalRiskAnalysis: string;
  readonly aiRecommendationReport: string;
  readonly ofFilingNo: string;
  readonly ofOriginalLifespanYears: string;
  readonly ofOverdueYears: string;
  readonly ofRefurbishDate: string | null;
  readonly ofRefurbishSummary: string;
  readonly ofStabilityTestAgency: string;
  readonly ofStabilityTestReportNo: string;
  readonly ofContinuousRunHours: number | null;
  readonly ofDriftRate: string;
  readonly ofGb9706Result: string;
  readonly ofValidUntil: string | null;
  readonly ofLeadEngineer: string;
  readonly ofMonitoringFrequency: '' | 'MONTHLY' | 'BIMONTHLY' | 'QUARTERLY';
  readonly ofApprovalDocNo: string;
  readonly scenePhoto: string;
}

export interface ReturnFactoryRepairInput {
  readonly title: string;
  readonly department: string;
  readonly urgency: 'normal' | 'urgent' | 'critical';
  readonly summary: string;
  readonly details: ReturnFactoryRepairDetailsInput;
}

export interface NormalizedReturnFactoryRepair {
  readonly input: ReturnFactoryRepairInput;
  readonly estimatedBudgetCents: number;
}

function numStr(v: number | '' | undefined, fallback: string): string {
  if (v === undefined || v === '') return fallback;
  return String(v);
}

export function normalizeReturnFactoryRepair(raw: {
  title: string;
  department: string;
  urgency: 'normal' | 'urgent' | 'critical';
  summary: string;
  details: ReturnFactoryRepairDetailsValues;
}): NormalizedReturnFactoryRepair {
  const d = raw.details;
  const estimatedBudgetCents = parseMoneyToCents(d.estimatedBudget, '预估大修总预算');
  const details: ReturnFactoryRepairDetailsInput = {
    targetEquipmentId: d.targetEquipmentId,
    targetEquipmentName: d.targetEquipmentName,
    targetModel: d.targetModel,
    targetCount: d.targetCount,
    targetVendor: d.targetVendor,
    vendorContact: d.vendorContact,
    vendorPhone: d.vendorPhone,
    estimatedBudget: formatCents(estimatedBudgetCents),
    estimatedCost: d.estimatedCost === '' ? null : formatCents(parseMoneyToCents(d.estimatedCost, '预估大修成本')),
    originalPrice: d.originalPrice === '' ? '0.00' : formatCents(parseMoneyToCents(d.originalPrice, '新机购置金额')),
    warrantyMonths: d.warrantyMonths,
    draftedBy: d.draftedBy,
    draftedRole: d.draftedRole,
    borrowingHistorySummary: d.borrowingHistorySummary,
    clinicalNecessityReason: d.clinicalNecessityReason,
    clinicalRiskAnalysis: d.clinicalRiskAnalysis,
    aiRecommendationReport: d.aiRecommendationReport,
    ofFilingNo: d.ofFilingNo,
    ofOriginalLifespanYears: numStr(d.ofOriginalLifespanYears, '0.00'),
    ofOverdueYears: numStr(d.ofOverdueYears, '0.00'),
    ofRefurbishDate: d.ofRefurbishDate === '' ? null : d.ofRefurbishDate,
    ofRefurbishSummary: d.ofRefurbishSummary,
    ofStabilityTestAgency: d.ofStabilityTestAgency,
    ofStabilityTestReportNo: d.ofStabilityTestReportNo,
    ofContinuousRunHours: typeof d.ofContinuousRunHours === 'number' ? d.ofContinuousRunHours : null,
    ofDriftRate: d.ofDriftRate,
    ofGb9706Result: d.ofGb9706Result,
    ofValidUntil: d.ofValidUntil === '' ? null : d.ofValidUntil,
    ofLeadEngineer: d.ofLeadEngineer,
    ofMonitoringFrequency: d.ofMonitoringFrequency,
    ofApprovalDocNo: d.ofApprovalDocNo,
    scenePhoto: d.scenePhoto,
  };
  return {
    input: { title: raw.title, department: raw.department, urgency: raw.urgency, summary: raw.summary, details },
    estimatedBudgetCents,
  };
}

export const RETURN_FACTORY_REPAIR_DEFAULTS: Record<string, string> = {
  title: '',
  department: '',
  urgency: 'critical',
  summary: '',
  targetEquipmentId: '',
  targetEquipmentName: '',
  targetModel: '',
  targetCount: '1',
  targetVendor: RETURN_FACTORY_VENDOR_DEFAULT,
  vendorContact: RETURN_FACTORY_VENDOR_CONTACT_DEFAULT,
  vendorPhone: RETURN_FACTORY_VENDOR_PHONE_DEFAULT,
  estimatedBudget: '14200.00',
  estimatedCost: '',
  originalPrice: '168000.00',
  warrantyMonths: '12',
  draftedBy: '陆涛',
  draftedRole: '医疗设备科科长 / 主管工程师',
  borrowingHistorySummary: '',
  clinicalNecessityReason: '',
  clinicalRiskAnalysis: '',
  aiRecommendationReport: '',
  ofFilingNo: '',
  ofOriginalLifespanYears: '0',
  ofOverdueYears: '0',
  ofRefurbishDate: '',
  ofRefurbishSummary: '',
  ofStabilityTestAgency: '',
  ofStabilityTestReportNo: '',
  ofContinuousRunHours: '',
  ofDriftRate: '',
  ofGb9706Result: '',
  ofValidUntil: '',
  ofLeadEngineer: '',
  ofMonitoringFrequency: '',
  ofApprovalDocNo: '',
  scenePhoto: '',
};

const FIELD_LABELS = buildFieldLabels(RETURN_FACTORY_FIELDS);
const FIELD_GROUPS = buildFieldGroups(RETURN_FACTORY_FIELDS);

export const returnFactoryRepairDefinition: ApprovalTypeDefinition = {
  type: 'return_factory_repair',
  label: '精密器械返厂大修',
  description: '精密器械返厂大修：返厂呈批、预算与质保、临床必要性与风险分析、原超期服役备案信息',
  createTitle: '发起精密器械返厂大修呈批申请',
  panelTitle: '精密器械返厂大修呈批报告信息',
  fields: RETURN_FACTORY_FIELDS,
  defaults: RETURN_FACTORY_REPAIR_DEFAULTS,
  submitHint: '提交前需预估大修总预算大于 0、临床必要性不少于 10 字且风险分析不少于 5 字',
  print: {
    title: '精密医疗器械外协返厂大修呈批报告',
    subtitle: '返厂大修呈批件',
    redHeader: 'MEDTECH OS · 医学装备管理委员会呈批件',
    footerNote: '本表由 MEDTECH OS v2 生成，审批凭证以系统流转时间线与签批记录为准。',
  },
  fieldLabels: FIELD_LABELS,
  fieldGroups: FIELD_GROUPS,
  toDetailFields(row) {
    return detailFieldsFromRow(RETURN_FACTORY_FIELDS.filter((f) => !['title', 'department', 'urgency', 'summary'].includes(f.name)), row, ['scenePhoto']);
  },
  toListSummary(row, sensitive): ListSummaryView {
    const amount = formatMoneyNumber(row.estimatedBudget);
    return {
      primary: String(row.targetEquipmentName ?? ''),
      secondary: String(row.targetVendor ?? ''),
      amount: sensitive ? amount : amount ? '¥ ****' : '',
      date: String(row.ofValidUntil ?? ''),
    };
  },
  buildGuardData(row): ApprovalGuardData {
    return {
      applicantId: String(row.applicantId ?? ''),
      amountCents: toCentsSafe(row.estimatedBudget),
      justification: String(row.clinicalNecessityReason ?? ''),
      extraOk: String(row.clinicalRiskAnalysis ?? '').trim().length >= 5,
      comment: String(row.comment ?? ''),
    };
  },
};
