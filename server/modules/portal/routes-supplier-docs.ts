/**
 * portal 供应商协同单据 API（院内；portal:read 读 / portal:write 写）：订单/合同/发票/留言/反馈。
 * 从 routes-supplier-admin.ts 拆出，保持单文件 ≤400 行。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  contractListResponseSchema,
  contractResponseSchema,
  emptyQuerySchema,
  errorResponses,
  feedbackListResponseSchema,
  feedbackResponseSchema,
  invoiceListResponseSchema,
  invoiceResponseSchema,
  messageListResponseSchema,
  messageResponseSchema,
  orderListResponseSchema,
  orderResponseSchema,
} from './schema.js';
import {
  contractIdParamSchema,
  createContractBodySchema,
  createInvoiceBodySchema,
  createOrderBodySchema,
  feedbackIdParamSchema,
  handleFeedbackBodySchema,
  invoiceIdParamSchema,
  invoiceTransitionBodySchema,
  listContractsQuerySchema,
  listFeedbackQuerySchema,
  listInvoicesQuerySchema,
  listMessagesQuerySchema,
  listOrdersQuerySchema,
  messageIdParamSchema,
  orderIdParamSchema,
  orderTransitionBodySchema,
  replyMessageBodySchema,
} from './schema-supplier.js';
import type { RequestCtx } from './service.js';
import type { PortalSupplierService } from './service-supplier.js';

export interface PortalSupplierDocsRouteDeps {
  readonly portalSupplierService: PortalSupplierService;
}

function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

const TAGS = ['portal'];
const EMPTY_QUERY = emptyQuerySchema;

export async function registerPortalSupplierDocsRoutes(app: AppServer, deps: PortalSupplierDocsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const sup = deps.portalSupplierService;

  // ---- 订单 ----
  typed.get(
    `${API_PREFIX}/portal/orders`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '供应商订单列表（supplierId/status/q 筛选 + 分页）',
        querystring: listOrdersQuerySchema,
        response: { 200: orderListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await sup.listOrders({ supplierId: q.supplierId, status: q.status, q: q.q, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/orders`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建供应商协同订单（orderNo 唯一；金额字符串；状态 pending）',
        body: createOrderBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: orderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await sup.createOrder(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/orders/:id/transition`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '订单状态流转（pending→confirmed→shipped→delivered；pending/confirmed→cancelled；expectedVersion 乐观锁）',
        params: orderIdParamSchema,
        body: orderTransitionBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: orderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await sup.transitionOrder(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  // ---- 合同 ----
  typed.get(
    `${API_PREFIX}/portal/contracts`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '供应商合同列表（supplierId/status/q 筛选 + 分页）',
        querystring: listContractsQuerySchema,
        response: { 200: contractListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await sup.listContracts({ supplierId: q.supplierId, status: q.status, q: q.q, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/contracts`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建供应商协同合同（contractNo 唯一；结束日不得早于开始日）',
        body: createContractBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: contractResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await sup.createContract(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  // ---- 发票 ----
  typed.get(
    `${API_PREFIX}/portal/invoices`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '供应商发票列表（supplierId/status/q 筛选 + 分页）',
        querystring: listInvoicesQuerySchema,
        response: { 200: invoiceListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await sup.listInvoices({ supplierId: q.supplierId, status: q.status, q: q.q, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/invoices`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '代供应商提交发票（invoiceNo 唯一；orderId 必须属于同一供应商）',
        body: createInvoiceBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: invoiceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await sup.submitInvoice(requirePrincipal(req), req.body.supplierId, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/invoices/:id/transition`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '发票状态流转（submitted→verified→paid；submitted/verified→rejected；expectedVersion 乐观锁）',
        params: invoiceIdParamSchema,
        body: invoiceTransitionBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: invoiceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await sup.transitionInvoice(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  // ---- 留言 ----
  typed.get(
    `${API_PREFIX}/portal/messages`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '供应商协同留言列表（supplierId 筛选 + rootsOnly 仅主题 + 分页）',
        querystring: listMessagesQuerySchema,
        response: { 200: messageListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await sup.listMessages({
        supplierId: q.supplierId,
        rootsOnly: q.rootsOnly === 'true',
        limit: q.pageSize,
        offset: (q.page - 1) * q.pageSize,
      });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/messages/:id/replies`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '院内员工回复供应商留言（主题状态 → replied；已关闭 422）',
        params: messageIdParamSchema,
        body: replyMessageBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: messageResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await sup.replyMessage(requirePrincipal(req), req.params.id, 'staff', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  // ---- 反馈 ----
  typed.get(
    `${API_PREFIX}/portal/feedback`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '供应商反馈列表（supplierId/status 筛选 + 分页）',
        querystring: listFeedbackQuerySchema,
        response: { 200: feedbackListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await sup.listFeedback({ supplierId: q.supplierId, status: q.status, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/feedback/:id/actions`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '处理供应商反馈（open→processing→resolved→closed；expectedVersion 乐观锁）',
        params: feedbackIdParamSchema,
        body: handleFeedbackBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: feedbackResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await sup.handleFeedback(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
