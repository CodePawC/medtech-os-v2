/**
 * 审批 API 契约（zod schema）与响应包工厂（OpenAPI 契约用）。
 * 页面路由（SSR）的查询/表单 schema 也集中在此，模板与路由均不写业务规则。
 * S3-c：6 类审批共用同一视图契约（列表项/详情通用 groups + 采购旧字段兼容 + 子表）。
 */
import { z } from 'zod';
import {
  APPROVAL_NODE_LABELS,
  APPROVAL_STATUS_LABELS,
  type ApprovalStatus,
  type ApprovalNode,
} from './definitions/workflow.js';
import {
  ATTACHMENT_CATEGORIES,
  ATTACHMENT_CATEGORY_LABELS,
  PROCUREMENT_METHOD_LABELS,
  URGENCY_LABELS,
  URGENCY_VALUES,
  type AttachmentCategory,
  type ProcurementMethod,
  type Urgency,
} from './definitions/procurement-increase.js';
import { APPROVAL_TYPES } from './definitions/shared.js';
import { LIST_TABS, type ListTab } from './constants.js';

export { LIST_TABS, type ListTab } from './constants.js';

export const emptyQuerySchema = z.object({}).strict();

/** 成功响应包工厂（与 shared/response.ts 的 ok() 同形；模块内自带，避免跨模块内部引用）。 */
export function okEnvelope<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data });
}

export const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

/** 标准错误响应（OpenAPI 契约与全局错误处理统一；7 个状态码）。 */
export const errorResponses = {
  400: errorEnvelopeSchema,
  401: errorEnvelopeSchema,
  403: errorEnvelopeSchema,
  404: errorEnvelopeSchema,
  409: errorEnvelopeSchema,
  422: errorEnvelopeSchema,
  429: errorEnvelopeSchema,
} as const;

export const approvalIdParamSchema = z
  .object({ id: z.string().min(1).max(64).regex(/^APR-[A-Za-z0-9_-]{6,64}$/) })
  .strict();

export const attachmentIdParamSchema = z
  .object({
    id: z.string().min(1).max(64).regex(/^APR-[A-Za-z0-9_-]{6,64}$/),
    attachmentId: z.string().min(1).max(64).regex(/^ATT-[A-Za-z0-9_-]{6,64}$/),
  })
  .strict();

const urgencySchema = z.enum(URGENCY_VALUES);
const categorySchema = z.enum(ATTACHMENT_CATEGORIES);

export const listApprovalsQuerySchema = z
  .object({
    tab: z.enum(LIST_TABS).default('all'),
    q: z.string().trim().max(100).optional(),
    type: z.enum(APPROVAL_TYPES).optional(),
    urgency: urgencySchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListApprovalsQuery = z.infer<typeof listApprovalsQuerySchema>;

export const decisionBodySchema = z
  .object({
    action: z.enum(['approve', 'reject']),
    comment: z.string().trim().max(2000).default(''),
    expectedVersion: z.number().int().min(1),
  })
  .strict();
export type DecisionBody = z.infer<typeof decisionBodySchema>;

export const archiveBodySchema = z
  .object({ expectedVersion: z.number().int().min(1) })
  .strict();

export const submitBodySchema = z
  .object({ expectedVersion: z.number().int().min(1) })
  .strict();

export const attachmentDownloadResponseSchema = okEnvelope(z.object({ url: z.string() }));

export const attachBodySchema = z
  .object({
    category: categorySchema.default('site_photo'),
    fileName: z.string().trim().min(1).max(255),
    contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
    sizeBytes: z.number().int().min(0).max(10485760),
    objectKey: z.string().trim().min(1).max(512),
  })
  .strict();
export type AttachBody = z.infer<typeof attachBodySchema>;

/** 审批列表项视图（已按权限脱敏与格式化；通用摘要 primary/secondary/amount/date + 采购旧字段兼容）。 */
export const approvalListItemViewSchema = z.object({
  id: z.string(),
  type: z.string(),
  typeLabel: z.string(),
  title: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  currentNode: z.string().nullable(),
  nodeLabel: z.string().nullable(),
  urgency: z.string(),
  urgencyLabel: z.string(),
  department: z.string(),
  applicantId: z.string(),
  applicantName: z.string(),
  deviceName: z.string(),
  supplierName: z.string(),
  totalAmount: z.string(),
  budgetAmount: z.string(),
  primary: z.string(),
  secondary: z.string(),
  amount: z.string(),
  date: z.string(),
  version: z.number(),
  updatedAt: z.string(),
  createdAt: z.string(),
});

/** 详情分组字段（label/value 已格式化与脱敏）。 */
export const approvalDetailFieldViewSchema = z.object({
  label: z.string(),
  value: z.string(),
  group: z.string(),
  sensitive: z.boolean().optional(),
  empty: z.boolean().optional(),
});

export const approvalDetailGroupViewSchema = z.object({
  title: z.string(),
  fields: z.array(approvalDetailFieldViewSchema),
});

/** 关系型子表视图（供应商报价 / 零部件清单）。 */
export const approvalChildTableColumnViewSchema = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.string().optional(),
});

