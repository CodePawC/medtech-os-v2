/**
 * 超期服役整修备案（overdue_filing）声明式定义（S3-c；本目录豁免行数门禁）：
 * 字段语义对齐 v1 overdue_filing（设备信息/超期年限/原厂寿命/整修实施单位与支出/第三方 72 小时稳定性检验/电气安全标准/特许准用截止日期/巡检频次/备案编号/技术评估）。
 * 关系落表：approval_overdue_filing_details + approval_overdue_filing_parts（partsReplacedList[] 关系化子表；无 JSONB）。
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
  blankDefaultNumberSchema,
  buildFieldLabels,
  buildFieldGroups,
  detailFieldsFromRow,
  toCentsSafe,
  formatMoneyNumber,
  formatCents,
  parseMoneyToCents,
} from './shared.js';

export const MONITORING_FREQUENCY_VALUES = ['MONTHLY', 'BIMONTHLY', 'QUARTERLY'] as const;
export type MonitoringFrequency = (typeof MONITORING_FREQUENCY_VALUES)[number];
export const MONITORING_FREQUENCY_LABELS: Record<MonitoringFrequency, string> = {
  MONTHLY: '按月重点巡检（高风险/生命支持/抢救急救）',
  BIMONTHLY: '双月巡检（常规监护与普通诊断装备）',
  QUARTERLY: '季度巡检（低风险辅助设备）',
};

export const OVERDUE_FILING_DEFAULT_ASSESSMENT =
  '该设备已完成核心电源模块与高压滤波模组升级，经第三方质检中心连续 72 小时满负荷运转稳定性试验，核心工作参数最大漂移率 ±0.28%（优于国家标准要求≤±1.5%），GB 9706.1 医用电气安全（漏电流与接地阻抗）检验合格，具备继续安全服役条件，准予办理特许准用备案并附签专属绿色准用标识。';

export const OVERDUE_FILING_FIELDS: readonly FieldMeta[] = [
  ...COMMON_FIELDS,
  { name: 'equipmentName', label: '拟备案设备名称', type: 'text', required: true, maxLength: 200, placeholder: '如：数字化 X 射线摄影系统（DR）', group: '超期服役设备与年限', stepNo: 2 },
  { name: 'equipmentModel', label: '设备型号', type: 'text', required: false, maxLength: 200, group: '超期服役设备与年限', stepNo: 2 },
  { name: 'equipmentSn', label: '设备序列号（SN）', type: 'text', required: false, maxLength: 120, group: '超期服役设备与年限', stepNo: 2 },
  { name: 'equipmentLocation', label: '安装位置', type: 'text', required: false, maxLength: 200, group: '超期服役设备与年限', stepNo: 2 },
  { name: 'equipmentPurchasePrice', label: '设备购置价（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '超期服役设备与年限', stepNo: 2 },
  { name: 'equipmentPurchaseDate', label: '购置日期', type: 'date', required: false, group: '超期服役设备与年限', stepNo: 2 },
  { name: 'equipmentCumulativeMaintenanceCost', label: '累计维修费用（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '超期服役设备与年限', stepNo: 2 },
  { name: 'originalLifespanYears', label: '原厂设计使用寿命（年）', type: 'number', required: false, min: 0, max: 999, inputMode: 'decimal', group: '超期服役设备与年限', stepNo: 2 },
  { name: 'overdueYears', label: '已超期服役年限（年）', type: 'number', required: false, min: 0, max: 999, inputMode: 'decimal', group: '超期服役设备与年限', stepNo: 2 },
  { name: 'refurbishDate', label: '整修完成日期', type: 'date', required: false, group: '整修与稳定性检验', stepNo: 3 },
  { name: 'refurbishProvider', label: '整修实施单位', type: 'text', required: false, maxLength: 200, placeholder: '整修单位', group: '整修与稳定性检验', stepNo: 3 },
  { name: 'refurbishSummary', label: '整修内容摘要', type: 'textarea', required: false, maxLength: 4000, group: '整修与稳定性检验', stepNo: 3 },
  { name: 'refurbishCost', label: '改造支出（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '整修与稳定性检验', stepNo: 3 },
  { name: 'partsReplacedText', label: '更换主要零部件清单（每行一项，最多 50 项）', type: 'textarea', required: false, maxLength: 4000, group: '整修与稳定性检验', stepNo: 3, hint: '按行填写，例如：高压滤波电容组 / 主控电源板 / 管路密封圈组' },
  { name: 'stabilityTestDate', label: '稳定性检验日期', type: 'date', required: false, group: '整修与稳定性检验', stepNo: 3 },
  { name: 'stabilityTestAgency', label: '72小时稳定性检验机构', type: 'text', required: true, maxLength: 200, placeholder: '如：山东省医疗器械产品质量检验中心', group: '整修与稳定性检验', stepNo: 3 },
  { name: 'stabilityTestReportNo', label: '检测报告编号', type: 'text', required: true, maxLength: 120, group: '整修与稳定性检验', stepNo: 3 },
  { name: 'continuousRunHours', label: '连续满负荷运行时长（小时）', type: 'number', required: false, min: 0, max: 10000, inputMode: 'numeric', group: '整修与稳定性检验', stepNo: 3 },
  { name: 'electricalSafetyStandard', label: '电气安全检验标准', type: 'text', required: false, maxLength: 2000, placeholder: '如：GB 9706.1-2020', group: '整修与稳定性检验', stepNo: 3 },
  { name: 'extendedValidUntil', label: '申请特许准用截止日期', type: 'date', required: true, group: '特许准用与巡检备案', stepNo: 4 },
  {
    name: 'monitoringFrequency',
    label: '准用期巡检频次',
    type: 'select',
    required: true,
    group: '特许准用与巡检备案',
    stepNo: 4,
    options: MONITORING_FREQUENCY_VALUES.map((v) => ({ value: v, label: MONITORING_FREQUENCY_LABELS[v] })),
  },
  { name: 'filingNo', label: '备案编号', type: 'text', required: false, maxLength: 64, placeholder: '如：EXT-2026-0518', group: '特许准用与巡检备案', stepNo: 4 },
  { name: 'technicalAssessment', label: '医学工程处稳定性测试结论与电气安全鉴定', type: 'textarea', required: false, maxLength: 8000, group: '特许准用与巡检备案', stepNo: 4 },
  { name: 'scenePhoto', label: '设备铭牌与检验现场照片（拍照上传）', type: 'image', required: false, maxLength: 255, capture: true, group: '特许准用与巡检备案', stepNo: 4, hint: '手机端可直接拍照；当前为占位字段（附件对象存储由通用 attachments 模块承接，不在本模块范围）' },
];

const detailsShape = {
  equipmentName: z.string().trim().min(1).max(200),
  equipmentModel: z.string().trim().max(200).default(''),
  equipmentSn: z.string().trim().max(120).default(''),
  equipmentLocation: z.string().trim().max(200).default(''),
  equipmentPurchasePrice: optionalMoneyStringSchema.default(''),
  equipmentPurchaseDate: dateStringSchema.default(''),
  equipmentCumulativeMaintenanceCost: optionalMoneyStringSchema.default(''),
  overdueYears: optionalNumberSchema(0, 999).default(0),
  originalLifespanYears: optionalNumberSchema(0, 999).default(0),
  refurbishDate: dateStringSchema.default(''),
  refurbishProvider: z.string().trim().max(200).default(''),
  refurbishSummary: z.string().trim().max(4000).default(''),
  partsReplaced: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  refurbishCost: moneyStringSchema.default('12000.00'),
  stabilityTestDate: dateStringSchema.default(''),
  stabilityTestAgency: z.string().trim().min(1).max(200),
  stabilityTestReportNo: z.string().trim().min(1).max(120),
  continuousRunHours: blankDefaultNumberSchema(0, 10000, 72),
  electricalSafetyStandard: z.string().trim().max(2000).default(''),
  extendedValidUntil: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '申请特许准用截止日期必填（YYYY-MM-DD）').refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), '日期格式应为 YYYY-MM-DD'),
  monitoringFrequency: z.enum(MONITORING_FREQUENCY_VALUES).default('MONTHLY'),
  filingNo: z.string().trim().max(64).default(''),
  technicalAssessment: z.string().trim().max(8000).default(''),
  scenePhoto: z.string().trim().max(255).default(''),
};

export const overdueFilingDetailsSchema = z.object(detailsShape).strict();
export type OverdueFilingDetailsValues = z.infer<typeof overdueFilingDetailsSchema>;

export const createOverdueFilingBodySchema = z
  .object({ ...applicationShape, details: overdueFilingDetailsSchema, submit: z.boolean().default(false) })
  .strict();
export type CreateOverdueFilingBody = z.infer<typeof createOverdueFilingBodySchema>;

export const updateOverdueFilingBodySchema = z
  .object({ expectedVersion: z.number().int().min(1), ...applicationShape, details: overdueFilingDetailsSchema })
  .strict();
export type UpdateOverdueFilingBody = z.infer<typeof updateOverdueFilingBodySchema>;

/** 将按行文本解析为零部件清单（去空行/去重/最多 50 项）。 */
export function parsePartsText(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const item = line.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item.slice(0, 200));
    if (out.length >= 50) break;
  }
  return out;
}

