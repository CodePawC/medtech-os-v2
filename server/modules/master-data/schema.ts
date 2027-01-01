/**
 * master-data API 契约（zod .strict()）与 SSR 页面/表单 schema。
 * 五类基础档案：科室 / 人员 / 供应商 / 字典 / 设备分类；列表分页 page/pageSize + meta.total。
 */
import { z } from 'zod';
import { ASSET_LEDGER_TYPES, MASTER_RESOURCES } from './constants.js';

export { MASTER_RESOURCES, type MasterResource } from './constants.js';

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

/** 列表响应包：{ success, data: { items }, meta? }。 */
export function listEnvelope<T extends z.ZodType>(item: T) {
  return z.object({ success: z.literal(true), data: z.object({ items: z.array(item) }), meta: pageMetaSchema.optional() });
}

/** 单项响应包：{ success, data: { item } }。 */
export function itemEnvelope<T extends z.ZodType>(item: T) {
  return okEnvelope(z.object({ item }));
}

// ---- 通用字段规则 ----
const codeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/, '编码格式不正确（2–32 位字母/数字/_/-）');
const dictCategorySchema = z.string().trim().regex(/^[a-z][a-z0-9_]{1,48}$/, '字典分类格式不正确（小写字母开头，2–49 位）');
const dictCodeSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, '字典编码格式不正确（小写字母/数字/_/-，1–64 位）');
const categoryIdSchema = z.string().trim().regex(/^[a-z][a-z0-9_]{1,48}$/, '设备分类编码格式不正确（小写字母开头，2–49 位）');
const emailSchema = z.string().trim().max(120).refine((s) => s === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s), '邮箱格式不正确');
const sortOrderSchema = z.coerce.number().int().min(0).max(9999);
const expectedVersionSchema = z.coerce.number().int().min(1);
const refSchema = (prefix: string) => z.string().trim().regex(new RegExp(`^${prefix}-[A-Za-z0-9_-]{6,64}$`), '关联编号格式不正确');
const optionalRefSchema = (prefix: string) => z.union([refSchema(prefix), z.literal(''), z.null()]).optional();

