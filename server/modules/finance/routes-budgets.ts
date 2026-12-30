/**
 * finance 预算 API 路由（薄入口）：列表 / 详情 / 新建 / 编辑 / 状态动作（approve/start_execution/close）/ 执行登记。
 * 每条路由显式声明 config.permission 与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  budgetExecutionBodySchema,
  budgetIdParamSchema,
  budgetListResponseSchema,
  budgetResponseSchema,
  budgetStatusBodySchema,
  createBudgetBodySchema,
  emptyQuerySchema,
  listBudgetsQuerySchema,
  updateBudgetBodySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FinanceRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['finance'];

export async function registerBudgetRoutes(app: AppServer, deps: FinanceRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.financeService;

  typed.get(
    `${API_PREFIX}/finance/budgets`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '预算列表（q 搜索 + 年度/科目/状态筛选 + 服务端分页；含执行率/余额/超支预警）',
        querystring: listBudgetsQuerySchema,
        response: { 200: budgetListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listBudgets(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/budgets`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建预算（年度/科室/关联项目/科目/金额；version=1；同事务审计/outbox）',
        body: createBudgetBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: budgetResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createBudget(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/finance/budgets/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '预算详情（含执行率/余额/超支预警）',
        params: budgetIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: budgetResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getBudget(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/finance/budgets/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑预算（expectedVersion 乐观锁；已关闭 422 只读）',
        params: budgetIdParamSchema,
        body: updateBudgetBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: budgetResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateBudget(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/budgets/:id/status`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '预算状态动作（approve/start_execution/close；expectedVersion 乐观锁）',
        params: budgetIdParamSchema,
        body: budgetStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: budgetResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.changeBudgetStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/budgets/:id/executions`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记预算执行（仅 approved/executing 可登记；累加已执行金额，超过预算触发超支预警）',
        params: budgetIdParamSchema,
        body: budgetExecutionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: budgetResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.recordBudgetExecution(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
