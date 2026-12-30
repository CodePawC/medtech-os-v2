/**
 * 应急借用延期特批（loan_extension）声明式定义（S3-c；本目录豁免行数门禁）：
 * 字段语义对齐 v1 loan_extension（借用设备名称/借用单号/原到期日/申请延期至/延期原因/现场照片）。
 * 关系落表：approval_loan_extension_details（无 JSONB）；CHECK：original_due_date IS NULL OR requested_due_date >= original_due_date。
 */
import { z } from 'zod';
import type { ApprovalTypeDefinition, FieldMeta, ApprovalGuardData, ListSummaryView } from './shared.js';
import {
  COMMON_FIELDS,
  applicationShape,
  dateStringSchema,
  buildFieldLabels,
  buildFieldGroups,
  detailFieldsFromRow,
  formatMoneyNumber,
} from './shared.js';

export const LOAN_EXTENSION_FIELDS: readonly FieldMeta[] = [
  ...COMMON_FIELDS,
  { name: 'equipmentName', label: '借用设备名称', type: 'text', required: true, maxLength: 200, placeholder: '如：转运呼吸机 (EMG-VENT-01)', group: '应急设备特批延期借用', stepNo: 2 },
  { name: 'equipmentModel', label: '设备型号', type: 'text', required: false, maxLength: 200, group: '应急设备特批延期借用', stepNo: 2 },
  { name: 'equipmentSn', label: '设备序列号（SN）', type: 'text', required: false, maxLength: 120, group: '应急设备特批延期借用', stepNo: 2 },
  { name: 'equipmentLocation', label: '当前使用位置', type: 'text', required: false, maxLength: 200, group: '应急设备特批延期借用', stepNo: 2 },
  { name: 'loanId', label: '应急借用单号', type: 'text', required: false, maxLength: 64, placeholder: '如：LOAN-2026-0001', group: '应急设备特批延期借用', stepNo: 2 },
  { name: 'originalDueDate', label: '原定归还日期', type: 'date', required: false, group: '应急设备特批延期借用', stepNo: 2 },
  { name: 'requestedDueDate', label: '申请延期至日期', type: 'date', required: true, group: '应急设备特批延期借用', stepNo: 2, hint: '不得早于原定归还日期' },
  { name: 'extensionReason', label: '延期原因详述', type: 'textarea', required: true, maxLength: 4000, placeholder: '说明抢救过渡期患者救治需求及科室设备检修情况...', group: '应急设备特批延期借用', stepNo: 3 },
  { name: 'scenePhoto', label: '借用设备现场照片（拍照上传）', type: 'image', required: false, maxLength: 255, capture: true, group: '应急设备特批延期借用', stepNo: 3, hint: '手机端可直接拍照；当前为占位字段（附件对象存储由通用 attachments 模块承接，不在本模块范围）' },
];

const detailsShape = {
  equipmentName: z.string().trim().min(1).max(200),
  equipmentModel: z.string().trim().max(200).default(''),
  equipmentSn: z.string().trim().max(120).default(''),
  equipmentLocation: z.string().trim().max(200).default(''),
  loanId: z.string().trim().max(64).default(''),
  originalDueDate: dateStringSchema.default(''),
  requestedDueDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '申请延期至日期必填（YYYY-MM-DD）').refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), '日期格式应为 YYYY-MM-DD'),
  extensionReason: z.string().trim().min(10).max(4000),
  scenePhoto: z.string().trim().max(255).default(''),
};

function dueOrderOk(v: { originalDueDate: string; requestedDueDate: string }): boolean {
  if (v.originalDueDate === '') return true;
  return v.requestedDueDate >= v.originalDueDate;
}

const dueOrderMessage = { message: '申请延期至日期不得早于原定归还日期', path: ['requestedDueDate'] };

export const loanExtensionDetailsSchema = z.object(detailsShape).strict().refine(dueOrderOk, dueOrderMessage);
export type LoanExtensionDetailsValues = z.infer<typeof loanExtensionDetailsSchema>;

export const createLoanExtensionBodySchema = z
  .object({ ...applicationShape, details: loanExtensionDetailsSchema, submit: z.boolean().default(false) })
  .strict();
export type CreateLoanExtensionBody = z.infer<typeof createLoanExtensionBodySchema>;

export const updateLoanExtensionBodySchema = z
  .object({ expectedVersion: z.number().int().min(1), ...applicationShape, details: loanExtensionDetailsSchema })
  .strict();
