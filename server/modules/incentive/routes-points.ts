/**
 * incentive 积分 API 路由（薄入口）：账户汇总列表 / 流水列表 / 流水详情 / 发放 / 人工调整。
 * 发放与调整走 runCommand：账户行锁 + version + 流水只追加 + 幂等键 + 审计/outbox 同事务。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  accountListResponseSchema,
  adjustPointsBodySchema,
  awardPointsBodySchema,
  emptyQuerySchema,
  ledgerIdParamSchema,
  ledgerListResponseSchema,
  ledgerResponseSchema,
  listLedgerQuerySchema,
  listPointsQuerySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type IncentiveRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['incentive'];

export async function registerPointRoutes(app: AppServer, deps: IncentiveRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.incentiveService;

  typed.get(
    `${API_PREFIX}/repair-incentive/points`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '积分账户汇总列表（q 搜索 + 科室筛选 + 服务端分页；余额/累计获得/累计消耗）',
        querystring: listPointsQuerySchema,
        response: { 200: accountListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listAccounts(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/repair-incentive/points/ledger`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '积分流水列表（只追加；用户/类型/日期区间筛选 + 服务端分页）',
        querystring: listLedgerQuerySchema,
        response: { 200: ledgerListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listLedger(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/repair-incentive/points/ledger/:id`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '积分流水详情',
        params: ledgerIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: ledgerResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getLedger(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${API_PREFIX}/repair-incentive/points/award`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: {
        tags: TAGS,
        summary: '发放积分（指定规则或直接给分；来源+类型唯一防重复发放；规则月度上限校验；账户行锁）',
        body: awardPointsBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: ledgerResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.awardPoints(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/repair-incentive/points/adjust`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: {
        tags: TAGS,
        summary: '人工调整积分（非零整数；调整后余额不得为负；账户行锁 + version 乐观锁）',
        body: adjustPointsBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: ledgerResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.adjustPoints(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
