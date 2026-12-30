/**
 * finance 合同 API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）。
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 * 路径顺序：静态段在 :id 之前注册；子资源 /:id/changes 在 /:id 路由前注册。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  contractChangeResponseSchema,
  contractDetailResponseSchema,
  contractIdParamSchema,
  contractListResponseSchema,
  contractResponseSchema,
  contractStatusBodySchema,
  createContractBodySchema,
  createContractChangeBodySchema,
  emptyQuerySchema,
  listContractsQuerySchema,
  updateContractBodySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FinanceRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['finance'];

export async function registerContractRoutes(app: AppServer, deps: FinanceRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.financeService;

  typed.get(
    `${API_PREFIX}/finance/contracts`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '合同台账列表（q 搜索 + 类型/状态筛选 + 服务端分页；含到期预警）',
        querystring: listContractsQuerySchema,
        response: { 200: contractListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listContracts(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/contracts`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建合同（version=1；同事务审计/outbox）',
        body: createContractBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: contractResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createContract(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/finance/contracts/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '合同详情（含变更记录列表与关联发票列表）',
        params: contractIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: contractDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const detail = await svc.getContractDetail(requirePrincipal(req), req.params.id);
      return ok(detail);
    },
  );

  typed.put(
    `${API_PREFIX}/finance/contracts/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑合同（expectedVersion 乐观锁；已归档 422 只读）',
        params: contractIdParamSchema,
        body: updateContractBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: contractResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateContract(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/contracts/:id/status`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '合同状态动作（mark_partially_invoiced/mark_fully_invoiced/mark_expiring/archive/reopen；expectedVersion 乐观锁）',
        params: contractIdParamSchema,
        body: contractStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: contractResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.changeContractStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/contracts/:id/changes`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增合同变更记录（金额变更且金额增减≠0 时同步调整合同金额；同事务审计/outbox）',
        params: contractIdParamSchema,
        body: createContractChangeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: contractChangeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createContractChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