export type UpdateLoanExtensionBody = z.infer<typeof updateLoanExtensionBodySchema>;

export const loanExtensionFormSchema = z
  .object({
    ...applicationShape,
    ...detailsShape,
    intent: z.enum(['draft', 'submit']).default('draft'),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .refine(dueOrderOk, dueOrderMessage);
export type LoanExtensionFormValues = z.infer<typeof loanExtensionFormSchema>;

export interface LoanExtensionDetailsInput {
  readonly equipmentName: string;
  readonly equipmentModel: string;
  readonly equipmentSn: string;
  readonly equipmentLocation: string;
  readonly loanId: string;
  readonly originalDueDate: string | null;
  readonly requestedDueDate: string;
  readonly extensionReason: string;
  readonly scenePhoto: string;
}

export interface LoanExtensionInput {
  readonly title: string;
  readonly department: string;
  readonly urgency: 'normal' | 'urgent' | 'critical';
  readonly summary: string;
  readonly details: LoanExtensionDetailsInput;
}

export interface NormalizedLoanExtension {
  readonly input: LoanExtensionInput;
}

export function normalizeLoanExtension(raw: {
  title: string;
  department: string;
  urgency: 'normal' | 'urgent' | 'critical';
  summary: string;
  details: LoanExtensionDetailsValues;
}): NormalizedLoanExtension {
  const d = raw.details;
  const details: LoanExtensionDetailsInput = {
    equipmentName: d.equipmentName,
    equipmentModel: d.equipmentModel,
    equipmentSn: d.equipmentSn,
    equipmentLocation: d.equipmentLocation,
    loanId: d.loanId,
    originalDueDate: d.originalDueDate === '' ? null : d.originalDueDate,
    requestedDueDate: d.requestedDueDate,
    extensionReason: d.extensionReason,
    scenePhoto: d.scenePhoto,
  };
  return { input: { title: raw.title, department: raw.department, urgency: raw.urgency, summary: raw.summary, details } };
}

export const LOAN_EXTENSION_DEFAULTS: Record<string, string> = {
  title: '',
  department: '',
  urgency: 'urgent',
  summary: '',
  equipmentName: '',
  equipmentModel: '',
  equipmentSn: '',
  equipmentLocation: '',
  loanId: '',
  originalDueDate: '',
  requestedDueDate: '',
  extensionReason: '',
  scenePhoto: '',
};

const FIELD_LABELS = buildFieldLabels(LOAN_EXTENSION_FIELDS);
const FIELD_GROUPS = buildFieldGroups(LOAN_EXTENSION_FIELDS);

export const loanExtensionDefinition: ApprovalTypeDefinition = {
  type: 'loan_extension',
  label: '应急借用延期特批',
  description: '应急借用延期特批：借用设备、原到期日/申请延期至、延期原因',
  createTitle: '发起应急借用延期特批申请',
  panelTitle: '应急借用延期特批申请信息',
  fields: LOAN_EXTENSION_FIELDS,
  defaults: LOAN_EXTENSION_DEFAULTS,
  submitHint: '提交前需填写申请延期至日期且延期原因不少于 10 字（不得早于原定归还日期）',
  print: {
    title: '全院应急储备设备特批借用延期申请表',
    subtitle: '应急周转池设备特批延期',
    redHeader: 'MEDTECH OS · 医学装备管理委员会呈批件',
    footerNote: '本表由 MEDTECH OS v2 生成，审批凭证以系统流转时间线与签批记录为准。',
  },
  fieldLabels: FIELD_LABELS,
  fieldGroups: FIELD_GROUPS,
  toDetailFields(row) {
    return detailFieldsFromRow(LOAN_EXTENSION_FIELDS.filter((f) => !['title', 'department', 'urgency', 'summary'].includes(f.name)), row, ['scenePhoto']);
  },
  toListSummary(row, _sensitive): ListSummaryView {
    return {
      primary: String(row.equipmentName ?? ''),
      secondary: String(row.loanId ?? ''),
      amount: formatMoneyNumber(row.estimatedCost),
      date: String(row.requestedDueDate ?? ''),
    };
  },
  buildGuardData(row): ApprovalGuardData {
    const requested = String(row.requestedDueDate ?? '');
    const original = String(row.originalDueDate ?? '');
    const extraOk = requested !== '' && (original === '' || requested >= original);
    return {
      applicantId: String(row.applicantId ?? ''),
      amountCents: 1,
      justification: String(row.extensionReason ?? ''),
      extraOk,
      comment: String(row.comment ?? ''),
    };
  },
};
