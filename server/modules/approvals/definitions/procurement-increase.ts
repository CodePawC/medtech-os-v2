/**
 * 采购增配（procurement_increase）声明式定义（S2-b 样板 + S3-c 6 类铺开；本目录豁免行数门禁）：
 * - 保留 v2 既有扁平字段与全部导出名（旧单测/集成/e2e 断言依赖），同时补充 v1 语义的论证扩展字段（借调历史/风险分析/AI 报告/预算池/同类存量/效益测算/场地/资质/关联单据/现场照片）；
 * - zod schema（API 嵌套 body 与 SSR 扁平表单共用同一组字段规则）+ 归一化函数（金额按“分”计算 total_amount）；
 * - 字段元数据（标签/类型/必填/选项/移动端 inputmode/分组/分步/脱敏/打印/拍照），供通用 renderer 渲染表单/详情/打印/移动卡片。
 * 全部字段落关系表：approval_applications + approval_procurement_increase_details，不回到 payload JSONB。
 */
import { z } from 'zod';
import type { ApprovalTypeDefinition, FieldMeta, ApprovalGuardData, FormFieldDef } from './shared.js';
import { COMMON_FIELDS, buildFieldGroups, buildFieldLabels, detailFieldsFromRow, toCentsSafe, formatMoneyNumber, parseMoneyToCents, formatCents, MAX_MONEY_CENTS } from './shared.js';

export const URGENCY_VALUES = ['normal', 'urgent', 'critical'] as const;
export type Urgency = (typeof URGENCY_VALUES)[number];

export const PROCUREMENT_METHOD_VALUES = ['competitive', 'single_source', 'framework', 'other'] as const;
export type ProcurementMethod = (typeof PROCUREMENT_METHOD_VALUES)[number];

export const ATTACHMENT_CATEGORIES = ['site_photo', 'quotation', 'justification', 'other'] as const;
export type AttachmentCategory = (typeof ATTACHMENT_CATEGORIES)[number];

export const ATTACHMENT_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

export const URGENCY_LABELS: Record<Urgency, string> = { normal: '普通', urgent: '加急', critical: '特急' };
export const PROCUREMENT_METHOD_LABELS: Record<ProcurementMethod, string> = {
  competitive: '竞争性采购（比价）',
  single_source: '单一来源',
  framework: '框架协议',
  other: '其他',
};
export const ATTACHMENT_CATEGORY_LABELS: Record<AttachmentCategory, string> = {
  site_photo: '现场照片',
  quotation: '报价单',
  justification: '论证材料',
  other: '其他附件',
};

export { parseMoneyToCents, formatCents, MAX_MONEY_CENTS };

const moneyStringSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((s) => /^\d{1,12}(\.\d{1,2})?$/.test(s), '金额格式不正确（最多 12 位整数、2 位小数）');

const optionalMoneyStringSchema = z
  .union([z.string(), z.number(), z.null()])
  .transform((v) => (v === null ? '' : String(v).trim()))
  .refine((s) => s === '' || /^\d{1,12}(\.\d{1,2})?$/.test(s), '金额格式不正确（最多 12 位整数、2 位小数）');

const dateStringSchema = z
  .string()
  .trim()
  .refine((s) => s === '' || (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))), '日期格式应为 YYYY-MM-DD');

const urgencySchema = z.enum(URGENCY_VALUES);
const methodSchema = z.enum(PROCUREMENT_METHOD_VALUES);

const applicationShape = {
  title: z.string().trim().min(2).max(200),
  department: z.string().trim().min(1).max(100),
  urgency: urgencySchema.default('normal'),
  summary: z.string().trim().max(4000).default(''),
};