export function joinPartsText(parts: readonly string[]): string {
  return parts.join('\n');
}

const partsTextSchema = z.string().max(12000).default('');

export const overdueFilingFormSchema = z
  .object({
    ...applicationShape,
    equipmentName: detailsShape.equipmentName,
    equipmentModel: detailsShape.equipmentModel,
    equipmentSn: detailsShape.equipmentSn,
    equipmentLocation: detailsShape.equipmentLocation,
    equipmentPurchasePrice: detailsShape.equipmentPurchasePrice,
    equipmentPurchaseDate: detailsShape.equipmentPurchaseDate,
    equipmentCumulativeMaintenanceCost: detailsShape.equipmentCumulativeMaintenanceCost,
    overdueYears: detailsShape.overdueYears,
    originalLifespanYears: detailsShape.originalLifespanYears,
    refurbishDate: detailsShape.refurbishDate,
    refurbishProvider: detailsShape.refurbishProvider,
    refurbishSummary: detailsShape.refurbishSummary,
    partsReplacedText: partsTextSchema,
    refurbishCost: detailsShape.refurbishCost,
    stabilityTestDate: detailsShape.stabilityTestDate,
    stabilityTestAgency: detailsShape.stabilityTestAgency,
    stabilityTestReportNo: detailsShape.stabilityTestReportNo,
    continuousRunHours: detailsShape.continuousRunHours,
    electricalSafetyStandard: detailsShape.electricalSafetyStandard,
    extendedValidUntil: detailsShape.extendedValidUntil,
    monitoringFrequency: detailsShape.monitoringFrequency,
    filingNo: detailsShape.filingNo,
    technicalAssessment: detailsShape.technicalAssessment,
    scenePhoto: detailsShape.scenePhoto,
    intent: z.enum(['draft', 'submit']).default('draft'),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type OverdueFilingFormValues = z.infer<typeof overdueFilingFormSchema>;

export interface OverdueFilingDetailsInput {
  readonly equipmentName: string;
  readonly equipmentModel: string;
  readonly equipmentSn: string;
  readonly equipmentLocation: string;
  readonly equipmentPurchasePrice: string | null;
  readonly equipmentPurchaseDate: string | null;
  readonly equipmentCumulativeMaintenanceCost: string | null;
  readonly overdueYears: string;
  readonly originalLifespanYears: string;
  readonly refurbishDate: string | null;
  readonly refurbishProvider: string;
  readonly refurbishSummary: string;
  readonly partsReplaced: readonly string[];
  readonly refurbishCost: string;
  readonly stabilityTestDate: string | null;
  readonly stabilityTestAgency: string;
  readonly stabilityTestReportNo: string;
  readonly continuousRunHours: number;
  readonly electricalSafetyStandard: string;
  readonly extendedValidUntil: string;
  readonly monitoringFrequency: MonitoringFrequency;
  readonly filingNo: string;
  readonly technicalAssessment: string;
  readonly scenePhoto: string;
}

export interface OverdueFilingInput {
  readonly title: string;
  readonly department: string;
  readonly urgency: 'normal' | 'urgent' | 'critical';
  readonly summary: string;
  readonly details: OverdueFilingDetailsInput;
}

export interface NormalizedOverdueFiling {
  readonly input: OverdueFilingInput;
  readonly refurbishCostCents: number;
}

function numStr(v: number | '' | undefined, fallback: string): string {
  if (v === undefined || v === '') return fallback;
  return String(v);
}

export function normalizeOverdueFiling(raw: {
  title: string;
  department: string;
  urgency: 'normal' | 'urgent' | 'critical';
  summary: string;
  details: OverdueFilingDetailsValues;
}): NormalizedOverdueFiling {
  const d = raw.details;
  const refurbishCostCents = parseMoneyToCents(d.refurbishCost, '改造支出');
  const details: OverdueFilingDetailsInput = {
    equipmentName: d.equipmentName,
    equipmentModel: d.equipmentModel,
    equipmentSn: d.equipmentSn,
    equipmentLocation: d.equipmentLocation,
    equipmentPurchasePrice: d.equipmentPurchasePrice === '' ? null : formatCents(parseMoneyToCents(d.equipmentPurchasePrice, '设备购置价')),
    equipmentPurchaseDate: d.equipmentPurchaseDate === '' ? null : d.equipmentPurchaseDate,
    equipmentCumulativeMaintenanceCost: d.equipmentCumulativeMaintenanceCost === '' ? null : formatCents(parseMoneyToCents(d.equipmentCumulativeMaintenanceCost, '累计维修费用')),
    overdueYears: numStr(d.overdueYears, '0.00'),
    originalLifespanYears: numStr(d.originalLifespanYears, '0.00'),
    refurbishDate: d.refurbishDate === '' ? null : d.refurbishDate,
    refurbishProvider: d.refurbishProvider,
    refurbishSummary: d.refurbishSummary,
    partsReplaced: d.partsReplaced,
    refurbishCost: formatCents(refurbishCostCents),
    stabilityTestDate: d.stabilityTestDate === '' ? null : d.stabilityTestDate,
    stabilityTestAgency: d.stabilityTestAgency,
    stabilityTestReportNo: d.stabilityTestReportNo,
    continuousRunHours: d.continuousRunHours,
    electricalSafetyStandard: d.electricalSafetyStandard,
    extendedValidUntil: d.extendedValidUntil,
    monitoringFrequency: d.monitoringFrequency,
    filingNo: d.filingNo,
    technicalAssessment: d.technicalAssessment,
    scenePhoto: d.scenePhoto,
  };
  return { input: { title: raw.title, department: raw.department, urgency: raw.urgency, summary: raw.summary, details }, refurbishCostCents };
}

export const OVERDUE_FILING_DEFAULTS: Record<string, string> = {
  title: '',
  department: '',
  urgency: 'normal',
  summary: '',
  equipmentName: '',
  equipmentModel: '',
  equipmentSn: '',
  equipmentLocation: '',
  equipmentPurchasePrice: '',
  equipmentPurchaseDate: '',
  equipmentCumulativeMaintenanceCost: '',
  overdueYears: '0',
  originalLifespanYears: '0',
  refurbishDate: '',
  refurbishProvider: '医学工程中心特种翻新技术部',
  refurbishSummary: '',
  partsReplacedText: '高压滤波电容组\n主控电源板\n管路密封圈组',
  refurbishCost: '12000.00',
  stabilityTestDate: '',
  stabilityTestAgency: '山东省医疗器械产品质量检验中心 (CMA/CNAS认证)',
  stabilityTestReportNo: 'SD-MD-STAB-2026-0819',
  continuousRunHours: '72',
  electricalSafetyStandard: 'GB 9706.1-2020',
  extendedValidUntil: '2027-05-31',
  monitoringFrequency: 'MONTHLY',
  filingNo: '',
  technicalAssessment: OVERDUE_FILING_DEFAULT_ASSESSMENT,
  scenePhoto: '',
};

const FIELD_LABELS = buildFieldLabels(OVERDUE_FILING_FIELDS);
const FIELD_GROUPS = buildFieldGroups(OVERDUE_FILING_FIELDS);

export const OVERDUE_FILING_CHILD_TABLES = [
  {
    key: 'parts' as const,
    title: '更换主要零部件清单',
    columns: [{ key: 'partName', label: '零部件名称', kind: 'text' as const }],
  },
];

export const overdueFilingDefinition: ApprovalTypeDefinition = {
  type: 'overdue_filing',
  label: '超期服役整修备案',
  description: '超期服役整修备案：整修实施、第三方 72 小时稳定性检验、电气安全与特许准用期巡检',
  createTitle: '发起超期服役整修备案申请',
  panelTitle: '超期服役稳定性检测与准用备案申报信息',
  fields: OVERDUE_FILING_FIELDS,
  defaults: OVERDUE_FILING_DEFAULTS,
  submitHint: '提交前需填写 72 小时稳定性检验机构、检测报告编号与特许准用截止日期',
  print: {
    title: '医疗设备超期服役整修与特许准用备案呈批表',
    subtitle: '超期服役稳定性检测与准用备案',
    redHeader: 'MEDTECH OS · 医学装备管理委员会呈批件',
    footerNote: '本表由 MEDTECH OS v2 生成，审批凭证以系统流转时间线与签批记录为准。',
  },
  fieldLabels: FIELD_LABELS,
  fieldGroups: FIELD_GROUPS,
  childTables: OVERDUE_FILING_CHILD_TABLES,
  toDetailFields(row) {
    return detailFieldsFromRow(OVERDUE_FILING_FIELDS.filter((f) => !['title', 'department', 'urgency', 'summary', 'partsReplacedText'].includes(f.name)), row, ['scenePhoto']);
  },
  toListSummary(row, sensitive): ListSummaryView {
    const amount = formatMoneyNumber(row.refurbishCost);
    return {
      primary: String(row.equipmentName ?? ''),
      secondary: String(row.stabilityTestAgency ?? ''),
      amount: sensitive ? amount : amount ? '¥ ****' : '',
      date: String(row.extendedValidUntil ?? ''),
    };
  },
  buildGuardData(row): ApprovalGuardData {
    const agency = String(row.stabilityTestAgency ?? '').trim();
    const reportNo = String(row.stabilityTestReportNo ?? '').trim();
    const validUntil = String(row.extendedValidUntil ?? '').trim();
    return {
      applicantId: String(row.applicantId ?? ''),
      amountCents: Math.max(1, toCentsSafe(row.refurbishCost)),
      justification: String(row.technicalAssessment ?? ''),
      extraOk: agency.length > 0 && reportNo.length > 0 && validUntil.length > 0,
      comment: String(row.comment ?? ''),
    };
  },
};
