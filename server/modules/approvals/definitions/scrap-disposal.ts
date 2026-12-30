/**
 * 设备报废技术鉴定（scrap_disposal）声明式定义（S3-c；本目录豁免行数门禁）：
 * 字段语义对齐 v1 scrap_disposal（报废类别 4 选/技术鉴定详述/残值估算/安全隐患告知/建议处置方式 4 选/现场照片）。
 * 关系落表：approval_scrap_disposal_details（无 JSONB）。
 */
import { z } from 'zod';
import type { ApprovalTypeDefinition, FieldMeta, ApprovalGuardData, ListSummaryView } from './shared.js';
import {
  COMMON_FIELDS,
  applicationShape,
  dateStringSchema,
  optionalMoneyStringSchema,
  moneyStringSchema,
  buildFieldLabels,
  buildFieldGroups,
  detailFieldsFromRow,
  toCentsSafe,
  formatMoneyNumber,
  formatCents,
  parseMoneyToCents,
} from './shared.js';

export const SCRAP_CATEGORY_VALUES = ['beyond_repair', 'obsolete_parts_unavailable', 'safety_hazard', 'economically_unfeasible'] as const;
export type ScrapCategory = (typeof SCRAP_CATEGORY_VALUES)[number];
export const SCRAP_CATEGORY_LABELS: Record<ScrapCategory, string> = {
  beyond_repair: '严重损毁无修复价值',
  obsolete_parts_unavailable: '超役服役且厂家停产无零配件',
  safety_hazard: '强检不合格/严重漏电安全隐患',
  economically_unfeasible: '维修成本超过原值50%不经济',
};

export const DISPOSAL_WAY_VALUES = ['recycle_parts', 'hazardous_waste', 'auction', 'scrap_destroy'] as const;
export type DisposalWay = (typeof DISPOSAL_WAY_VALUES)[number];
export const DISPOSAL_WAY_LABELS: Record<DisposalWay, string> = {
  recycle_parts: '拆解回收可用零部件',
  hazardous_waste: '按危险废物移交处置',
  auction: '残值公开拍卖',
  scrap_destroy: '破坏性拆解销毁',
};

const scrapCategorySchema = z.enum(SCRAP_CATEGORY_VALUES);
const disposalWaySchema = z.enum(DISPOSAL_WAY_VALUES);

