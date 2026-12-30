/**
 * finance 发票 API 路由（薄入口）：列表 / 详情 / 新建 / 编辑 / 状态动作（verify/reject/write_off/pay/reopen）。
 * 每条路由显式声明 config.permission 与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createInvoiceBodySchema,
  emptyQuerySchema,
  invoiceIdParamSchema,
  invoiceListResponseSchema,
  invoiceResponseSchema,
  invoiceStatusBodySchema,
  listInvoicesQuerySchema,
  updateInvoiceBodySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FinanceRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['finance'];

export async function registerInvoiceRoutes(app: AppServer, deps: FinanceRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.financeService;

  typed.get(
    `${API_PREFIX}/finance/invoices`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '发票列表（q 搜索 + 方向/状态/合同筛选 + 服务端分页）',
        querystring: listInvoicesQuerySchema,
        response: { 200: invoiceListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listInvoices(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/invoices`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记发票（销项/进项；未填税额/价税合计自动计算，均已填则校验一致；同方向发票号唯一）',
        body: createInvoiceBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: invoiceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createInvoice(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/finance/invoices/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '发票详情',
        params: invoiceIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: invoiceResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getInvoice(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/finance/invoices/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑发票（仅待核验状态可编辑；expectedVersion 乐观锁）',
        params: invoiceIdParamSchema,
        body: updateInvoiceBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: invoiceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateInvoice(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/invoices/:id/status`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '发票状态动作（verify/reject/write_off/pay/reopen；expectedVersion 乐观锁；同事务审计/outbox）',
        params: invoiceIdParamSchema,
        body: invoiceStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: invoiceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.changeInvoiceStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