// ---- 视图（API 输出） ----
export const departmentViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  contactName: z.string(),
  contactPhone: z.string(),
  description: z.string(),
  sortOrder: z.number(),
  isActive: z.boolean(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const staffViewSchema = z.object({
  id: z.string(),
  employeeNo: z.string(),
  name: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  title: z.string(),
  phone: z.string(),
  email: z.string(),
  isActive: z.boolean(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const supplierViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  contactName: z.string(),
  contactPhone: z.string(),
  email: z.string(),
  address: z.string(),
  isActive: z.boolean(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const dictionaryViewSchema = z.object({
  category: z.string(),
  code: z.string(),
  label: z.string(),
  sortOrder: z.number(),
  isActive: z.boolean(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const categoryViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  sortOrder: z.number(),
  ledgerType: z.enum(ASSET_LEDGER_TYPES),
  isActive: z.boolean(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type DepartmentView = z.infer<typeof departmentViewSchema>;
export type StaffView = z.infer<typeof staffViewSchema>;
export type SupplierView = z.infer<typeof supplierViewSchema>;
export type DictionaryView = z.infer<typeof dictionaryViewSchema>;
export type CategoryView = z.infer<typeof categoryViewSchema>;

export const departmentListResponseSchema = listEnvelope(departmentViewSchema);
export const staffListResponseSchema = listEnvelope(staffViewSchema);
export const supplierListResponseSchema = listEnvelope(supplierViewSchema);
export const dictionaryListResponseSchema = listEnvelope(dictionaryViewSchema);
export const categoryListResponseSchema = listEnvelope(categoryViewSchema);
export const departmentResponseSchema = itemEnvelope(departmentViewSchema);
export const staffResponseSchema = itemEnvelope(staffViewSchema);
export const supplierResponseSchema = itemEnvelope(supplierViewSchema);
export const dictionaryResponseSchema = itemEnvelope(dictionaryViewSchema);
export const categoryResponseSchema = itemEnvelope(categoryViewSchema);

// ---- 列表查询 ----
const listBase = {
  q: z.string().trim().max(100).optional(),
  isActive: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const listDepartmentsQuerySchema = z.object({ ...listBase }).strict();
export const listStaffQuerySchema = z.object({ ...listBase, departmentId: refSchema('DEP').optional() }).strict();
export const listSuppliersQuerySchema = z.object({ ...listBase }).strict();
export const listDictionariesQuerySchema = z.object({ ...listBase, category: dictCategorySchema.optional() }).strict();
export const listCategoriesQuerySchema = z.object({ ...listBase, ledgerType: z.enum(ASSET_LEDGER_TYPES).optional() }).strict();
export type ListMasterQuery = z.infer<typeof listDepartmentsQuerySchema>;

export const departmentIdParamSchema = z.object({ id: refSchema('DEP') }).strict();
export const staffIdParamSchema = z.object({ id: refSchema('STF') }).strict();
export const supplierIdParamSchema = z.object({ id: refSchema('SUP') }).strict();
export const dictionaryKeyParamSchema = z.object({ category: dictCategorySchema, code: dictCodeSchema }).strict();
export const categoryIdParamSchema = z.object({ id: categoryIdSchema }).strict();

// ---- 创建 / 更新 body ----
export const createDepartmentBodySchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(100),
    contactName: z.string().trim().max(100).default(''),
    contactPhone: z.string().trim().max(40).default(''),
    description: z.string().trim().max(500).default(''),
    sortOrder: sortOrderSchema.default(0),
  })
  .strict();
export const updateDepartmentBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    name: z.string().trim().min(1).max(100),
    contactName: z.string().trim().max(100).default(''),
    contactPhone: z.string().trim().max(40).default(''),
    description: z.string().trim().max(500).default(''),
    sortOrder: sortOrderSchema.default(0),
    isActive: z.boolean().default(true),
  })
  .strict();

export const createStaffBodySchema = z
  .object({
    employeeNo: codeSchema,
    name: z.string().trim().min(1).max(100),
    departmentId: optionalRefSchema('DEP'),
    title: z.string().trim().max(100).default(''),
    phone: z.string().trim().max(40).default(''),
    email: emailSchema.default(''),
  })
  .strict();
export const updateStaffBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    name: z.string().trim().min(1).max(100),
    departmentId: optionalRefSchema('DEP'),
    title: z.string().trim().max(100).default(''),
    phone: z.string().trim().max(40).default(''),
    email: emailSchema.default(''),
    isActive: z.boolean().default(true),
  })
  .strict();

export const createSupplierBodySchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    contactName: z.string().trim().max(100).default(''),
    contactPhone: z.string().trim().max(40).default(''),
    email: emailSchema.default(''),
    address: z.string().trim().max(300).default(''),
  })
  .strict();
export const updateSupplierBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    name: z.string().trim().min(1).max(200),
    contactName: z.string().trim().max(100).default(''),
    contactPhone: z.string().trim().max(40).default(''),
    email: emailSchema.default(''),
    address: z.string().trim().max(300).default(''),
    isActive: z.boolean().default(true),
  })
  .strict();

export const createDictionaryBodySchema = z
  .object({
    category: dictCategorySchema,
    code: dictCodeSchema,
    label: z.string().trim().min(1).max(100),
    sortOrder: sortOrderSchema.default(0),
  })
  .strict();
export const updateDictionaryBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    label: z.string().trim().min(1).max(100),
    sortOrder: sortOrderSchema.default(0),
    isActive: z.boolean().default(true),
  })
  .strict();

export const createCategoryBodySchema = z
  .object({
    id: categoryIdSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).default(''),
    sortOrder: sortOrderSchema.default(0),
    ledgerType: z.enum(ASSET_LEDGER_TYPES).default('medical'),
  })
  .strict();