/** 采购明细（v2 既有 17 字段 + S3-c v1 论证扩展字段；扩展字段全部可选带默认，兼容旧载荷）。 */
const detailsShape = {
  deviceName: z.string().trim().min(1).max(120),
  deviceCategory: z.string().trim().min(1).max(64),
  deviceModel: z.string().trim().max(120).default(''),
  quantity: z.coerce.number().int().min(1).max(10000),
  unitPrice: moneyStringSchema,
  budgetAmount: moneyStringSchema,
  budgetSource: z.string().trim().min(1).max(120),
  supplierName: z.string().trim().min(1).max(200),
  supplierPhone: z.string().trim().max(40).default(''),
  procurementMethod: methodSchema.default('competitive'),
  comparisonCount: z.coerce.number().int().min(1).max(20).default(1),
  comparisonSummary: z.string().trim().max(2000).default(''),
  justification: z.string().trim().max(4000).default(''),
  expectedBenefit: z.string().trim().max(2000).default(''),
  expectedDeliveryAt: dateStringSchema.default(''),
  contactName: z.string().trim().max(100).default(''),
  contactPhone: z.string().trim().max(40).default(''),
  // ---- S3-c v1 论证扩展字段（可选；对应 0006 采购表扩展列） ----
  targetEquipmentName: z.string().trim().max(120).default(''),
  targetModel: z.string().trim().max(120).default(''),
  targetCount: z.coerce.number().int().min(1).max(10000).default(1),
  estimatedBudget: optionalMoneyStringSchema.default(''),
  clinicalNecessityReason: z.string().trim().max(4000).default(''),
  borrowingHistorySummary: z.string().trim().max(4000).default(''),
  clinicalRiskAnalysis: z.string().trim().max(4000).default(''),
  aiRecommendationReport: z.string().trim().max(8000).default(''),
  budgetPoolId: z.string().trim().max(64).default(''),
  budgetPoolName: z.string().trim().max(200).default(''),
  budgetAvailableSnapshot: optionalMoneyStringSchema.default(''),
  sameCategoryStockCount: z.union([z.coerce.number().int().min(0).max(100000), z.literal('')]).optional(),
  sameCategoryAvgUtilization: z.union([z.coerce.number().min(0).max(100), z.literal('')]).optional(),
  expectedMonthlyExams: z.coerce.number().int().min(0).max(10000000).default(180),
  expectedUnitFee: optionalMoneyStringSchema.default('180.00'),
  estimatedPaybackMonths: z.union([z.coerce.number().min(0).max(99999), z.literal('')]).optional(),
  sitePreparationStatus: z.string().trim().max(2000).default(''),
  staffQualificationStatus: z.string().trim().max(2000).default(''),
  sourceReplacementDemandId: z.string().trim().max(64).default(''),
  sourceScrapOrderId: z.string().trim().max(64).default(''),
  linkedScrapOrderId: z.string().trim().max(64).default(''),
  scenePhoto: z.string().trim().max(255).default(''),
};

/** API 明细（嵌套 details 对象）。 */
export const procurementIncreaseDetailsSchema = z.object(detailsShape).strict();
export type ProcurementIncreaseDetailsValues = z.infer<typeof procurementIncreaseDetailsSchema>;

/** API 公共字段。 */
export const procurementIncreaseFieldsSchema = z
  .object({ ...applicationShape, details: procurementIncreaseDetailsSchema })
  .strict();
export type ProcurementIncreaseFieldsValues = z.infer<typeof procurementIncreaseFieldsSchema>;

/** API 创建 body：submit=true 时同事务创建并提交。 */
export const createApplicationBodySchema = z
  .object({ ...applicationShape, details: procurementIncreaseDetailsSchema, submit: z.boolean().default(false) })
  .strict();
export type CreateApplicationBody = z.infer<typeof createApplicationBodySchema>;

/** API 更新草稿 body：必须携带 expectedVersion 乐观锁。 */
export const updateApplicationBodySchema = z
  .object({ expectedVersion: z.number().int().min(1), ...applicationShape, details: procurementIncreaseDetailsSchema })
  .strict();
export type UpdateApplicationBody = z.infer<typeof updateApplicationBodySchema>;

