/**
 * 采购增配（procurement_increase）声明式表单定义（S2-b 样板类型；本文件豁免行数门禁）：
 * - zod schema（API 嵌套 body 与 SSR 扁平表单共用同一组字段规则）+ 归一化函数（金额按“分”计算 total_amount）；
 * - 字段元数据（标签/类型/必填/选项/移动端 inputmode），供通用 renderer 渲染表单与详情展示。
 * 全部字段落关系表：approval_applications + approval_procurement_increase_details，不回到 payload JSONB。
 */
import { z } from 'zod';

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

export const MAX_MONEY_CENTS = 99_999_999_999_999; // NUMERIC(14,2) 上限 999999999999.99

/** 金额字符串/数字 → 分（拒绝超过 2 位小数与超范围值；整数运算避免浮点误差）。 */
export function parseMoneyToCents(raw: string | number, label = '金额'): number {
  const s = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) {
    throw new Error(`${label}格式不正确（最多 12 位整数、2 位小数）`);
  }
  const [intPart = '0', fracPart = ''] = s.split('.');
  const cents = Number(intPart) * 100 + Number(`${fracPart}00`.slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents > MAX_MONEY_CENTS) throw new Error(`${label}超出允许范围`);
  return cents;
}

/** 分 → 两位小数字符串（NUMERIC(14,2) 入参）。 */
export function formatCents(cents: number): string {
  const whole = Math.floor(cents / 100);
  const frac = cents % 100;
  return `${whole}.${String(frac).padStart(2, '0')}`;
}

const moneyStringSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((s) => /^\d{1,12}(\.\d{1,2})?$/.test(s), '金额格式不正确（最多 12 位整数、2 位小数）');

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

type RawFields = {
  title: string;
  department: string;
  urgency: Urgency;
  summary: string;
  details: ProcurementIncreaseDetailsValues;
};

/** 归一化：校验金额范围、计算 total_amount = unit_price × quantity（分整数运算），输出 NUMERIC 字符串。 */
export function normalizeProcurementIncrease(raw: RawFields): NormalizedApplication {
  const d = raw.details;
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
  };
  return {
    input: { title: raw.title, department: raw.department, urgency: raw.urgency, summary: raw.summary, details },
    totalAmountCents,
    unitPriceCents,
    budgetAmountCents,
  };
}

export interface FormFieldDef {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'textarea' | 'number' | 'money' | 'select' | 'date' | 'tel';
  readonly required: boolean;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly placeholder?: string;
  readonly hint?: string;
  readonly inputMode?: 'text' | 'decimal' | 'numeric' | 'tel';
  readonly maxLength?: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: string;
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
};
