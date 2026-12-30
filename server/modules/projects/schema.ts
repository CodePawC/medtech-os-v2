/**
 * projects API 契约（zod .strict()）与 SSR 页面/表单 schema：项目台账 / 重点项目里程碑 / 周报。
 */
import { z } from 'zod';
import {
  MILESTONE_STATUSES,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  RISK_LEVELS,
} from './constants.js';
import {
  codeSchema,
  dateSchema,
  dropEmptyStrings,
  emptyQuerySchema,
  formBool,
  idRefSchema,
  itemEnvelope,
  listEnvelope,
  moneyDefaultZero,
  moneySchema,
  okEnvelope,
  optionalDate,
  optionalIdRef,
} from './schema-common.js';

export { emptyQuerySchema };

const projectTypeSchema = z.enum(PROJECT_TYPES);
const projectStatusSchema = z.enum(PROJECT_STATUSES);
const milestoneStatusSchema = z.enum(MILESTONE_STATUSES);
const riskLevelSchema = z.enum(RISK_LEVELS);
const projectIdSchema = idRefSchema('PRJ', '项目编号');
const milestoneIdSchema = idRefSchema('MS', '里程碑编号');

const progressSchema = z.coerce.number().int().min(0).max(100);

function checkDateOrder(val: { startDate?: string | null; endDate?: string | null }, ctx: z.RefinementCtx): void {
  if (val.startDate && val.endDate && val.endDate < val.startDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: '结束日期不得早于开始日期' });
  }
}

// ---- 视图 ----
export const projectViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  projectType: z.string(),
  projectTypeLabel: z.string(),
  budget: z.string(),
  managerName: z.string(),
  department: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  isKeyProject: z.boolean(),
  equipmentId: z.string().nullable(),
  equipmentName: z.string().nullable(),
  approvalId: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  description: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  progress: z.number(),
  riskLevel: z.string(),
  riskLabel: z.string(),
  warningLevel: z.string(),
  warningLabel: z.string(),
  warningReason: z.string(),
  milestoneTotal: z.number(),
  milestoneDone: z.number(),
  latestReportWeek: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProjectView = z.infer<typeof projectViewSchema>;

export const milestoneViewSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  dueDate: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  progress: z.number(),
  note: z.string(),
  overdue: z.boolean(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MilestoneView = z.infer<typeof milestoneViewSchema>;

export const weeklyReportViewSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  weekStart: z.string(),
  progress: z.number(),
  riskLevel: z.string(),
  riskLabel: z.string(),
  summary: z.string(),
  issues: z.string(),
  nextPlan: z.string(),
  reportedBy: z.string(),
  reportedByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WeeklyReportView = z.infer<typeof weeklyReportViewSchema>;

export const projectListResponseSchema = listEnvelope(projectViewSchema);
export const projectResponseSchema = itemEnvelope(projectViewSchema);
export const projectDetailResponseSchema = okEnvelope(z.object({ item: projectViewSchema, milestones: z.array(milestoneViewSchema), reports: z.array(weeklyReportViewSchema) }));
export const milestoneResponseSchema = itemEnvelope(milestoneViewSchema);
export const weeklyReportResponseSchema = itemEnvelope(weeklyReportViewSchema);

// ---- API 查询 / 参数 / 请求体 ----
const listBase = {
  q: z.string().trim().max(100).optional(),
  projectType: projectTypeSchema.optional(),
  status: projectStatusSchema.optional(),
  isKeyProject: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const listProjectsQuerySchema = z.object(listBase).strict();
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;

/** 重点项目监控列表：固定 isKeyProject=true，不暴露该筛选（仅状态/类型/q/分页）。 */
export const listKeyProjectsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    projectType: projectTypeSchema.optional(),
    status: projectStatusSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListKeyProjectsQuery = z.infer<typeof listKeyProjectsQuerySchema>;

export const keyProjectListResponseSchema = listEnvelope(projectViewSchema);

export const projectIdParamSchema = z.object({ id: projectIdSchema }).strict();
export const milestoneParamSchema = z.object({ id: projectIdSchema, milestoneId: milestoneIdSchema }).strict();

export const createProjectBodySchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    projectType: projectTypeSchema.default('equipment'),
    budget: moneyDefaultZero,
    managerName: z.string().trim().max(100).default(''),
    department: z.string().trim().max(100).default(''),
    status: projectStatusSchema.default('planning'),
    isKeyProject: z.boolean().default(false),
    equipmentId: optionalIdRef('EQ', '设备编号'),
    approvalId: optionalIdRef('APR', '审批单编号'),
    startDate: optionalDate,
    endDate: optionalDate,
    description: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine(checkDateOrder);
export type CreateProjectBody = z.infer<typeof createProjectBodySchema>;

export const updateProjectBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    projectType: projectTypeSchema.default('equipment'),
    budget: moneyDefaultZero,
    managerName: z.string().trim().max(100).default(''),
    department: z.string().trim().max(100).default(''),
    isKeyProject: z.boolean().default(false),
    equipmentId: optionalIdRef('EQ', '设备编号'),
    approvalId: optionalIdRef('APR', '审批单编号'),
    startDate: optionalDate,
    endDate: optionalDate,
    description: z.string().trim().max(2000).default(''),
  })
  .strict()
  .superRefine(checkDateOrder);
