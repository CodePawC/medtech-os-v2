/**
 * 审批 6 类定义注册表与通用表单/API 适配（S3-c；本目录豁免行数门禁）：
 * - APPROVAL_TYPE_DEFINITIONS：6 类声明式定义统一注册（类型 → 定义）；
 * - createApprovalBodySchema / updateApprovalBodySchema：按 type 判别的 API body（缺省 type 兼容采购增配旧载荷）；
 * - formSchemaFor / formToBody / formGroupsFor：SSR 扁平表单 → 嵌套 details 的通用转换（6 类共用 renderer）；
 * - normalizeApproval：按 type 分发到各类型 normalize 函数（金额按分运算、可空列归一化）。
 */
import { z } from 'zod';
import {
  APPROVAL_TYPES,
  APPROVAL_TYPE_LABELS,
  APPROVAL_TYPE_SHORT_LABELS,
  type ApprovalType,
  type ApprovalTypeDefinition,
  type FieldMeta,
  type Urgency,
} from './shared.js';
import {
  procurementIncreaseDefinition,
  createApplicationBodySchema,
  updateApplicationBodySchema,
  procurementIncreaseFormSchema,
  normalizeProcurementIncrease,
  type ProcurementIncreaseDetailsValues,
} from './procurement-increase.js';
import {
  partReplacementDefinition,
  createPartReplacementBodySchema,
  updatePartReplacementBodySchema,
  partReplacementFormSchema,
  normalizePartReplacement,
  type PartReplacementDetailsValues,
} from './part-replacement.js';
import {
  scrapDisposalDefinition,
  createScrapDisposalBodySchema,
  updateScrapDisposalBodySchema,
  scrapDisposalFormSchema,
  normalizeScrapDisposal,
  type ScrapDisposalDetailsValues,
} from './scrap-disposal.js';
import {
  loanExtensionDefinition,
  createLoanExtensionBodySchema,
  updateLoanExtensionBodySchema,
  loanExtensionFormSchema,
  normalizeLoanExtension,
  type LoanExtensionDetailsValues,
} from './loan-extension.js';
import {
  overdueFilingDefinition,
  createOverdueFilingBodySchema,
  updateOverdueFilingBodySchema,
  overdueFilingFormSchema,
  normalizeOverdueFiling,
  parsePartsText,
  type OverdueFilingDetailsValues,
} from './overdue-filing.js';
import {
  returnFactoryRepairDefinition,
  createReturnFactoryRepairBodySchema,
  updateReturnFactoryRepairBodySchema,
  returnFactoryRepairFormSchema,
  normalizeReturnFactoryRepair,
  type ReturnFactoryRepairDetailsValues,
} from './return-factory-repair.js';

export const APPROVAL_TYPE_DEFINITIONS: Record<ApprovalType, ApprovalTypeDefinition> = {
  procurement_increase: procurementIncreaseDefinition,
  part_replacement: partReplacementDefinition,
  scrap_disposal: scrapDisposalDefinition,
  loan_extension: loanExtensionDefinition,
  overdue_filing: overdueFilingDefinition,
  return_factory_repair: returnFactoryRepairDefinition,
};

export function isApprovalType(value: string): value is ApprovalType {
  return (APPROVAL_TYPES as readonly string[]).includes(value);
}

export function getApprovalDefinition(type: string): ApprovalTypeDefinition | undefined {
  return isApprovalType(type) ? APPROVAL_TYPE_DEFINITIONS[type] : undefined;
}

export function requireApprovalDefinition(type: string): ApprovalTypeDefinition {
  const def = getApprovalDefinition(type);
  if (!def) throw new Error(`未知审批类型：${type}`);
  return def;
}

export const APPROVAL_TYPE_OPTIONS: readonly { readonly value: ApprovalType; readonly label: string }[] = APPROVAL_TYPES.map((t) => ({
  value: t,
  label: APPROVAL_TYPE_LABELS[t],
}));

export const APPROVAL_TYPE_SHORT_OPTIONS: readonly { readonly value: ApprovalType; readonly label: string }[] = APPROVAL_TYPES.map((t) => ({
  value: t,
  label: APPROVAL_TYPE_SHORT_LABELS[t],
}));

// ---- API body：按 type 判别的联合（缺省 type 视为 procurement_increase，兼容旧载荷） ----

function addDefaultType(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== undefined) return raw;
  return { ...obj, type: 'procurement_increase' };
}

