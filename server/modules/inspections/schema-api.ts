/**
 * inspections API 查询 / 参数 / 请求体 schema（.strict()，拒绝未知字段）。
 */
import { z } from 'zod';
import {
  INSPECTION_FREQUENCIES,
  INSPECTION_ITEM_RESULTS,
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
  riskIdSchema,
  taskIdSchema,
  userIdSchema,
} from './schema-base.js';

const frequencySchema = z.enum(INSPECTION_FREQUENCIES);
const planStatusSchema = z.enum(INSPECTION_PLAN_STATUSES);
const taskStatusSchema = z.enum(INSPECTION_TASK_STATUSES);
const riskSeveritySchema = z.enum(INSPECTION_RISK_SEVERITIES);
const riskStatusSchema = z.enum(INSPECTION_RISK_STATUSES);
const itemResultSchema = z.enum(INSPECTION_ITEM_RESULTS);

// ---- API 查询 / 参数 / 请求体 ----
export const listPlansQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    equipmentId: z.string().trim().max(64).optional(),
    status: planStatusSchema.optional(),
    frequency: frequencySchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListPlansQuery = z.infer<typeof listPlansQuerySchema>;

export const listTasksQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: taskStatusSchema.optional(),
    equipmentId: z.string().trim().max(64).optional(),
    assigneeId: z.string().trim().max(64).optional(),
    planId: z.string().trim().max(64).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;

export const listRisksQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: riskStatusSchema.optional(),
    severity: riskSeveritySchema.optional(),
    equipmentId: z.string().trim().max(64).optional(),
    assigneeId: z.string().trim().max(64).optional(),
    overdue: z.enum(['true', 'false']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListRisksQuery = z.infer<typeof listRisksQuerySchema>;

export const planIdParamSchema = z.object({ id: planIdSchema }).strict();
export const taskIdParamSchema = z.object({ id: taskIdSchema }).strict();
export const riskIdParamSchema = z.object({ id: riskIdSchema }).strict();

const planItemInputSchema = z
  .object({ label: z.string().trim().min(1).max(200), requiredItem: z.boolean().optional() })
  .strict();

export const createPlanBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    equipmentId: equipmentIdSchema,
    departmentId: departmentIdSchema.optional(),
    frequency: frequencySchema.default('monthly'),
    description: z.string().trim().max(2000).default(''),
    items: z.array(planItemInputSchema).min(1).max(50),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type CreatePlanBody = z.infer<typeof createPlanBodySchema>;

export const updatePlanBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    name: z.string().trim().min(1).max(120),
    equipmentId: equipmentIdSchema,
    departmentId: departmentIdSchema.optional(),
    frequency: frequencySchema.default('monthly'),
    description: z.string().trim().max(2000).default(''),
    items: z.array(planItemInputSchema).min(1).max(50),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type UpdatePlanBody = z.infer<typeof updatePlanBodySchema>;

export const planStatusBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, status: planStatusSchema, _idempotencyKey: idemSchema })
  .strict();
export type PlanStatusBody = z.infer<typeof planStatusBodySchema>;

export const createTaskBodySchema = z
  .object({
    planId: planIdSchema.optional(),
    equipmentId: equipmentIdSchema,
    departmentId: departmentIdSchema.optional(),
    assigneeId: userIdSchema,
    title: z.string().trim().min(1).max(200),
    dueAt: dueAtSchema,
    items: z.array(planItemInputSchema).min(1).max(50).optional(),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type CreateTaskBody = z.infer<typeof createTaskBodySchema>;

export const startTaskBodySchema = z.object({ expectedVersion: expectedVersionSchema, _idempotencyKey: idemSchema }).strict();
export type StartTaskBody = z.infer<typeof startTaskBodySchema>;

export const taskItemResultInputSchema = z
  .object({ seq: z.coerce.number().int().min(1).max(100), result: itemResultSchema, note: z.string().trim().max(1000).default('') })
  .strict();

export const completeTaskBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    summary: z.string().trim().max(2000).default(''),
    items: z.array(taskItemResultInputSchema).min(1).max(50),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type CompleteTaskBody = z.infer<typeof completeTaskBodySchema>;

export const cancelTaskBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, cancelReason: z.string().trim().min(1).max(500), _idempotencyKey: idemSchema })
  .strict();
export type CancelTaskBody = z.infer<typeof cancelTaskBodySchema>;

export const createRiskBodySchema = z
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
  .strict();
export type CreateRiskBody = z.infer<typeof createRiskBodySchema>;

export const riskActionBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
  .strict();
export type RiskActionBody = z.infer<typeof riskActionBodySchema>;

export const rectifyRiskBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    rectificationNote: z.string().trim().min(1).max(2000),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type RectifyRiskBody = z.infer<typeof rectifyRiskBodySchema>;
