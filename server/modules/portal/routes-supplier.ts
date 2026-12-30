/**
 * portal 供应商自助 API（portal:supplier；供应商身份由服务端按登录 userId 解析，不信任客户端 supplierId）：
 * 档案/资质/公告/订单/合同/发票/留言/反馈。跨供应商访问一律 404（不泄露存在性）；写请求幂等键来自 Idempotency-Key 头。
 * 路由只做校验 → service → 统一响应包；不写 SQL、不写业务规则。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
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
  contractListResponseSchema,
  contractResponseSchema,
  qualificationListResponseSchema,
  qualificationResponseSchema,
  publicAnnouncementListResponseSchema,
  supplierProfileResponseSchema,
} from './schema.js';
import {
  orderIdParamSchema,
  orderTransitionBodySchema,
  supplierListQuerySchema,
  supplierContractListQuerySchema,
  supplierInvoiceListQuerySchema,
  supplierInvoiceCreateSchema,
  supplierMessageListQuerySchema,
  supplierMessageCreateSchema,
  supplierFeedbackListQuerySchema,
  supplierFeedbackCreateSchema,
  supplierAnnouncementsQuerySchema,
  supplierQualificationCreateSchema,
  supplierMeResponseSchema,
  messageIdParamSchema,
  replyMessageBodySchema,
} from './schema-supplier.js';
import type { RequestCtx } from './service.js';
import type { PortalService } from './service.js';
import type { PortalSupplierService } from './service-supplier.js';

export interface PortalSupplierRouteDeps {
  readonly portalService: PortalService;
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

const TAGS = ['portal-supplier'];
const EMPTY_QUERY = emptyQuerySchema;

export async function registerPortalSupplierRoutes(app: AppServer, deps: PortalSupplierRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.portalService;
  const sup = deps.portalSupplierService;

  typed.get(
    `${API_PREFIX}/portal/supplier/me`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商自助工作台（企业档案/资质/到期提醒/协作计数；按登录身份解析）',
        querystring: EMPTY_QUERY,
        response: { 200: supplierMeResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const me = await svc.supplierMe(requirePrincipal(req));
      return ok(me as never);
    },
  );

  typed.get(
    `${API_PREFIX}/portal/supplier/profile`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商本企业协同档案',
        querystring: EMPTY_QUERY,
        response: { 200: supplierProfileResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const principal = requirePrincipal(req);
      const binding = await svc.requireBinding(principal);
      const profile = await sup.supplierProfile(binding);
      return ok({ item: profile });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/supplier/announcements`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商可见公告（public + supplier 受众；已发布且在有效窗口内）',
        querystring: supplierAnnouncementsQuerySchema,
        response: { 200: publicAnnouncementListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.supplierAnnouncements({ limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/supplier/qualifications`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '本企业资质与到期状态（服务端按北京时间计算）',
        querystring: EMPTY_QUERY,
        response: { 200: qualificationListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const items = await svc.supplierQualifications(requirePrincipal(req));
      return ok({ items }, { page: 1, pageSize: items.length, total: items.length });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/supplier/qualifications`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商自助登记本企业资质（supplierId 由登录身份解析）',
        body: supplierQualificationCreateSchema,
        querystring: EMPTY_QUERY,
        response: { 200: qualificationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const principal = requirePrincipal(req);
      const binding = await svc.requireBinding(principal);
      const out = await sup.createOwnQualification(principal, binding, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/supplier/orders`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '本企业订单列表（status/q 筛选 + 分页）',
        querystring: supplierListQuerySchema,
        response: { 200: orderListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const binding = await svc.requireBinding(requirePrincipal(req));
      const q = req.query;
      const { items, total } = await sup.listOrders({ supplierId: binding.supplierId, status: q.status, q: q.q, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/supplier/orders/:id/transition`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商订单状态流转（仅本企业订单；expectedVersion 乐观锁）',
        params: orderIdParamSchema,
        body: orderTransitionBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: orderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const principal = requirePrincipal(req);
      const binding = await svc.requireBinding(principal);
      const out = await sup.transitionOrder(principal, req.params.id, req.body, reqMeta(req), binding.supplierId);
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/supplier/contracts`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '本企业合同列表（status/q 筛选 + 分页）',
        querystring: supplierContractListQuerySchema,
        response: { 200: contractListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const binding = await svc.requireBinding(requirePrincipal(req));
      const q = req.query;
      const { items, total } = await sup.listContracts({ supplierId: binding.supplierId, status: q.status, q: q.q, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/supplier/invoices`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '本企业发票列表（status/q 筛选 + 分页）',
        querystring: supplierInvoiceListQuerySchema,
        response: { 200: invoiceListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const binding = await svc.requireBinding(requirePrincipal(req));
      const q = req.query;
      const { items, total } = await sup.listInvoices({ supplierId: binding.supplierId, status: q.status, q: q.q, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/supplier/invoices`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商自助提交发票（supplierId 由登录身份解析；orderId 必须属于本企业）',
        body: supplierInvoiceCreateSchema,
        querystring: EMPTY_QUERY,
        response: { 200: invoiceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const principal = requirePrincipal(req);
      const binding = await svc.requireBinding(principal);
      const out = await sup.submitInvoice(principal, binding.supplierId, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/supplier/messages`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '本企业留言列表（rootsOnly 仅主题 + 分页）',
        querystring: supplierMessageListQuerySchema,
        response: { 200: messageListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const binding = await svc.requireBinding(requirePrincipal(req));
      const q = req.query;
      const { items, total } = await sup.listMessages({
        supplierId: binding.supplierId,
        rootsOnly: q.rootsOnly === 'true',
        limit: q.pageSize,
        offset: (q.page - 1) * q.pageSize,
      });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/supplier/messages`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商发起留言（主题必填；senderType=supplier）',
        body: supplierMessageCreateSchema,
        querystring: EMPTY_QUERY,
        response: { 200: messageResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const principal = requirePrincipal(req);
      const binding = await svc.requireBinding(principal);
      const out = await sup.postMessage(principal, binding.supplierId, 'supplier', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/supplier/messages/:id/replies`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商回复本企业留言（仅本企业主题；已关闭 422）',
        params: messageIdParamSchema,
        body: replyMessageBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: messageResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const principal = requirePrincipal(req);
      const binding = await svc.requireBinding(principal);
      const out = await sup.replyMessage(principal, req.params.id, 'supplier', req.body, reqMeta(req), binding.supplierId);
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/supplier/feedback`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '本企业反馈列表（status 筛选 + 分页）',
        querystring: supplierFeedbackListQuerySchema,
        response: { 200: feedbackListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const binding = await svc.requireBinding(requirePrincipal(req));
      const q = req.query;
      const { items, total } = await sup.listFeedback({ supplierId: binding.supplierId, status: q.status, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/supplier/feedback`,
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: {
        tags: TAGS,
        summary: '供应商提交反馈（supplierId 由登录身份解析；状态 open）',
        body: supplierFeedbackCreateSchema,
        querystring: EMPTY_QUERY,
        response: { 200: feedbackResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const principal = requirePrincipal(req);
      const binding = await svc.requireBinding(principal);
      const out = await sup.submitFeedback(principal, binding.supplierId, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
