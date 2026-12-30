/**
 * portal 院内门户管理 API schema：内容页、公告、联系渠道的查询/参数/请求体（zod .strict()）。
 * 从 schema.ts 拆出，保持单文件 ≤400 行；字段规则与响应包来自 schema.ts。
 */
import { z } from 'zod';
import {
  checkExpireAfterPublish,
  idRefSchema,
  idempotencyKeyField,
  optionalDateTime,
  slugSchema,
} from './schema.js';
import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_CATEGORIES, ANNOUNCEMENT_STATUSES, PORTAL_SECTIONS } from './constants.js';

// ---- 院内门户 API：公开门户管理 ----
const pageBase = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
const sectionSchema = z.enum(PORTAL_SECTIONS);
const audienceSchema = z.enum(ANNOUNCEMENT_AUDIENCES);
const annCategorySchema = z.enum(ANNOUNCEMENT_CATEGORIES);
const annStatusSchema = z.enum(ANNOUNCEMENT_STATUSES);

export const contentIdParamSchema = z.object({ id: idRefSchema('PUC') }).strict();
export const listContentsQuerySchema = z.object({ section: sectionSchema.optional(), ...pageBase }).strict();
export const createContentBodySchema = z
  .object({
    slug: slugSchema,
    section: sectionSchema.default('service_guide'),
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().max(500).default(''),
    body: z.string().trim().max(10000).default(''),
    sortOrder: z.number().int().min(0).max(9999).default(0),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict();
export type CreateContentBody = z.infer<typeof createContentBodySchema>;
export const updateContentBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    slug: slugSchema,
    section: sectionSchema,
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().max(500).default(''),
    body: z.string().trim().max(10000).default(''),
    sortOrder: z.number().int().min(0).max(9999).default(0),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict();
export type UpdateContentBody = z.infer<typeof updateContentBodySchema>;
export const versionBodySchema = z.object({ expectedVersion: z.number().int().min(1), _idempotencyKey: idempotencyKeyField }).strict();

export const listAnnouncementsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    audience: audienceSchema.optional(),
    category: annCategorySchema.optional(),
    status: annStatusSchema.optional(),
    ...pageBase,
  })
  .strict();
export const createAnnouncementBodySchema = z
  .object({
    audience: audienceSchema.default('public'),
    category: annCategorySchema.default('announcement'),
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().max(500).default(''),
    body: z.string().trim().max(10000).default(''),
    isPinned: z.boolean().default(false),
    publishAt: optionalDateTime,
    expireAt: optionalDateTime,
    _idempotencyKey: idempotencyKeyField,
  })
  .strict()
  .superRefine(checkExpireAfterPublish);
export type CreateAnnouncementBody = z.infer<typeof createAnnouncementBodySchema>;
export const updateAnnouncementBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    audience: audienceSchema,
    category: annCategorySchema,
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().max(500).default(''),
    body: z.string().trim().max(10000).default(''),
    isPinned: z.boolean().default(false),
    publishAt: optionalDateTime,
    expireAt: optionalDateTime,
    _idempotencyKey: idempotencyKeyField,
  })
  .strict()
  .superRefine(checkExpireAfterPublish);
export type UpdateAnnouncementBody = z.infer<typeof updateAnnouncementBodySchema>;

export const createContactBodySchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    department: z.string().trim().max(100).default(''),
    phone: z.string().trim().max(40).default(''),
    email: z.string().trim().max(120).default(''),
    serviceHours: z.string().trim().max(120).default(''),
    sortOrder: z.number().int().min(0).max(9999).default(0),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict();
export type CreateContactBody = z.infer<typeof createContactBodySchema>;
