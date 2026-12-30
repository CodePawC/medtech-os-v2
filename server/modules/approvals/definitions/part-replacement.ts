/**
 * 高额配件更换 / 重大维修（part_replacement）声明式定义（S3-c；本目录豁免行数门禁）：
 * 字段语义对齐 v1 part_replacement（拟更换配件名称/型号/预估单价/现场故障现象/技术鉴定/停机影响/供应商报价子表）。
 * 关系落表：approval_part_replacement_details + approval_part_replacement_quotations（无 JSONB）。
 */
import { z } from 'zod';
import type { ApprovalTypeDefinition, FieldMeta, ApprovalGuardData, DetailFieldView, ListSummaryView } from './shared.js';
import {
  COMMON_FIELDS,
  applicationShape,
  dateStringSchema,
  moneyStringSchema,
  optionalMoneyStringSchema,
  buildFieldLabels,
  buildFieldGroups,
  detailFieldsFromRow,
  toCentsSafe,
  formatMoneyNumber,
  formatCents,
  parseMoneyToCents,
} from './shared.js';

export const PART_REPLACEMENT_FIELDS: readonly FieldMeta[] = [
  ...COMMON_FIELDS,
  { name: 'equipmentName', label: '设备名称', type: 'text', required: true, maxLength: 200, placeholder: '如：数字化 X 射线摄影系统（DR）', group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2, hint: '需医工技术鉴定 & 三级审批' },
  { name: 'equipmentModel', label: '设备型号', type: 'text', required: false, maxLength: 200, group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  { name: 'equipmentSn', label: '设备序列号（SN）', type: 'text', required: false, maxLength: 120, group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  { name: 'equipmentLocation', label: '安装位置', type: 'text', required: false, maxLength: 200, group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  { name: 'equipmentPurchasePrice', label: '设备购置价（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  { name: 'equipmentPurchaseDate', label: '购置日期', type: 'date', required: false, group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  { name: 'equipmentCumulativeMaintenanceCost', label: '累计维修费用（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  { name: 'partName', label: '拟更换配件名称', type: 'text', required: true, maxLength: 200, placeholder: '如：主控数字板 / X射线球管 / 高压发生器', group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  { name: 'partModel', label: '配件型号', type: 'text', required: false, maxLength: 200, group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  { name: 'partEstimatedCost', label: '预估配件单价（元）', type: 'money', required: true, inputMode: 'decimal', sensitive: true, placeholder: '50000.00', group: '故障设备与高额配件信息（超5,000元转批）', stepNo: 2 },
  {
    name: 'faultSymptoms',
    label: '现场故障现象与临床损坏情况',
    type: 'textarea',
    required: true,
    maxLength: 4000,
    placeholder: '详细描述故障表现/报错代码/诊疗影响/初步处理',
    group: '故障诊断与技术鉴定',
    stepNo: 3,
    quickFill: [
      { label: '0x107F 报警死机', value: '设备运行中频繁弹出 0x107F 硬件错误代码并死机锁屏，重启无法进入主程序。' },
      { label: '通电黑屏不启动', value: '通电开机前面板指示灯微亮，主屏黑屏无背光，蜂鸣器发出连续急促长鸣。' },
      { label: '气路压力/漏气报警', value: '机械通气时气道高压与泄漏报警频发，呼气阀组件闻及持续微漏气声，自检泄漏超标。' },
      { label: '高压击穿伪影', value: '曝光瞬间机架异响，图像伪影斑点严重，控制台报错 ERR-HV-OVERLOAD 高压击穿。' },
    ],
  },
  { name: 'technicalAssessment', label: '工程师技术鉴定与论证意见', type: 'textarea', required: true, maxLength: 8000, placeholder: '详细记录万用表/示波器量测数据、失效机理分析、不可板级自修论证、更换必要性及经济性合规声明...', group: '故障诊断与技术鉴定', stepNo: 3 },
  { name: 'downtimeImpact', label: '停机对临床影响', type: 'textarea', required: false, maxLength: 2000, placeholder: '如：急诊危重抢救关键通道受阻，需特急抢修', group: '故障诊断与技术鉴定', stepNo: 3 },
  { name: 'scenePhoto', label: '故障现场照片（拍照上传）', type: 'image', required: false, maxLength: 255, capture: true, group: '故障诊断与技术鉴定', stepNo: 3, hint: '手机端可直接拍照；当前为占位字段（附件对象存储由通用 attachments 模块承接，不在本模块范围）' },
];

/** 供应商报价子表（v1 supplierQuotations[] → 关系表 approval_part_replacement_quotations；SSR 扁平字段用 q_ 前缀 4 组，最多 4 条）。 */
export interface SupplierQuotationInput {
  readonly supplier: string;
  readonly partModel: string;
  readonly price: string;
  readonly leadTimeDays: number;
  readonly warrantyMonths: number;
  readonly isRecommended: boolean;
  readonly notes: string;
}

const quotationShape = {
  supplier: z.string().trim().min(1).max(200),
  partModel: z.string().trim().max(200).default(''),
  price: moneyStringSchema,
  leadTimeDays: z.coerce.number().int().min(0).max(3650).default(0),
  warrantyMonths: z.coerce.number().int().min(0).max(120).default(0),
  isRecommended: z.boolean().default(false),
  notes: z.string().trim().max(1000).default(''),
};

/** API 明细：含 quotations 数组（可选，最多 20 条）。 */
const detailsShape = {
  equipmentName: z.string().trim().min(1).max(200),
  equipmentModel: z.string().trim().max(200).default(''),
  equipmentSn: z.string().trim().max(120).default(''),
  equipmentLocation: z.string().trim().max(200).default(''),
  equipmentPurchasePrice: optionalMoneyStringSchema.default(''),
  equipmentPurchaseDate: dateStringSchema.default(''),
  equipmentCumulativeMaintenanceCost: optionalMoneyStringSchema.default(''),
  partName: z.string().trim().min(1).max(200),
  partModel: z.string().trim().max(200).default(''),
  partEstimatedCost: moneyStringSchema,
  faultSymptoms: z.string().trim().min(5).max(4000),
  technicalAssessment: z.string().trim().min(10).max(8000),
  downtimeImpact: z.string().trim().max(2000).default(''),
  scenePhoto: z.string().trim().max(255).default(''),
  quotations: z.array(z.object(quotationShape).strict()).max(20).default([]),
};

export const partReplacementDetailsSchema = z.object(detailsShape).strict();
export type PartReplacementDetailsValues = z.infer<typeof partReplacementDetailsSchema>;

export const createPartReplacementBodySchema = z
  .object({ ...applicationShape, details: partReplacementDetailsSchema, submit: z.boolean().default(false) })
  .strict();
export type CreatePartReplacementBody = z.infer<typeof createPartReplacementBodySchema>;

export const updatePartReplacementBodySchema = z
  .object({ expectedVersion: z.number().int().min(1), ...applicationShape, details: partReplacementDetailsSchema })
  .strict();
export type UpdatePartReplacementBody = z.infer<typeof updatePartReplacementBodySchema>;

/** SSR 扁平表单 schema：公共 + 明细 + 4 组报价（q1_*..q4_*，留空跳过）+ intent/expectedVersion/_idempotencyKey。 */
const q = (i: number) => ({
  [`q${i}_supplier`]: z.string().trim().max(200).default(''),
  [`q${i}_partModel`]: z.string().trim().max(200).default(''),
  [`q${i}_price`]: optionalMoneyStringSchema.default(''),
  [`q${i}_leadTimeDays`]: z.coerce.number().int().min(0).max(3650).default(0),
  [`q${i}_warrantyMonths`]: z.coerce.number().int().min(0).max(120).default(0),
  [`q${i}_isRecommended`]: z.string().trim().max(8).default(''),
  [`q${i}_notes`]: z.string().trim().max(1000).default(''),
});

export const partReplacementFormSchema = z
  .object({
    ...applicationShape,
    equipmentName: detailsShape.equipmentName,
    equipmentModel: detailsShape.equipmentModel,
    equipmentSn: detailsShape.equipmentSn,
    equipmentLocation: detailsShape.equipmentLocation,
    equipmentPurchasePrice: detailsShape.equipmentPurchasePrice,
    equipmentPurchaseDate: detailsShape.equipmentPurchaseDate,
    equipmentCumulativeMaintenanceCost: detailsShape.equipmentCumulativeMaintenanceCost,
    partName: detailsShape.partName,
    partModel: detailsShape.partModel,
    partEstimatedCost: detailsShape.partEstimatedCost,
    faultSymptoms: detailsShape.faultSymptoms,
    technicalAssessment: detailsShape.technicalAssessment,
    downtimeImpact: detailsShape.downtimeImpact,
    scenePhoto: detailsShape.scenePhoto,
    ...q(1),
    ...q(2),
    ...q(3),
    ...q(4),
    intent: z.enum(['draft', 'submit']).default('draft'),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type PartReplacementFormValues = z.infer<typeof partReplacementFormSchema>;

export interface PartReplacementDetailsInput {
  readonly equipmentName: string;
  readonly equipmentModel: string;
  readonly equipmentSn: string;
  readonly equipmentLocation: string;
  readonly equipmentPurchasePrice: string | null;
  readonly equipmentPurchaseDate: string | null;
  readonly equipmentCumulativeMaintenanceCost: string | null;
  readonly partName: string;
  readonly partModel: string;
  readonly partEstimatedCost: string;
  readonly faultSymptoms: string;
  readonly technicalAssessment: string;
  readonly downtimeImpact: string;
  readonly scenePhoto: string;
  readonly quotations: readonly SupplierQuotationInput[];
}

export interface PartReplacementInput {
  readonly title: string;
  readonly department: string;
  readonly urgency: 'normal' | 'urgent' | 'critical';
  readonly summary: string;
  readonly details: PartReplacementDetailsInput;
}

export interface NormalizedPartReplacement {
  readonly input: PartReplacementInput;
  readonly partCostCents: number;
}

function normOptionalMoney(raw: string, label: string): string | null {
  return raw === '' ? null : formatCents(parseMoneyToCents(raw, label));
}

export function normalizePartReplacement(raw: {
  title: string;
  department: string;
  urgency: 'normal' | 'urgent' | 'critical';
  summary: string;
  details: PartReplacementDetailsValues;
}): NormalizedPartReplacement {
  const d = raw.details;
  const partCostCents = parseMoneyToCents(d.partEstimatedCost, '预估配件单价');
  if (partCostCents > 99_999_999_999_999) throw new Error('预估配件单价超出允许范围');
  const quotations: SupplierQuotationInput[] = d.quotations.map((item) => ({
    supplier: item.supplier,
    partModel: item.partModel,
    price: formatCents(parseMoneyToCents(item.price, '报价金额')),
    leadTimeDays: item.leadTimeDays,
    warrantyMonths: item.warrantyMonths,
    isRecommended: item.isRecommended,
    notes: item.notes,
  }));
  const details: PartReplacementDetailsInput = {
    equipmentName: d.equipmentName,
    equipmentModel: d.equipmentModel,
    equipmentSn: d.equipmentSn,
    equipmentLocation: d.equipmentLocation,
    equipmentPurchasePrice: normOptionalMoney(d.equipmentPurchasePrice, '设备购置价'),
    equipmentPurchaseDate: d.equipmentPurchaseDate === '' ? null : d.equipmentPurchaseDate,
    equipmentCumulativeMaintenanceCost: normOptionalMoney(d.equipmentCumulativeMaintenanceCost, '累计维修费用'),
    partName: d.partName,
    partModel: d.partModel,
    partEstimatedCost: formatCents(partCostCents),
    faultSymptoms: d.faultSymptoms,
    technicalAssessment: d.technicalAssessment,
    downtimeImpact: d.downtimeImpact,
    scenePhoto: d.scenePhoto,
    quotations,
  };
  return { input: { title: raw.title, department: raw.department, urgency: raw.urgency, summary: raw.summary, details }, partCostCents };
}

export const PART_REPLACEMENT_DEFAULTS: Record<string, string> = {
  title: '',
  department: '',
  urgency: 'urgent',
  summary: '',
  equipmentName: '',
  equipmentModel: '',
  equipmentSn: '',
  equipmentLocation: '',
  equipmentPurchasePrice: '',
  equipmentPurchaseDate: '',
  equipmentCumulativeMaintenanceCost: '',
  partName: '',
  partModel: '',
  partEstimatedCost: '50000.00',
  faultSymptoms: '',
  technicalAssessment: '',
  downtimeImpact: '',
  scenePhoto: '',
  q1_supplier: '',
  q1_partModel: '',
  q1_price: '',
  q1_leadTimeDays: '0',
  q1_warrantyMonths: '0',
  q1_isRecommended: '',
  q1_notes: '',
  q2_supplier: '',
  q2_partModel: '',
  q2_price: '',
  q2_leadTimeDays: '0',
  q2_warrantyMonths: '0',
  q2_isRecommended: '',
  q2_notes: '',
  q3_supplier: '',
  q3_partModel: '',
  q3_price: '',
  q3_leadTimeDays: '0',
  q3_warrantyMonths: '0',
  q3_isRecommended: '',
  q3_notes: '',
  q4_supplier: '',
  q4_partModel: '',
  q4_price: '',
  q4_leadTimeDays: '0',
  q4_warrantyMonths: '0',
  q4_isRecommended: '',
  q4_notes: '',
};

const FIELD_LABELS = buildFieldLabels(PART_REPLACEMENT_FIELDS);
const FIELD_GROUPS = buildFieldGroups(PART_REPLACEMENT_FIELDS);

/** 供应商报价子表元数据（通用详情/打印渲染）。 */
export const PART_REPLACEMENT_CHILD_TABLES = [
  {
    key: 'quotations' as const,
    title: '供应商报价比选',
    columns: [
      { key: 'supplier', label: '供应商', kind: 'text' as const },
      { key: 'partModel', label: '配件型号', kind: 'text' as const },
      { key: 'price', label: '报价（元）', kind: 'money' as const },
      { key: 'leadTimeDays', label: '货期（天）', kind: 'text' as const },
      { key: 'warrantyMonths', label: '质保（月）', kind: 'text' as const },
      { key: 'isRecommended', label: '推荐', kind: 'bool' as const },
      { key: 'notes', label: '备注', kind: 'text' as const },
    ],
  },
];

export const partReplacementDefinition: ApprovalTypeDefinition = {
  type: 'part_replacement',
  label: '高额配件更换',
  description: '高额配件更换/重大维修：故障现象、医工技术鉴定、供应商报价比选',
  createTitle: '发起高额配件更换申请',
  panelTitle: '高额配件更换与重大维修申请信息',
  fields: PART_REPLACEMENT_FIELDS,
  defaults: PART_REPLACEMENT_DEFAULTS,
  submitHint: '提交前需预估配件单价大于 0、故障现象不少于 5 字且技术鉴定不少于 10 字',
  print: {
    title: '大型医疗设备高额配件更换与重大维修审批表',
    subtitle: '大额零配件更换与重大维修',
    redHeader: 'MEDTECH OS · 医学装备管理委员会呈批件',
    footerNote: '本表由 MEDTECH OS v2 生成，审批凭证以系统流转时间线与签批记录为准。',
  },
  fieldLabels: FIELD_LABELS,
  fieldGroups: FIELD_GROUPS,
  childTables: PART_REPLACEMENT_CHILD_TABLES,
  toDetailFields(row) {
    return detailFieldsFromRow(PART_REPLACEMENT_FIELDS.filter((f) => !['title', 'department', 'urgency', 'summary'].includes(f.name)), row, ['scenePhoto']);
  },
  toListSummary(row, sensitive): ListSummaryView {
    const amount = formatMoneyNumber(row.partEstimatedCost);
    return {
      primary: String(row.equipmentName ?? ''),
      secondary: String(row.partName ?? ''),
      amount: sensitive ? amount : amount ? '¥ ****' : '',
      date: String(row.equipmentPurchaseDate ?? ''),
    };
  },
  buildGuardData(row): ApprovalGuardData {
    return {
      applicantId: String(row.applicantId ?? ''),
      amountCents: toCentsSafe(row.partEstimatedCost),
      justification: String(row.technicalAssessment ?? ''),
      extraOk: String(row.faultSymptoms ?? '').trim().length >= 5,
      comment: String(row.comment ?? ''),
    };
  },
};

export type { DetailFieldView };