const createUnion = z.discriminatedUnion('type', [
  createApplicationBodySchema.extend({ type: z.literal('procurement_increase') }),
  createPartReplacementBodySchema.extend({ type: z.literal('part_replacement') }),
  createScrapDisposalBodySchema.extend({ type: z.literal('scrap_disposal') }),
  createLoanExtensionBodySchema.extend({ type: z.literal('loan_extension') }),
  createOverdueFilingBodySchema.extend({ type: z.literal('overdue_filing') }),
  createReturnFactoryRepairBodySchema.extend({ type: z.literal('return_factory_repair') }),
]);

const updateUnion = z.discriminatedUnion('type', [
  updateApplicationBodySchema.extend({ type: z.literal('procurement_increase') }),
  updatePartReplacementBodySchema.extend({ type: z.literal('part_replacement') }),
  updateScrapDisposalBodySchema.extend({ type: z.literal('scrap_disposal') }),
  updateLoanExtensionBodySchema.extend({ type: z.literal('loan_extension') }),
  updateOverdueFilingBodySchema.extend({ type: z.literal('overdue_filing') }),
  updateReturnFactoryRepairBodySchema.extend({ type: z.literal('return_factory_repair') }),
]);

export const createApprovalBodySchema = z.preprocess(addDefaultType, createUnion);
export type CreateApprovalBody = z.infer<typeof createApprovalBodySchema>;

export const updateApprovalBodySchema = z.preprocess(addDefaultType, updateUnion);
export type UpdateApprovalBody = z.infer<typeof updateApprovalBodySchema>;

// ---- SSR 扁平表单 schema（按 type 分发） ----

const FORM_SCHEMAS: Record<ApprovalType, z.ZodTypeAny> = {
  procurement_increase: procurementIncreaseFormSchema,
  part_replacement: partReplacementFormSchema,
  scrap_disposal: scrapDisposalFormSchema,
  loan_extension: loanExtensionFormSchema,
  overdue_filing: overdueFilingFormSchema,
  return_factory_repair: returnFactoryRepairFormSchema,
};

export function formSchemaFor(type: ApprovalType): z.ZodTypeAny {
  return FORM_SCHEMAS[type];
}

// ---- 归一化分发 ----

export interface NormalizedApprovalInput {
  readonly type: ApprovalType;
  readonly title: string;
  readonly department: string;
  readonly urgency: Urgency;
  readonly summary: string;
  readonly details: Record<string, unknown>;
}

export function normalizeApproval(
  type: ApprovalType,
  raw: { title: string; department: string; urgency: Urgency; summary: string; details: unknown },
): NormalizedApprovalInput {
  const base = { title: raw.title, department: raw.department, urgency: raw.urgency, summary: raw.summary };
  if (type === 'procurement_increase') {
    const out = normalizeProcurementIncrease({ ...base, details: raw.details as ProcurementIncreaseDetailsValues });
    return { type, ...out.input, details: out.input.details as unknown as Record<string, unknown> };
  }
  if (type === 'part_replacement') {
    const out = normalizePartReplacement({ ...base, details: raw.details as PartReplacementDetailsValues });
    return { type, ...out.input, details: out.input.details as unknown as Record<string, unknown> };
  }
  if (type === 'scrap_disposal') {
    const out = normalizeScrapDisposal({ ...base, details: raw.details as ScrapDisposalDetailsValues });
    return { type, ...out.input, details: out.input.details as unknown as Record<string, unknown> };
  }
  if (type === 'loan_extension') {
    const out = normalizeLoanExtension({ ...base, details: raw.details as LoanExtensionDetailsValues });
    return { type, ...out.input, details: out.input.details as unknown as Record<string, unknown> };
  }
  if (type === 'overdue_filing') {
    const out = normalizeOverdueFiling({ ...base, details: raw.details as OverdueFilingDetailsValues });
    return { type, ...out.input, details: out.input.details as unknown as Record<string, unknown> };
  }
  const out = normalizeReturnFactoryRepair({ ...base, details: raw.details as ReturnFactoryRepairDetailsValues });
  return { type, ...out.input, details: out.input.details as unknown as Record<string, unknown> };
}

// ---- 表单分组 / 扁平 → 嵌套 details ----

export interface FormGroupView {
  readonly title: string;
  readonly fields: readonly FieldMeta[];
}

