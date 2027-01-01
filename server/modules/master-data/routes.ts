/**
 * master-data 模块 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * 五类基础档案各 3 条（列表 / 创建 / 更新）：departments / staff / suppliers / dictionaries / asset-categories。
 * 停用 = 更新 isActive=false（不物理删除）；写操作走 runCommand + expectedVersion 乐观锁 + 幂等键。
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  categoryIdParamSchema,
  categoryListResponseSchema,
  categoryResponseSchema,
  createCategoryBodySchema,
  createDepartmentBodySchema,
  createDictionaryBodySchema,
  createStaffBodySchema,
  createSupplierBodySchema,
  departmentIdParamSchema,
  departmentListResponseSchema,
  departmentResponseSchema,
  dictionaryKeyParamSchema,
  dictionaryListResponseSchema,
  dictionaryResponseSchema,
  emptyQuerySchema,
  errorResponses,
  listCategoriesQuerySchema,
  listDepartmentsQuerySchema,
  listDictionariesQuerySchema,
  listStaffQuerySchema,
  listSuppliersQuerySchema,
  staffIdParamSchema,
  staffListResponseSchema,
  staffResponseSchema,
  supplierIdParamSchema,
  supplierListResponseSchema,
  supplierResponseSchema,
  updateCategoryBodySchema,
  updateDepartmentBodySchema,
  updateDictionaryBodySchema,
  updateStaffBodySchema,
  updateSupplierBodySchema,
} from './schema.js';
import type { MasterService, RequestCtx } from './service.js';

export interface MasterRouteDeps {
  readonly masterService: MasterService;
}

function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['master-data'];

export async function registerMasterRoutes(app: AppServer, deps: MasterRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.masterService;

  // ---- 科室 ----
  typed.get(
    `${API_PREFIX}/master-data/departments`,
    {
      config: { permission: PERMISSIONS.MASTER_READ },
      schema: {
        tags: TAGS,
        summary: '科室列表（q 搜索 + isActive 筛选 + 服务端分页）',
        querystring: listDepartmentsQuerySchema,
        response: { 200: departmentListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listDepartments(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/master-data/departments`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增科室（编码唯一；写操作走命令处理器 + 幂等 + 审计/outbox 同事务）',
        body: createDepartmentBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: departmentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createDepartment(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/master-data/departments/:id`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新科室（expectedVersion 乐观锁；isActive=false 即停用）',
        params: departmentIdParamSchema,
        body: updateDepartmentBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: departmentResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.updateDepartment(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      return ok({ item: out.item });
    },
  );

  // ---- 人员 ----
  typed.get(
    `${API_PREFIX}/master-data/staff`,
    {
      config: { permission: PERMISSIONS.MASTER_READ },
      schema: {
        tags: TAGS,
        summary: '人员列表（q 搜索 + departmentId/isActive 筛选 + 服务端分页）',
        querystring: listStaffQuerySchema,
        response: { 200: staffListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listStaff(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/master-data/staff`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增人员（工号唯一；departmentId 外键校验；写操作走命令处理器）',
        body: createStaffBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: staffResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createStaff(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/master-data/staff/:id`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新人员（expectedVersion 乐观锁；isActive=false 即停用）',
        params: staffIdParamSchema,
        body: updateStaffBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: staffResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.updateStaff(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      return ok({ item: out.item });
    },
  );

  // ---- 供应商 ----
  typed.get(
    `${API_PREFIX}/master-data/suppliers`,
    {
      config: { permission: PERMISSIONS.MASTER_READ },
      schema: {
        tags: TAGS,
        summary: '供应商列表（q 搜索 + isActive 筛选 + 服务端分页）',
        querystring: listSuppliersQuerySchema,
        response: { 200: supplierListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listSuppliers(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/master-data/suppliers`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增供应商（编码唯一；写操作走命令处理器）',
        body: createSupplierBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: supplierResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createSupplier(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/master-data/suppliers/:id`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新供应商（expectedVersion 乐观锁；isActive=false 即停用）',
        params: supplierIdParamSchema,
        body: updateSupplierBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: supplierResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.updateSupplier(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      return ok({ item: out.item });
    },
  );

  // ---- 字典（复合主键 category + code） ----
  typed.get(
    `${API_PREFIX}/master-data/dictionaries`,
    {
      config: { permission: PERMISSIONS.MASTER_READ },
      schema: {
        tags: TAGS,
        summary: '字典列表（category/q 筛选 + isActive + 服务端分页）',
        querystring: listDictionariesQuerySchema,
        response: { 200: dictionaryListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listDictionaries(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/master-data/dictionaries`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增字典项（(category, code) 复合主键唯一；写操作走命令处理器）',
        body: createDictionaryBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: dictionaryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createDictionary(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/master-data/dictionaries/:category/:code`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新字典项（复合主键自定义乐观锁；isActive=false 即停用）',
        params: dictionaryKeyParamSchema,
        body: updateDictionaryBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: dictionaryResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.updateDictionary(requirePrincipal(req), req.params.category, req.params.code, req.body, reqMeta(req));
      return ok({ item: out.item });
    },
  );

  // ---- 资产分类（asset_categories，id = 分类 code，TEXT PK；ledger_type 区分医疗/非医/终端） ----
  typed.get(
    `${API_PREFIX}/master-data/asset-categories`,
    {
      config: { permission: PERMISSIONS.MASTER_READ },
      schema: {
        tags: TAGS,
        summary: '资产分类列表（q 搜索 + isActive / ledgerType 筛选 + 服务端分页）',
        querystring: listCategoriesQuerySchema,
        response: { 200: categoryListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listCategories(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/master-data/asset-categories`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增资产分类（id 即分类 code；ledgerType 默认 medical；写操作走命令处理器）',
        body: createCategoryBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: categoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createCategory(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/master-data/asset-categories/:id`,
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新资产分类（expectedVersion 乐观锁；ledgerType 缺省保留原值；isActive=false 即停用）',
        params: categoryIdParamSchema,
        body: updateCategoryBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: categoryResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.updateCategory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      return ok({ item: out.item });
    },
  );
}
