/**
 * inspections API 输出视图 schema（巡检计划/巡检任务/风险待办/流转日志）。
 */
import { z } from 'zod';
import { itemEnvelope, listEnvelope } from './schema-base.js';

// ---- 视图（API 输出） ----
export const planItemSchema = z.object({ seq: z.number(), label: z.string(), requiredItem: z.boolean() });
export const planViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string(),
  frequency: z.string(),
  frequencyLabel: z.string(),
  description: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  items: z.array(planItemSchema),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PlanView = z.infer<typeof planViewSchema>;

export const taskItemSchema = z.object({
  seq: z.number(),
  label: z.string(),
  requiredItem: z.boolean(),
  result: z.string(),
  resultLabel: z.string(),
  note: z.string(),
});
export const taskViewSchema = z.object({
  id: z.string(),
  planId: z.string().nullable(),
  planName: z.string(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string(),
  assigneeId: z.string(),
  assigneeName: z.string(),
  title: z.string(),
  dueAt: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string(),
  summary: z.string(),
  items: z.array(taskItemSchema),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TaskView = z.infer<typeof taskViewSchema>;

export const riskViewSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string(),
  title: z.string(),
  description: z.string(),
  severity: z.string(),
  severityLabel: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  assigneeId: z.string(),
  assigneeName: z.string(),
  dueAt: z.string().nullable(),
  overdue: z.boolean(),
  processingAt: z.string().nullable(),
  processingNote: z.string(),
  rectifiedAt: z.string().nullable(),
  rectificationNote: z.string(),
  rectifiedBy: z.string().nullable(),
  rectifiedByName: z.string(),
  verifiedAt: z.string().nullable(),
  verifiedBy: z.string().nullable(),
  verifiedByName: z.string(),
  verifyNote: z.string(),
  closedAt: z.string().nullable(),
  createdBy: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RiskView = z.infer<typeof riskViewSchema>;

export const riskLogItemSchema = z.object({
  id: z.string(),
  riskId: z.string(),
  riskVersion: z.number(),
  action: z.string(),
  actionLabel: z.string(),
  fromStatus: z.string().nullable(),
  fromStatusLabel: z.string(),
  toStatus: z.string(),
  toStatusLabel: z.string(),
  operatorId: z.string(),
  operatorName: z.string(),
  comment: z.string(),
  decidedAt: z.string(),
});
export type RiskLogItem = z.infer<typeof riskLogItemSchema>;

export const planListResponseSchema = listEnvelope(planViewSchema);
export const planResponseSchema = itemEnvelope(planViewSchema);
export const taskListResponseSchema = listEnvelope(taskViewSchema);
export const taskResponseSchema = itemEnvelope(taskViewSchema);
export const riskListResponseSchema = listEnvelope(riskViewSchema);
export const riskResponseSchema = itemEnvelope(riskViewSchema);
export const riskLogListResponseSchema = listEnvelope(riskLogItemSchema);
