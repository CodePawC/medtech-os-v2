/**
 * portal 供应商协同管理 API（院内；portal:read 读 / portal:write 写，portal:write 仅 admin）：
 * 供应商档案、账号绑定、资质登记与到期提醒、订单/合同/发票、留言回复、反馈处理。
 * 路由只做校验 → service → 统一响应包；写请求幂等键来自 Idempotency-Key 头。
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
  qualificationListResponseSchema,
  qualificationResponseSchema,
  supplierAccountResponseSchema,
  supplierDetailResponseSchema,
  supplierListResponseSchema,
} from './schema.js';
import {
  bindAccountBodySchema,
  contractIdParamSchema,
  createContractBodySchema,
  createInvoiceBodySchema,
  createOrderBodySchema,
  createQualificationBodySchema,
  createSupplierBodySchema,
  feedbackIdParamSchema,
  handleFeedbackBodySchema,
  invoiceIdParamSchema,
  invoiceTransitionBodySchema,
  listContractsQuerySchema,
  listFeedbackQuerySchema,
  listInvoicesQuerySchema,
  listMessagesQuerySchema,
  listOrdersQuerySchema,
  listQualificationsQuerySchema,
  listSuppliersQuerySchema,
  messageIdParamSchema,
  orderIdParamSchema,
  orderTransitionBodySchema,
  qualificationIdParamSchema,
  replyMessageBodySchema,
  supplierProfileIdParamSchema,
} from './schema-supplier.js';
import type { PortalService, RequestCtx } from './service.js';
import type { PortalSupplierService } from './service-supplier.js';

export interface PortalSupplierAdminRouteDeps {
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

const TAGS = ['portal'];
const EMPTY_QUERY = emptyQuerySchema;

export async function registerPortalSupplierAdminRoutes(app: AppServer, deps: PortalSupplierAdminRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.portalService;
  const sup = deps.portalSupplierService;

  // ================= 供应商协同管理（院内） =================
  typed.get(
    `${API_PREFIX}/portal/suppliers`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '供应商协同档案列表（q 搜索 + status 筛选 + 分页）',
        querystring: listSuppliersQuerySchema,
        response: { 200: supplierListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listSuppliers({ q: q.q, status: q.status, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/suppliers`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建供应商协同档案（supplierCode 对应主数据供应商；一对一）',
        body: createSupplierBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: supplierDetailResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createSupplier(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ profile: out.item.profile, accounts: out.item.accounts, qualifications: out.item.qualifications });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/suppliers/:id`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '供应商协同档案详情（含绑定账号与资质到期状态）',
        params: supplierProfileIdParamSchema,
        querystring: EMPTY_QUERY,
        response: { 200: supplierDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const d = await svc.getSupplierDetail(req.params.id);
      return ok({ profile: d.profile, accounts: d.accounts, qualifications: d.qualifications });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/suppliers/:id/accounts`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '绑定供应商协同账号（按 username；user_id 唯一；绑定后需具备 portal:supplier 权限）',
        params: supplierProfileIdParamSchema,
        body: bindAccountBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: supplierAccountResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.bindAccount(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/qualifications`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '供应商资质列表（status 筛选 + 分页；到期状态服务端按 Asia/Shanghai 今日计算）',
        querystring: listQualificationsQuerySchema,
        response: { 200: qualificationListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listAllQualifications({ status: q.status, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/portal/qualifications`,
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记供应商资质/证书（到期提醒阈值 30 天）',
        body: createQualificationBodySchema,
        querystring: EMPTY_QUERY,
        response: { 200: qualificationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createQualificationForSupplier(requirePrincipal(req), req.body.supplierId, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/portal/qualifications/reminders`,
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: {
        tags: TAGS,
        summary: '即将到期/已过期的有效资质提醒（30 天内；跨供应商，仅 portal:read）',
        querystring: EMPTY_QUERY,
        response: { 200: qualificationListResponseSchema, ...errorResponses },
      },
    },
    async () => {
      const items = await svc.listExpiringQualifications();
      return ok({ items }, { page: 1, pageSize: items.length, total: items.length });
    },
  );

}