export const approvalChildTableViewSchema = z.object({
  key: z.string(),
  title: z.string(),
  columns: z.array(approvalChildTableColumnViewSchema),
  rows: z.array(z.record(z.string(), z.string())),
});

/** 打印元数据视图（红头/标题/副标题/页脚）。 */
export const approvalPrintViewSchema = z.object({
  title: z.string(),
  subtitle: z.string(),
  redHeader: z.string(),
  footerNote: z.string(),
});

/** 审批明细视图（采购旧字段保留兼容；6 类通用展示见 approvalView.groups / childTables）。 */
export const approvalDetailsViewSchema = z.object({
  deviceName: z.string().optional(),
  deviceCategory: z.string().optional(),
  deviceCategoryLabel: z.string().optional(),
  deviceModel: z.string().optional(),
  quantity: z.number().optional(),
  unitPrice: z.string().optional(),
  totalAmount: z.string().optional(),
  budgetAmount: z.string().optional(),
  budgetSource: z.string().optional(),
  supplierName: z.string().optional(),
  supplierPhone: z.string().optional(),
  procurementMethod: z.string().optional(),
  procurementMethodLabel: z.string().optional(),
  comparisonCount: z.number().optional(),
  comparisonSummary: z.string().optional(),
  justification: z.string().optional(),
  expectedBenefit: z.string().optional(),
  expectedDeliveryAt: z.string().nullable().optional(),
  contactName: z.string().optional(),
  contactPhone: z.string().optional(),
  redacted: z.boolean(),
});

export const approvalAttachmentViewSchema = z.object({
  id: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  sizeLabel: z.string(),
  downloadUrl: z.string().nullable(),
  uploadedBy: z.string(),
  uploadedByName: z.string(),
  createdAt: z.string(),
});

export const approvalTimelineItemSchema = z.object({
  id: z.number(),
  action: z.string(),
  actionLabel: z.string(),
  fromStatus: z.string().nullable(),
  toStatus: z.string(),
  fromStatusLabel: z.string(),
  toStatusLabel: z.string(),
  node: z.string().nullable(),
  nodeLabel: z.string().nullable(),
  operatorId: z.string(),
  operatorName: z.string(),
  operatorRole: z.string(),
  comment: z.string(),
  decidedAt: z.string(),
});

export const approvalActionViewSchema = z.object({
  action: z.enum(['submit', 'approve', 'reject', 'archive']),
  label: z.string(),
  /** form=POST 表单按钮（携带 expectedVersion + 幂等键）；link=跳转到决策表单页。 */
  kind: z.enum(['form', 'link']),
  href: z.string(),
  tone: z.enum(['primary', 'danger', 'neutral']),
});

export const approvalViewSchema = z.object({
  id: z.string(),
  type: z.string(),
  typeLabel: z.string(),
  typeShortLabel: z.string(),
  title: z.string(),
  summary: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  statusTone: z.enum(['ok', 'warn', 'muted']),
  currentNode: z.string().nullable(),
  nodeLabel: z.string().nullable(),
  urgency: z.string(),
  urgencyLabel: z.string(),
  department: z.string(),
  applicantId: z.string(),
  applicantName: z.string(),
  version: z.number(),
  submittedAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  details: approvalDetailsViewSchema,
  groups: z.array(approvalDetailGroupViewSchema),
  childTables: z.array(approvalChildTableViewSchema),
  print: approvalPrintViewSchema,
  attachments: z.array(approvalAttachmentViewSchema),
  timeline: z.array(approvalTimelineItemSchema),
  actions: z.array(approvalActionViewSchema),
});

