/**
 * inspections SSR 页面查询 / 表单 schema（application/x-www-form-urlencoded；dropEmptyStrings 预处理）。
 */
import { z } from 'zod';
import {
  INSPECTION_FREQUENCIES,
  INSPECTION_PLAN_STATUSES,
  INSPECTION_RISK_SEVERITIES,
  INSPECTION_RISK_STATUSES,
  INSPECTION_TASK_STATUSES,
} from './constants.js';
import {
  departmentIdSchema,
  dueAtSchema,
  equipmentIdSchema,
  expectedVersionSchema,
  idemSchema,
  planIdSchema,
  taskIdSchema,
  userIdSchema,
} from './schema-base.js';

const frequencySchema = z.enum(INSPECTION_FREQUENCIES);
const planStatusSchema = z.enum(INSPECTION_PLAN_STATUSES);
const taskStatusSchema = z.enum(INSPECTION_TASK_STATUSES);
const riskSeveritySchema = z.enum(INSPECTION_RISK_SEVERITIES);
const riskStatusSchema = z.enum(INSPECTION_RISK_STATUSES);

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

export const planListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: planStatusSchema.optional(),
      frequency: frequencySchema.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type PlanListPageQuery = z.infer<typeof planListPageQuerySchema>;

export const taskListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: taskStatusSchema.optional(),
      mine: z.enum(['1']).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type TaskListPageQuery = z.infer<typeof taskListPageQuerySchema>;

export const riskListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: riskStatusSchema.optional(),
      severity: riskSeveritySchema.optional(),
      overdue: z.enum(['1']).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type RiskListPageQuery = z.infer<typeof riskListPageQuerySchema>;

export const planFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      name: z.string().trim().min(1).max(120),
      equipmentId: equipmentIdSchema,
      departmentId: departmentIdSchema.optional(),
      frequency: frequencySchema.default('monthly'),
      description: z.string().trim().max(2000).default(''),
      itemsText: z.string().trim().min(1).max(5000),
      expectedVersion: z.coerce.number().int().min(1).optional(),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type PlanForm = z.infer<typeof planFormSchema>;

export const planStatusFormSchema = z
  .object({ expectedVersion: expectedVersionSchema, status: planStatusSchema, _idempotencyKey: idemSchema })
  .strict();

export const taskFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      planId: planIdSchema.optional(),
      equipmentId: equipmentIdSchema,
      departmentId: departmentIdSchema.optional(),
      assigneeId: userIdSchema,
      title: z.string().trim().min(1).max(200),
      dueAt: dueAtSchema,
      itemsText: z.string().trim().max(5000).optional(),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type TaskForm = z.infer<typeof taskFormSchema>;

export const taskActionFormSchema = z.object({ expectedVersion: expectedVersionSchema, _idempotencyKey: idemSchema }).strict();

export const taskCompleteFormSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    summary: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemSchema,
  })
  .catchall(z.string().max(1000));
export type TaskCompleteForm = z.infer<typeof taskCompleteFormSchema>;

export const taskCancelFormSchema = z
  .object({ expectedVersion: expectedVersionSchema, cancelReason: z.string().trim().min(1).max(500), _idempotencyKey: idemSchema })
  .strict();

export const riskFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      taskId: taskIdSchema.optional(),
      equipmentId: equipmentIdSchema,
      departmentId: departmentIdSchema.optional(),
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().max(5000).default(''),
      severity: riskSeveritySchema.default('medium'),
      assigneeId: userIdSchema,
      dueAt: dueAtSchema.optional(),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type RiskForm = z.infer<typeof riskFormSchema>;

export const riskActionFormSchema = z
  .object({ expectedVersion: expectedVersionSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
  .strict();

export const riskRectifyFormSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    rectificationNote: z.string().trim().min(1).max(2000),
    _idempotencyKey: idemSchema,
  })
  .strict();
