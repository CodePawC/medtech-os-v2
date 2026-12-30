/**
 * inspections 契约公共部分：统一响应包、错误响应、通用字段规则与编号格式。
 */
import { z } from 'zod';

export const emptyQuerySchema = z.object({}).strict();

export function okEnvelope<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data });
}

export const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

export const errorResponses = {
  400: errorEnvelopeSchema,
  401: errorEnvelopeSchema,
  403: errorEnvelopeSchema,
  404: errorEnvelopeSchema,
  409: errorEnvelopeSchema,
  422: errorEnvelopeSchema,
  429: errorEnvelopeSchema,
} as const;

export const pageMetaSchema = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

export function listEnvelope<T extends z.ZodType>(item: T) {
  return z.object({ success: z.literal(true), data: z.object({ items: z.array(item) }), meta: pageMetaSchema.optional() });
}

export function itemEnvelope<T extends z.ZodType>(item: T) {
  return okEnvelope(z.object({ item }));
}

// ---- 通用字段规则 ----
export const planIdSchema = z.string().trim().regex(/^IP-[A-Za-z0-9_-]{6,64}$/, '巡检计划编号格式不正确');
export const taskIdSchema = z.string().trim().regex(/^IT-[A-Za-z0-9_-]{6,64}$/, '巡检任务编号格式不正确');
export const riskIdSchema = z.string().trim().regex(/^IR-[A-Za-z0-9_-]{6,64}$/, '风险待办编号格式不正确');
export const equipmentIdSchema = z.string().trim().min(1).max(64);
export const departmentIdSchema = z.string().trim().min(1).max(64);
export const userIdSchema = z.string().trim().min(1).max(64);
export const dueAtSchema = z.string().trim().min(10).max(40).refine((v) => !Number.isNaN(Date.parse(v)), '时间格式不正确');
export const idemSchema = z.string().trim().max(128).optional();
export const expectedVersionSchema = z.coerce.number().int().min(1);