/** SSR 扁平表单 schema（application/x-www-form-urlencoded 全部为字符串；编辑模式携带隐藏域 expectedVersion）。 */
export const procurementIncreaseFormSchema = z
  .object({
    ...applicationShape,
    ...detailsShape,
    intent: z.enum(['draft', 'submit']).default('draft'),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ProcurementIncreaseFormValues = z.infer<typeof procurementIncreaseFormSchema>;

export interface ProcurementIncreaseDetailsInput {
  readonly deviceName: string;
  readonly deviceCategory: string;
  readonly deviceModel: string;
  readonly quantity: number;
  readonly unitPrice: string;
  readonly totalAmount: string;
  readonly budgetAmount: string;
  readonly budgetSource: string;
  readonly supplierName: string;
  readonly supplierPhone: string;
  readonly procurementMethod: ProcurementMethod;
  readonly comparisonCount: number;
  readonly comparisonSummary: string;
  readonly justification: string;
  readonly expectedBenefit: string;
  /** YYYY-MM-DD 或 null */
  readonly expectedDeliveryAt: string | null;
  readonly contactName: string;
  readonly contactPhone: string;
  // ---- S3-c 扩展字段 ----
  readonly targetEquipmentName: string;
  readonly targetModel: string;
  readonly targetCount: number;
  readonly estimatedBudget: string;
  readonly clinicalNecessityReason: string;
  readonly borrowingHistorySummary: string;
  readonly clinicalRiskAnalysis: string;
  readonly aiRecommendationReport: string;
  readonly budgetPoolId: string;
  readonly budgetPoolName: string;
  readonly budgetAvailableSnapshot: string | null;
  readonly sameCategoryStockCount: number | null;
  readonly sameCategoryAvgUtilization: string | null;
  readonly expectedMonthlyExams: number;
  readonly expectedUnitFee: string;
  readonly estimatedPaybackMonths: string | null;
  readonly sitePreparationStatus: string;
  readonly staffQualificationStatus: string;
  readonly sourceReplacementDemandId: string;
  readonly sourceScrapOrderId: string;
  readonly linkedScrapOrderId: string;
  readonly scenePhoto: string;
}

export interface ProcurementIncreaseInput {
  readonly title: string;
  readonly department: string;
  readonly urgency: Urgency;
  readonly summary: string;
  readonly details: ProcurementIncreaseDetailsInput;
}

export interface NormalizedApplication {
  readonly input: ProcurementIncreaseInput;
  readonly totalAmountCents: number;
  readonly unitPriceCents: number;
  readonly budgetAmountCents: number;
}

export type RawFields = {
  title: string;
  department: string;
  urgency: Urgency;
  summary: string;
  details: ProcurementIncreaseDetailsValues | RawProcurementDetails;
};

/** 旧调用方/单测只传 17 个既有字段时的兼容类型（扩展字段均有默认，由 zod 补齐）。 */
type RawProcurementDetails = Pick<
  ProcurementIncreaseDetailsValues,
  | 'deviceName'
  | 'deviceCategory'
  | 'deviceModel'
  | 'quantity'
  | 'unitPrice'
  | 'budgetAmount'
  | 'budgetSource'
  | 'supplierName'
  | 'supplierPhone'
  | 'procurementMethod'
  | 'comparisonCount'
  | 'comparisonSummary'
  | 'justification'
  | 'expectedBenefit'
  | 'expectedDeliveryAt'
  | 'contactName'
  | 'contactPhone'
> & { readonly [key: string]: unknown };

/** 归一化：校验金额范围、计算 total_amount = unit_price × quantity（分整数运算），输出 NUMERIC 字符串。 */
export function normalizeProcurementIncrease(raw: RawFields): NormalizedApplication {
  const parsed = procurementIncreaseDetailsSchema.parse(raw.details);
  const d = parsed;
  const unitPriceCents = parseMoneyToCents(d.unitPrice, '单价');
  const budgetAmountCents = parseMoneyToCents(d.budgetAmount, '预算金额');
  const totalAmountCents = unitPriceCents * d.quantity;
  if (!Number.isSafeInteger(totalAmountCents) || totalAmountCents > MAX_MONEY_CENTS) {
    throw new Error('总金额超出允许范围（NUMERIC(14,2)）');
  }
  const details: ProcurementIncreaseDetailsInput = {
    deviceName: d.deviceName,
    deviceCategory: d.deviceCategory,
    deviceModel: d.deviceModel,
    quantity: d.quantity,
    unitPrice: formatCents(unitPriceCents),
    totalAmount: formatCents(totalAmountCents),
    budgetAmount: formatCents(budgetAmountCents),
    budgetSource: d.budgetSource,
    supplierName: d.supplierName,
    supplierPhone: d.supplierPhone,
    procurementMethod: d.procurementMethod,
    comparisonCount: d.comparisonCount,
    comparisonSummary: d.comparisonSummary,
    justification: d.justification,
    expectedBenefit: d.expectedBenefit,
    expectedDeliveryAt: d.expectedDeliveryAt === '' ? null : d.expectedDeliveryAt,
    contactName: d.contactName,
    contactPhone: d.contactPhone,
    targetEquipmentName: d.targetEquipmentName,
    targetModel: d.targetModel,
    targetCount: d.targetCount,
    estimatedBudget: d.estimatedBudget === '' ? '' : formatCents(parseMoneyToCents(d.estimatedBudget, '预估资金预算')),
    clinicalNecessityReason: d.clinicalNecessityReason,
    borrowingHistorySummary: d.borrowingHistorySummary,
    clinicalRiskAnalysis: d.clinicalRiskAnalysis,
    aiRecommendationReport: d.aiRecommendationReport,
    budgetPoolId: d.budgetPoolId,
    budgetPoolName: d.budgetPoolName,
    budgetAvailableSnapshot: d.budgetAvailableSnapshot === '' ? null : formatCents(parseMoneyToCents(d.budgetAvailableSnapshot, '预算池可用额度')),
    sameCategoryStockCount: typeof d.sameCategoryStockCount === 'number' ? d.sameCategoryStockCount : null,
    sameCategoryAvgUtilization: typeof d.sameCategoryAvgUtilization === 'number' ? d.sameCategoryAvgUtilization.toFixed(2) : null,
    expectedMonthlyExams: d.expectedMonthlyExams,
    expectedUnitFee: d.expectedUnitFee === '' ? '0.00' : formatCents(parseMoneyToCents(d.expectedUnitFee, '预计单次收费')),
    estimatedPaybackMonths: typeof d.estimatedPaybackMonths === 'number' ? d.estimatedPaybackMonths.toFixed(1) : null,
    sitePreparationStatus: d.sitePreparationStatus,
    staffQualificationStatus: d.staffQualificationStatus,
    sourceReplacementDemandId: d.sourceReplacementDemandId,
    sourceScrapOrderId: d.sourceScrapOrderId,
    linkedScrapOrderId: d.linkedScrapOrderId,
    scenePhoto: d.scenePhoto,
  };
  return {
    input: { title: raw.title, department: raw.department, urgency: raw.urgency, summary: raw.summary, details },
    totalAmountCents,
    unitPriceCents,
    budgetAmountCents,
  };
}

const optionList = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  values.map((v) => ({ value: v, label: labels[v] }));

export const URGENCY_OPTIONS = optionList(URGENCY_VALUES, URGENCY_LABELS);
export const PROCUREMENT_METHOD_OPTIONS = optionList(PROCUREMENT_METHOD_VALUES, PROCUREMENT_METHOD_LABELS);
export const DEVICE_CATEGORY_OPTIONS = [
  { value: 'imaging', label: '影像设备' },
  { value: 'life_support', label: '生命支持设备' },
  { value: 'lab', label: '检验设备' },
  { value: 'treatment', label: '治疗设备' },
  { value: 'other', label: '其他设备' },
] as const;

/** 表单字段元数据（顺序即渲染顺序；通用 renderer 逐项渲染，模板不做业务判断）。 */
export const PROCUREMENT_INCREASE_FIELDS: readonly FormFieldDef[] = [
  { name: 'title', label: '申请标题', type: 'text', required: true, maxLength: 200, placeholder: '如：影像科 DR 球管增配' },
  { name: 'department', label: '申请科室', type: 'text', required: true, maxLength: 100 },
  { name: 'urgency', label: '紧急程度', type: 'select', required: true, options: URGENCY_OPTIONS },
  { name: 'summary', label: '申请摘要', type: 'textarea', required: false, maxLength: 4000, hint: '简要说明增配背景与用途' },
  { name: 'deviceName', label: '设备名称', type: 'text', required: true, maxLength: 120 },
  { name: 'deviceCategory', label: '设备分类', type: 'select', required: true, options: DEVICE_CATEGORY_OPTIONS },
  { name: 'deviceModel', label: '规格型号', type: 'text', required: false, maxLength: 120 },
  { name: 'quantity', label: '数量', type: 'number', required: true, min: 1, max: 10000, inputMode: 'numeric' },
  { name: 'unitPrice', label: '单价（元）', type: 'money', required: true, inputMode: 'decimal', placeholder: '0.00', hint: '最多两位小数；总金额由系统按 单价 × 数量 计算' },
  { name: 'budgetAmount', label: '预算金额（元）', type: 'money', required: true, inputMode: 'decimal', placeholder: '0.00' },
  { name: 'budgetSource', label: '预算来源', type: 'text', required: true, maxLength: 120, placeholder: '如：2026 年设备更新专项' },
  { name: 'supplierName', label: '供应商名称', type: 'text', required: true, maxLength: 200 },
  { name: 'supplierPhone', label: '供应商电话', type: 'tel', required: false, maxLength: 40, inputMode: 'tel' },
  { name: 'procurementMethod', label: '采购方式', type: 'select', required: true, options: PROCUREMENT_METHOD_OPTIONS },
  { name: 'comparisonCount', label: '比价家数', type: 'number', required: true, min: 1, max: 20, inputMode: 'numeric' },
  { name: 'comparisonSummary', label: '比价情况说明', type: 'textarea', required: false, maxLength: 2000 },
  { name: 'justification', label: '论证说明', type: 'textarea', required: false, maxLength: 4000, hint: '提交审批前需不少于 10 字（草稿可暂不填写）' },
  { name: 'expectedBenefit', label: '预期效益', type: 'textarea', required: false, maxLength: 2000 },
  { name: 'expectedDeliveryAt', label: '期望到货日期', type: 'date', required: false },
  { name: 'contactName', label: '联系人', type: 'text', required: false, maxLength: 100 },
  { name: 'contactPhone', label: '联系电话', type: 'tel', required: false, maxLength: 40, inputMode: 'tel' },
];

export const PROCUREMENT_INCREASE_DEFAULTS: Record<string, string> = {
  title: '',
  department: '',
  urgency: 'normal',
  summary: '',
  deviceName: '',
  deviceCategory: 'imaging',
  deviceModel: '',
  quantity: '1',
  unitPrice: '',
  budgetAmount: '',
  budgetSource: '',
  supplierName: '',
  supplierPhone: '',
  procurementMethod: 'competitive',
  comparisonCount: '1',
  comparisonSummary: '',
  justification: '',
  expectedBenefit: '',
  expectedDeliveryAt: '',
  contactName: '',
  contactPhone: '',
  // S3-c v1 扩展字段默认值
  targetEquipmentName: '',
  targetModel: '',
  targetCount: '1',
  estimatedBudget: '98000.00',
  clinicalNecessityReason: '',
  borrowingHistorySummary: '',
  clinicalRiskAnalysis: '',
  aiRecommendationReport: '',
  budgetPoolId: '',
  budgetPoolName: '',
  budgetAvailableSnapshot: '',
  sameCategoryStockCount: '',
  sameCategoryAvgUtilization: '',
  expectedMonthlyExams: '180',
  expectedUnitFee: '180.00',
  estimatedPaybackMonths: '',
  sitePreparationStatus: '现有诊室/机房空间、电源及接地条件满足安装要求',
  staffQualificationStatus: '科室已有持证/熟练操作医护骨干 3 名以上',
  sourceReplacementDemandId: '',
  sourceScrapOrderId: '',
  linkedScrapOrderId: '',
  scenePhoto: '',
};

/** 采购增配扩展字段元数据（S3-c：v1 论证扩展；供详情/打印/表单分组使用）。 */
const PROCUREMENT_EXTRA_FIELDS: readonly FieldMeta[] = [
  { name: 'targetEquipmentName', label: '拟购设备品类', type: 'text', required: false, maxLength: 120, placeholder: '如：危重症转运呼吸机', group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'targetModel', label: '推荐规格型号', type: 'text', required: false, maxLength: 120, placeholder: '如：迈瑞 SV300 Pro', group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'targetCount', label: '拟购数量', type: 'number', required: false, min: 1, max: 10000, inputMode: 'numeric', group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'estimatedBudget', label: '预估资金预算（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'budgetPoolId', label: '预算池编号', type: 'text', required: false, maxLength: 64, group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'budgetPoolName', label: '预算池名称', type: 'text', required: false, maxLength: 200, group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'budgetAvailableSnapshot', label: '预算池可用额度（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'sameCategoryStockCount', label: '同类设备存量（台）', type: 'number', required: false, min: 0, max: 100000, inputMode: 'numeric', group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'sameCategoryAvgUtilization', label: '同类设备平均使用率（%）', type: 'number', required: false, min: 0, max: 100, inputMode: 'decimal', group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'expectedMonthlyExams', label: '预计月检查/治疗人次', type: 'number', required: false, min: 0, max: 10000000, inputMode: 'numeric', group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'expectedUnitFee', label: '预计单次收费（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'estimatedPaybackMonths', label: '预计回收期（月）', type: 'number', required: false, min: 0, max: 99999, inputMode: 'decimal', group: '拟申购装备规格与资金预算', stepNo: 2 },
  { name: 'clinicalNecessityReason', label: '临床需求与借调超期依据', type: 'textarea', required: false, maxLength: 4000, placeholder: '详细说明科室患者量、病床周转率以及近月从应急库借调的频次与天数...', group: '临床论证与风险评估', stepNo: 2 },
  { name: 'borrowingHistorySummary', label: '应急借调历史摘要', type: 'textarea', required: false, maxLength: 4000, group: '临床论证与风险评估', stepNo: 2 },
  { name: 'clinicalRiskAnalysis', label: '临床风险分析', type: 'textarea', required: false, maxLength: 4000, group: '临床论证与风险评估', stepNo: 2 },
  { name: 'aiRecommendationReport', label: 'AI 推荐论证报告', type: 'textarea', required: false, maxLength: 8000, group: '临床论证与风险评估', stepNo: 2 },
  { name: 'sitePreparationStatus', label: '场地与安装条件', type: 'textarea', required: false, maxLength: 2000, group: '实施保障与关联单据', stepNo: 3 },
  { name: 'staffQualificationStatus', label: '人员资质准备', type: 'textarea', required: false, maxLength: 2000, group: '实施保障与关联单据', stepNo: 3 },
  { name: 'sourceReplacementDemandId', label: '来源配件更换需求单号', type: 'text', required: false, maxLength: 64, group: '实施保障与关联单据', stepNo: 3 },
  { name: 'sourceScrapOrderId', label: '来源报废单号', type: 'text', required: false, maxLength: 64, group: '实施保障与关联单据', stepNo: 3 },
  { name: 'linkedScrapOrderId', label: '关联报废单号', type: 'text', required: false, maxLength: 64, group: '实施保障与关联单据', stepNo: 3 },
  { name: 'scenePhoto', label: '现场照片（拍照上传）', type: 'image', required: false, maxLength: 255, capture: true, group: '实施保障与关联单据', stepNo: 3, hint: '手机端可直接拍照；当前为占位字段（附件对象存储由通用 attachments 模块承接，不在本模块范围）' },
];

/** 通用 renderer 字段元数据（公共 4 + 既有 17 + S3-c 扩展；采购保持 21 项旧顺序在前，新字段追加在后）。 */
export const PROCUREMENT_INCREASE_FIELD_META: readonly FieldMeta[] = [
  ...COMMON_FIELDS,
  ...PROCUREMENT_INCREASE_FIELDS.slice(4).map((f, i): FieldMeta => ({
    ...f,
    group: i < 4 ? '设备与预算' : i < 10 ? '供应商与比价' : '论证与实施',
    stepNo: i < 4 ? 2 : 3,
    sensitive: f.type === 'money' || f.name === 'supplierPhone' || f.name === 'contactPhone',
    printable: true,
  })),
  ...PROCUREMENT_EXTRA_FIELDS,
];

const FIELD_LABELS = buildFieldLabels(PROCUREMENT_INCREASE_FIELD_META);
const FIELD_GROUPS = buildFieldGroups(PROCUREMENT_INCREASE_FIELD_META);

export const procurementIncreaseDefinition: ApprovalTypeDefinition = {
  type: 'procurement_increase',
  label: '采购增配',
  description: '临床设备增配/采购论证：预算、比价、临床需求与效益测算',
  createTitle: '发起采购增配申请',
  panelTitle: '采购增配申请信息',
  fields: PROCUREMENT_INCREASE_FIELD_META,
  defaults: PROCUREMENT_INCREASE_DEFAULTS,
  submitHint: '提交前需单价大于 0 且论证说明不少于 10 字',
  print: {
    title: '医疗设备新增配置可行性论证呈报审批表',
    subtitle: '学科建设与设备增配论证',
    redHeader: 'MEDTECH OS · 医学装备管理委员会呈批件',
    footerNote: '本表由 MEDTECH OS v2 生成，审批凭证以系统流转时间线与签批记录为准。',
  },
  fieldLabels: FIELD_LABELS,
  fieldGroups: FIELD_GROUPS,
  toDetailFields(row) {
    return detailFieldsFromRow(PROCUREMENT_INCREASE_FIELD_META.filter((f) => f.name !== 'title' && f.name !== 'department' && f.name !== 'urgency' && f.name !== 'summary'), row, ['scenePhoto']);
  },
  computedDetailFields(row) {
    const raw = row.totalAmount;
    const value = raw === null || raw === undefined ? '' : String(raw);
    return [{ label: '总金额（元）', value: value === '' ? '—' : value, group: '设备与预算', sensitive: true, empty: value === '', format: 'money' as const }];
  },
  toListSummary(row, sensitive) {
    const amount = formatMoneyNumber(row.estimatedBudget) || formatMoneyNumber(row.budgetAmount) || formatMoneyNumber(row.totalAmount);
    return {
      primary: String(row.targetEquipmentName || row.deviceName || ''),
      secondary: String(row.supplierName || ''),
      amount: sensitive ? amount : amount ? '¥ ****' : '',
      date: String(row.expectedDeliveryAt ?? ''),
    };
  },
  buildGuardData(row): ApprovalGuardData {
    return {
      applicantId: String(row.applicantId ?? ''),
      amountCents: toCentsSafe(row.unitPrice),
      justification: String(row.justification ?? ''),
      extraOk: true,
      comment: String(row.comment ?? ''),
    };
  },
};
