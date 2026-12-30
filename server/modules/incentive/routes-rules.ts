/**
 * incentive 积分规则 API 路由（薄入口）：列表 / 详情 / 新建 / 编辑 / 启停。
 * 每条路由显式声明 config.permission 与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createRuleBodySchema,
  emptyQuerySchema,
  listRulesQuerySchema,
  ruleIdParamSchema,
  ruleListResponseSchema,
  ruleResponseSchema,
  toggleRuleBodySchema,
  updateRuleBodySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type IncentiveRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['incentive'];

export async function registerRuleRoutes(app: AppServer, deps: IncentiveRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.incentiveService;

  typed.get(
    `${API_PREFIX}/repair-incentive/rules`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '积分规则列表（q 搜索 + 分类/启用筛选 + 服务端分页）',
        querystring: listRulesQuerySchema,
        response: { 200: ruleListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listRules(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/repair-incentive/rules`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建积分规则（编码唯一；积分正整数；version=1；同事务审计/outbox）',
        body: createRuleBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: ruleResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createRule(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/repair-incentive/rules/:id`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '积分规则详情',
        params: ruleIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: ruleResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getRule(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/repair-incentive/rules/:id`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑积分规则（expectedVersion 乐观锁；编码唯一）',
        params: ruleIdParamSchema,
        body: updateRuleBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: ruleResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateRule(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/repair-incentive/rules/:id/toggle`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: {
        tags: TAGS,
        summary: '启用/停用积分规则（expectedVersion 乐观锁；停用后不可用于发放）',
        params: ruleIdParamSchema,
        body: toggleRuleBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: ruleResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.toggleRule(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