export const updateCategoryBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).default(''),
    sortOrder: sortOrderSchema.default(0),
    ledgerType: z.enum(ASSET_LEDGER_TYPES).optional(),
    isActive: z.boolean().default(true),
  })
  .strict();

export type CreateDepartmentBody = z.infer<typeof createDepartmentBodySchema>;
export type UpdateDepartmentBody = z.infer<typeof updateDepartmentBodySchema>;
export type CreateStaffBody = z.infer<typeof createStaffBodySchema>;
export type UpdateStaffBody = z.infer<typeof updateStaffBodySchema>;
export type CreateSupplierBody = z.infer<typeof createSupplierBodySchema>;
export type UpdateSupplierBody = z.infer<typeof updateSupplierBodySchema>;
export type CreateDictionaryBody = z.infer<typeof createDictionaryBodySchema>;
export type UpdateDictionaryBody = z.infer<typeof updateDictionaryBodySchema>;
export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;
export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

export const masterPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      tab: z.enum(MASTER_RESOURCES).default('departments'),
      q: z.string().trim().max(100).optional(),
      edit: z.string().trim().max(160).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type MasterPageQuery = z.infer<typeof masterPageQuerySchema>;

const checkboxSchema = z.preprocess((v) => v === true || v === 'true' || v === '1' || v === 'on', z.boolean());

/** 表单隐藏域 expectedVersion 可缺省/空串（新增场景）；有值时必须是正整数。 */
const optionalExpectedVersion = z.preprocess(
  (v) => (v === '' || v === undefined || v === null ? undefined : v),
  expectedVersionSchema.optional(),
);

export const departmentFormSchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(100),
    contactName: z.string().trim().max(100).default(''),
    contactPhone: z.string().trim().max(40).default(''),
    description: z.string().trim().max(500).default(''),
    sortOrder: sortOrderSchema.default(0),
    isActive: checkboxSchema,
    expectedVersion: optionalExpectedVersion,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export const staffFormSchema = z
  .object({
    employeeNo: codeSchema,
    name: z.string().trim().min(1).max(100),
    departmentId: z.string().trim().max(64).default(''),
    title: z.string().trim().max(100).default(''),
    phone: z.string().trim().max(40).default(''),
    email: emailSchema.default(''),
    isActive: checkboxSchema,
    expectedVersion: optionalExpectedVersion,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export const supplierFormSchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    contactName: z.string().trim().max(100).default(''),
    contactPhone: z.string().trim().max(40).default(''),
    email: emailSchema.default(''),
    address: z.string().trim().max(300).default(''),
    isActive: checkboxSchema,
    expectedVersion: optionalExpectedVersion,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export const dictionaryFormSchema = z
  .object({
    category: dictCategorySchema,
    code: dictCodeSchema,
    label: z.string().trim().min(1).max(100),
    sortOrder: sortOrderSchema.default(0),
    isActive: checkboxSchema,
    expectedVersion: optionalExpectedVersion,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export const categoryFormSchema = z
  .object({
    id: categoryIdSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).default(''),
    sortOrder: sortOrderSchema.default(0),
    ledgerType: z.enum(ASSET_LEDGER_TYPES).default('medical'),
    isActive: checkboxSchema,
    expectedVersion: optionalExpectedVersion,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export const deactivateFormSchema = z
  .object({ expectedVersion: expectedVersionSchema, _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();

export type DepartmentForm = z.infer<typeof departmentFormSchema>;
export type StaffForm = z.infer<typeof staffFormSchema>;
export type SupplierForm = z.infer<typeof supplierFormSchema>;
export type DictionaryForm = z.infer<typeof dictionaryFormSchema>;
export type CategoryForm = z.infer<typeof categoryFormSchema>;
export type DeactivateForm = z.infer<typeof deactivateFormSchema>;