export const approvalListResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ approvals: z.array(approvalListItemViewSchema) }),
  meta: z.object({ page: z.number(), pageSize: z.number(), total: z.number() }).optional(),
});

export const approvalResponseSchema = okEnvelope(z.object({ approval: approvalViewSchema }));

export const decisionResponseSchema = okEnvelope(
  z.object({
    approval: approvalViewSchema,
    replayed: z.boolean(),
  }),
);

export const archiveResponseSchema = okEnvelope(
  z.object({
    approval: approvalViewSchema,
    replayed: z.boolean(),
  }),
);

export const attachmentResponseSchema = okEnvelope(
  z.object({
    attachment: approvalAttachmentViewSchema,
    approval: approvalViewSchema,
  }),
);

/** SSR 列表筛选：清空筛选（表单“全部”选项提交空字符串）归一化为 undefined，再走与 API 相同的严格规则。 */
function dropEmptyListFilters(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  if (out.type === '') delete out.type;
  if (out.urgency === '') delete out.urgency;
  return out;
}

/** SSR 页面查询 schema（列表筛选 + 分页；空字符串 type/urgency 归一化为 undefined）。 */
export const listPageQuerySchema = z.preprocess(dropEmptyListFilters, listApprovalsQuerySchema);
export const detailPageQuerySchema = z.object({}).strict();
/** 新建页 query：可选 type（缺省 procurement_increase，保持 `/approvals/new` 直接展示采购表单兼容 e2e）。 */
export const newPageQuerySchema = z.preprocess(
  dropEmptyListFilters,
  z.object({ type: z.enum(APPROVAL_TYPES).optional() }).strict(),
);
export const decidePageQuerySchema = z.object({ action: z.enum(['approve', 'reject']).default('approve') }).strict();

/** SSR 决策表单（application/x-www-form-urlencoded）。 */
export const decisionFormSchema = z
  .object({
    action: z.enum(['approve', 'reject']),
    comment: z.string().trim().max(2000).default(''),
    expectedVersion: z.coerce.number().int().min(1),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const archiveFormSchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();

export const submitFormSchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();

/** 标签/节点/紧急度/采购方式/分类的中文展示（视图与模板共用，模板不做判断）。 */
export function statusLabel(status: string): string {
  return (APPROVAL_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function nodeLabel(node: string | null): string | null {
  if (!node) return null;
  return (APPROVAL_NODE_LABELS as Record<string, string>)[node] ?? node;
}

export function urgencyLabel(urgency: string): string {
  return (URGENCY_LABELS as Record<string, string>)[urgency] ?? urgency;
}

export function methodLabel(method: string): string {
  return (PROCUREMENT_METHOD_LABELS as Record<string, string>)[method] ?? method;
}

export function categoryLabel(category: string): string {
  return (ATTACHMENT_CATEGORY_LABELS as Record<string, string>)[category] ?? category;
}

export type ApprovalStatusValue = ApprovalStatus;
export type ApprovalNodeValue = ApprovalNode;
export type UrgencyValue = Urgency;
export type ProcurementMethodValue = ProcurementMethod;
export type AttachmentCategoryValue = AttachmentCategory;
export type ListTabValue = ListTab;

export type ApprovalTimelineItemView = z.infer<typeof approvalTimelineItemSchema>;
export type ApprovalActionView = z.infer<typeof approvalActionViewSchema>;
export type ApprovalDetailFieldView = z.infer<typeof approvalDetailFieldViewSchema>;
export type ApprovalDetailGroupView = z.infer<typeof approvalDetailGroupViewSchema>;
export type ApprovalChildTableView = z.infer<typeof approvalChildTableViewSchema>;
export type ApprovalPrintView = z.infer<typeof approvalPrintViewSchema>;
export type ApprovalDetailsView = z.infer<typeof approvalDetailsViewSchema>;
export type ApprovalAttachmentView = z.infer<typeof approvalAttachmentViewSchema>;
export type ApprovalListItemView = z.infer<typeof approvalListItemViewSchema>;
export type ApprovalView = z.infer<typeof approvalViewSchema>;

/** 列表筛选标签（模板直接 for 渲染；数量在 service 预计算）。 */
export interface ListTabView {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
  readonly count: number | null;
}