export function groupFields(fields: readonly FieldMeta[]): FormGroupView[] {
  const out: { title: string; fields: FieldMeta[] }[] = [];
  const index = new Map<string, FieldMeta[]>();
  for (const f of fields) {
    const title = f.group && f.group.trim() !== '' ? f.group : '申请信息';
    let arr = index.get(title);
    if (!arr) {
      arr = [];
      index.set(title, arr);
      out.push({ title, fields: arr });
    }
    arr.push(f);
  }
  return out;
}

function quotationGroupFields(i: number): readonly FieldMeta[] {
  return [
    { name: `q${i}_supplier`, label: '供应商名称', type: 'text', required: false, maxLength: 200, placeholder: '留空则跳过该报价行' },
    { name: `q${i}_partModel`, label: '配件型号', type: 'text', required: false, maxLength: 200 },
    { name: `q${i}_price`, label: '报价（元）', type: 'money', required: false, inputMode: 'decimal', placeholder: '0.00' },
    { name: `q${i}_leadTimeDays`, label: '货期（天）', type: 'number', required: false, min: 0, max: 3650, inputMode: 'numeric' },
    { name: `q${i}_warrantyMonths`, label: '质保（月）', type: 'number', required: false, min: 0, max: 120, inputMode: 'numeric' },
    {
      name: `q${i}_isRecommended`,
      label: '是否推荐',
      type: 'select',
      required: false,
      options: [
        { value: '', label: '否' },
        { value: 'true', label: '推荐' },
      ],
    },
    { name: `q${i}_notes`, label: '备注', type: 'text', required: false, maxLength: 1000 },
  ];
}

/** 通用 renderer 的表单分组（采购等类型按字段自带 group 分组；配件更换追加 4 组选填报价子表）。 */
export function formGroupsFor(type: ApprovalType): FormGroupView[] {
  const def = APPROVAL_TYPE_DEFINITIONS[type];
  const groups = groupFields(def.fields);
  if (type === 'part_replacement') {
    for (let i = 1; i <= 4; i += 1) {
      groups.push({ title: `供应商报价比选 · 报价 ${i}（选填）`, fields: quotationGroupFields(i) });
    }
  }
  return groups;
}

export interface ApprovalFormBody {
  readonly type: ApprovalType;
  readonly title: string;
  readonly department: string;
  readonly urgency: Urgency;
  readonly summary: string;
  readonly details: Record<string, unknown>;
}

/** SSR 扁平表单（已通过 formSchemaFor(type) 校验）→ API 嵌套 body（details 仍由 normalizeApproval 统一归一化）。 */
export function formToBody(type: ApprovalType, form: Record<string, unknown>): ApprovalFormBody {
  const def = APPROVAL_TYPE_DEFINITIONS[type];
  const details: Record<string, unknown> = {};
  for (const f of def.fields) {
    if (f.name === 'title' || f.name === 'department' || f.name === 'urgency' || f.name === 'summary') continue;
    if (f.name === 'partsReplacedText') {
      details.partsReplaced = parsePartsText(String(form.partsReplacedText ?? ''));
      continue;
    }
    details[f.name] = form[f.name] ?? '';
  }
  if (type === 'part_replacement') {
    const quotations: Record<string, unknown>[] = [];
    for (let i = 1; i <= 4; i += 1) {
      const supplier = String(form[`q${i}_supplier`] ?? '').trim();
      if (!supplier) continue;
      const price = String(form[`q${i}_price`] ?? '').trim();
      quotations.push({
        supplier,
        partModel: String(form[`q${i}_partModel`] ?? ''),
        price: price === '' ? '0.00' : price,
        leadTimeDays: form[`q${i}_leadTimeDays`] ?? 0,
        warrantyMonths: form[`q${i}_warrantyMonths`] ?? 0,
        isRecommended: String(form[`q${i}_isRecommended`] ?? '') === 'true',
        notes: String(form[`q${i}_notes`] ?? ''),
      });
    }
    details.quotations = quotations;
  }
  return {
    type,
    title: String(form.title ?? ''),
    department: String(form.department ?? ''),
    urgency: String(form.urgency ?? 'normal') as Urgency,
    summary: String(form.summary ?? ''),
    details,
  };
}

export {
  APPROVAL_TYPES,
  APPROVAL_TYPE_LABELS,
  APPROVAL_TYPE_SHORT_LABELS,
};
export type { ApprovalType, ApprovalTypeDefinition, FieldMeta, Urgency };