export type UpdateProjectBody = z.infer<typeof updateProjectBodySchema>;

export const projectStatusBodySchema = z
  .object({
    action: z.enum(['start', 'pause', 'resume', 'complete', 'cancel']),
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(500).default(''),
  })
  .strict();
export type ProjectStatusBody = z.infer<typeof projectStatusBodySchema>;

export const createMilestoneBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    dueDate: optionalDate,
    status: milestoneStatusSchema.default('pending'),
    progress: progressSchema.default(0),
    note: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateMilestoneBody = z.infer<typeof createMilestoneBodySchema>;

export const updateMilestoneBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    title: z.string().trim().min(1).max(200),
    dueDate: optionalDate,
    status: milestoneStatusSchema.default('pending'),
    progress: progressSchema.default(0),
    note: z.string().trim().max(1000).default(''),
  })
  .strict();
export type UpdateMilestoneBody = z.infer<typeof updateMilestoneBodySchema>;

export const createWeeklyReportBodySchema = z
  .object({
    weekStart: dateSchema,
    progress: progressSchema,
    riskLevel: riskLevelSchema.default('low'),
    summary: z.string().trim().min(1).max(2000),
    issues: z.string().trim().max(2000).default(''),
    nextPlan: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateWeeklyReportBody = z.infer<typeof createWeeklyReportBodySchema>;

// ---- SSR 页面查询 / 表单 ----
export const projectListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listBase).strict());
export type ProjectListPageQuery = z.infer<typeof projectListPageQuerySchema>;

export const keyProjectPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: projectStatusSchema.optional(),
      projectType: projectTypeSchema.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type KeyProjectPageQuery = z.infer<typeof keyProjectPageQuerySchema>;

export const projectFormSchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    projectType: projectTypeSchema.default('equipment'),
    budget: moneySchema.default('0'),
    managerName: z.string().trim().max(100).default(''),
    department: z.string().trim().max(100).default(''),
    status: projectStatusSchema.default('planning'),
    isKeyProject: formBool,
    equipmentId: optionalIdRef('EQ', '设备编号'),
    approvalId: optionalIdRef('APR', '审批单编号'),
    startDate: optionalDate,
    endDate: optionalDate,
    description: z.string().trim().max(2000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine(checkDateOrder);
export type ProjectForm = z.infer<typeof projectFormSchema>;

export const projectStatusFormSchema = z
  .object({
    action: z.enum(['start', 'pause', 'resume', 'complete', 'cancel']),
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const milestoneFormSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    dueDate: optionalDate,
    status: milestoneStatusSchema.default('pending'),
    progress: progressSchema.default(0),
    note: z.string().trim().max(1000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type MilestoneForm = z.infer<typeof milestoneFormSchema>;

export const weeklyReportFormSchema = z
  .object({
    weekStart: dateSchema,
    progress: progressSchema,
    riskLevel: riskLevelSchema.default('low'),
    summary: z.string().trim().min(1).max(2000),
    issues: z.string().trim().max(2000).default(''),
    nextPlan: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type WeeklyReportForm = z.infer<typeof weeklyReportFormSchema>;