export const SCRAP_DISPOSAL_FIELDS: readonly FieldMeta[] = [
  ...COMMON_FIELDS,
  { name: 'equipmentName', label: '拟报废设备名称', type: 'text', required: true, maxLength: 200, placeholder: '如：数字化 X 射线摄影系统（DR）', group: '拟报废处置设备与技术鉴定', stepNo: 2, hint: '需专家鉴定 & 院长委员会终审' },
  { name: 'equipmentModel', label: '设备型号', type: 'text', required: false, maxLength: 200, group: '拟报废处置设备与技术鉴定', stepNo: 2 },
  { name: 'equipmentSn', label: '设备序列号（SN）', type: 'text', required: false, maxLength: 120, group: '拟报废处置设备与技术鉴定', stepNo: 2 },
  { name: 'equipmentLocation', label: '安装/存放位置', type: 'text', required: false, maxLength: 200, group: '拟报废处置设备与技术鉴定', stepNo: 2 },
  { name: 'equipmentPurchasePrice', label: '设备原值（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '拟报废处置设备与技术鉴定', stepNo: 2 },
  { name: 'equipmentPurchaseDate', label: '购置日期', type: 'date', required: false, group: '拟报废处置设备与技术鉴定', stepNo: 2 },
  { name: 'equipmentCumulativeMaintenanceCost', label: '累计维修费用（元）', type: 'money', required: false, inputMode: 'decimal', sensitive: true, group: '拟报废处置设备与技术鉴定', stepNo: 2 },
  { name: 'scrapCategory', label: '报废类别', type: 'select', required: true, group: '技术鉴定与处置意见', stepNo: 3, options: SCRAP_CATEGORY_VALUES.map((v) => ({ value: v, label: SCRAP_CATEGORY_LABELS[v] })) },
  { name: 'technicalEvaluation', label: '技术鉴定详述与检验依据', type: 'textarea', required: true, maxLength: 8000, placeholder: '详述使用年限、主要元器件老化程度、GB 9706.1 计量检验不合格参数及原厂停服证明...', group: '技术鉴定与处置意见', stepNo: 3 },
  { name: 'salvageValueEstimate', label: '残值估算（元）', type: 'money', required: true, inputMode: 'decimal', sensitive: true, group: '技术鉴定与处置意见', stepNo: 3 },
  { name: 'safetyHazardNotice', label: '安全隐患告知', type: 'textarea', required: false, maxLength: 2000, group: '技术鉴定与处置意见', stepNo: 3 },
  { name: 'suggestedDisposalWay', label: '建议处置方式', type: 'select', required: true, group: '技术鉴定与处置意见', stepNo: 3, options: DISPOSAL_WAY_VALUES.map((v) => ({ value: v, label: DISPOSAL_WAY_LABELS[v] })) },
  { name: 'scenePhoto', label: '设备现场照片（拍照上传）', type: 'image', required: false, maxLength: 255, capture: true, group: '技术鉴定与处置意见', stepNo: 3, hint: '手机端可直接拍照；当前为占位字段（附件对象存储由通用 attachments 模块承接，不在本模块范围）' },
];

const detailsShape = {
  equipmentName: z.string().trim().min(1).max(200),
  equipmentModel: z.string().trim().max(200).default(''),
  equipmentSn: z.string().trim().max(120).default(''),
  equipmentLocation: z.string().trim().max(200).default(''),
  equipmentPurchasePrice: optionalMoneyStringSchema.default(''),
  equipmentPurchaseDate: dateStringSchema.default(''),
  equipmentCumulativeMaintenanceCost: optionalMoneyStringSchema.default(''),
  scrapCategory: scrapCategorySchema.default('beyond_repair'),
  technicalEvaluation: z.string().trim().min(10).max(8000),
  salvageValueEstimate: moneyStringSchema.default('500.00'),
  safetyHazardNotice: z.string().trim().max(2000).default(''),
  suggestedDisposalWay: disposalWaySchema.default('recycle_parts'),
  scenePhoto: z.string().trim().max(255).default(''),
};

export const scrapDisposalDetailsSchema = z.object(detailsShape).strict();
export type ScrapDisposalDetailsValues = z.infer<typeof scrapDisposalDetailsSchema>;

export const createScrapDisposalBodySchema = z
  .object({ ...applicationShape, details: scrapDisposalDetailsSchema, submit: z.boolean().default(false) })
  .strict();
export type CreateScrapDisposalBody = z.infer<typeof createScrapDisposalBodySchema>;

export const updateScrapDisposalBodySchema = z
  .object({ expectedVersion: z.number().int().min(1), ...applicationShape, details: scrapDisposalDetailsSchema })
  .strict();
export type UpdateScrapDisposalBody = z.infer<typeof updateScrapDisposalBodySchema>;

export const scrapDisposalFormSchema = z
  .object({
    ...applicationShape,
    ...detailsShape,
    intent: z.enum(['draft', 'submit']).default('draft'),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ScrapDisposalFormValues = z.infer<typeof scrapDisposalFormSchema>;

export interface ScrapDisposalDetailsInput {
  readonly equipmentName: string;
  readonly equipmentModel: string;
  readonly equipmentSn: string;
  readonly equipmentLocation: string;
  readonly equipmentPurchasePrice: string | null;
  readonly equipmentPurchaseDate: string | null;
  readonly equipmentCumulativeMaintenanceCost: string | null;
  readonly scrapCategory: ScrapCategory;
  readonly technicalEvaluation: string;
  readonly salvageValueEstimate: string;
  readonly safetyHazardNotice: string;
  readonly suggestedDisposalWay: DisposalWay;
  readonly scenePhoto: string;
}

export interface ScrapDisposalInput {
  readonly title: string;
  readonly department: string;
  readonly urgency: 'normal' | 'urgent' | 'critical';
  readonly summary: string;
  readonly details: ScrapDisposalDetailsInput;
}

export interface NormalizedScrapDisposal {
  readonly input: ScrapDisposalInput;
  readonly salvageValueCents: number;
}

export function normalizeScrapDisposal(raw: {
  title: string;
  department: string;
  urgency: 'normal' | 'urgent' | 'critical';
  summary: string;
  details: ScrapDisposalDetailsValues;
}): NormalizedScrapDisposal {
  const d = raw.details;
  const salvageValueCents = parseMoneyToCents(d.salvageValueEstimate, '残值估算');
  const details: ScrapDisposalDetailsInput = {
    equipmentName: d.equipmentName,
    equipmentModel: d.equipmentModel,
    equipmentSn: d.equipmentSn,
    equipmentLocation: d.equipmentLocation,
    equipmentPurchasePrice: d.equipmentPurchasePrice === '' ? null : formatCents(parseMoneyToCents(d.equipmentPurchasePrice, '设备原值')),
    equipmentPurchaseDate: d.equipmentPurchaseDate === '' ? null : d.equipmentPurchaseDate,
    equipmentCumulativeMaintenanceCost: d.equipmentCumulativeMaintenanceCost === '' ? null : formatCents(parseMoneyToCents(d.equipmentCumulativeMaintenanceCost, '累计维修费用')),
    scrapCategory: d.scrapCategory,
    technicalEvaluation: d.technicalEvaluation,
    salvageValueEstimate: formatCents(salvageValueCents),
    safetyHazardNotice: d.safetyHazardNotice,
    suggestedDisposalWay: d.suggestedDisposalWay,
    scenePhoto: d.scenePhoto,
  };
  return { input: { title: raw.title, department: raw.department, urgency: raw.urgency, summary: raw.summary, details }, salvageValueCents };
}

export const SCRAP_DISPOSAL_DEFAULTS: Record<string, string> = {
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
  scrapCategory: 'beyond_repair',
  technicalEvaluation: '',
  salvageValueEstimate: '500.00',
  safetyHazardNotice: '',
  suggestedDisposalWay: 'recycle_parts',
  scenePhoto: '',
};

const FIELD_LABELS = buildFieldLabels(SCRAP_DISPOSAL_FIELDS);
const FIELD_GROUPS = buildFieldGroups(SCRAP_DISPOSAL_FIELDS);

export const scrapDisposalDefinition: ApprovalTypeDefinition = {
  type: 'scrap_disposal',
  label: '设备报废技术鉴定',
  description: '设备报废技术鉴定：报废类别、技术鉴定依据、残值估算与处置方式',
  createTitle: '发起设备报废技术鉴定申请',
  panelTitle: '设备报废技术鉴定申请信息',
  fields: SCRAP_DISPOSAL_FIELDS,
  defaults: SCRAP_DISPOSAL_DEFAULTS,
  submitHint: '提交前需技术鉴定详述不少于 10 字',
  print: {
    title: '医疗设备技术鉴定与固定资产报废处置呈批表',
    subtitle: '设备技术鉴定与报废销卡',
    redHeader: 'MEDTECH OS · 医学装备管理委员会呈批件',
    footerNote: '本表由 MEDTECH OS v2 生成，审批凭证以系统流转时间线与签批记录为准。',
  },
  fieldLabels: FIELD_LABELS,
  fieldGroups: FIELD_GROUPS,
  toDetailFields(row) {
    return detailFieldsFromRow(SCRAP_DISPOSAL_FIELDS.filter((f) => !['title', 'department', 'urgency', 'summary'].includes(f.name)), row, ['scenePhoto']);
  },
  toListSummary(row, sensitive): ListSummaryView {
    const amount = formatMoneyNumber(row.salvageValueEstimate);
    return {
      primary: String(row.equipmentName ?? ''),
      secondary: String(row.scrapCategory ?? ''),
      amount: sensitive ? amount : amount ? '¥ ****' : '',
      date: String(row.equipmentPurchaseDate ?? ''),
    };
  },
  buildGuardData(row): ApprovalGuardData {
    return {
      applicantId: String(row.applicantId ?? ''),
      amountCents: 1,
      justification: String(row.technicalEvaluation ?? ''),
      extraOk: true,
      comment: String(row.comment ?? ''),
    };
  },
};

export { toCentsSafe };
