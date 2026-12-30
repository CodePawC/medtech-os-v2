/**
 * portal SSR 院内管理：供应商协同档案页面与表单路由（由 pages-admin-forms.ts 同步调用）。
 * - GET  /portal/suppliers            档案列表（筛选 + 分页 + 新建表单）
 * - GET  /portal/suppliers/:id        档案详情（账号/资质/订单/合同/发票/留言/反馈 + 操作表单）
 * - POST /portal/suppliers            新建协同档案
 * - POST /portal/suppliers/:id/accounts|qualifications|orders|contracts|invoices|messages
 * 写请求由全局守卫强制 CSRF；非表单提交 415；错误回显通过 applyRawValues 回填表单字段。
 */
import type { AppInstance } from '../../shared/types.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import { emptyQuerySchema } from './schema.js';
import type { PortalService } from './service.js';
import type { PortalSupplierService } from './service-supplier.js';
import {
  rejectNonForm,
  statusOf,
  messageOf,
  type FormRequest,
  type PageReply,
  type ViewPageFn,
  type ErrorViewFn,
  type BaseVmFn,
} from './page-types.js';
import {
  portalListPageQuerySchema,
  supplierCreateFormSchema,
  bindAccountFormSchema,
  supplierQualificationFormSchema,
  adminOrderFormSchema,
  adminContractFormSchema,
  supplierInvoiceFormSchema,
  supplierMessageFormSchema,
  type PortalListPageQuery,
} from './schema-forms.js';
import {
  buildSupplierForm,
  buildBindAccountForm,
  buildAdminQualificationForm,
  buildAdminOrderForm,
  buildAdminContractForm,
  buildAdminInvoiceForm,
  buildAdminMessageForm,
  buildReplyForm,
  applyRawValues,
  type FormVm,
} from './page-model-forms.js';
import {
  adminNav,
  buildPagination,
  toSupplierAdminRowVm,
  toQualificationCardVm,
  type SelectOptionVm,
} from './page-model.js';
import {
  supplierStatusOptions,
  toOrderCardVm,
  toContractCardVm,
  toInvoiceCardVm,
  toMessageCardVm,
  toFeedbackCardVm,
} from './page-model-supplier.js';
import { newSsrKey } from './page-service.js';

export interface PortalAdminPageDeps {
  readonly portalService: PortalService;
  readonly portalSupplierService: PortalSupplierService;
  readonly baseVm: BaseVmFn;
  readonly viewPage: ViewPageFn;
  readonly errorView: ErrorViewFn;
  readonly env?: { readonly APP_ENV?: string };
  readonly isFormPost: (req: FormRequest) => boolean;
  readonly reqCtx: (req: FormRequest) => { ip?: string; requestId?: string; idempotencyKey?: string };
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;

export function registerPortalAdminSupplierRoutes(app: AppInstance, deps: PortalAdminPageDeps): void {
  const svc = deps.portalService;
  const sup = deps.portalSupplierService;
  const env = deps.env;
  const { baseVm, viewPage, errorView, isFormPost, reqCtx } = deps;

  app.get(
    '/portal/suppliers',
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 供应商协同档案列表（筛选 + 分页 + 新建表单）', querystring: portalListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = portalListPageQuerySchema.safeParse(req.query ?? {});
      const q: PortalListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const { items, total } = await svc.listSuppliers({ status: q.status, q: q.q, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      const vm = {
        rows: items.map(toSupplierAdminRowVm),
        total,
        filters: { q: q.q ?? '', status: q.status ?? '' },
        selects: { statusOptions: supplierStatusOptions(q.status) },
        pagination: buildPagination('/portal/suppliers', { q: q.q, status: q.status }, q.page, q.pageSize, total),
        createForm: buildSupplierForm(newSsrKey()),
        canWrite: hasPermission(principal, PERMISSIONS.PORTAL_WRITE),
        principalName: principal.displayName,
        adminNav: adminNav('suppliers'),
      };
      return viewPage(reply, 'pages/portal-suppliers', { ...baseVm(env, '供应商协同 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/portal/suppliers/:id',
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 供应商协同档案详情（账号/资质/订单/合同/发票/留言/反馈 + 操作表单）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await buildSupplierDetailVm(svc, sup, id, principal, hasPermission(principal, PERMISSIONS.PORTAL_WRITE));
        return viewPage(reply, 'pages/portal-supplier-detail', { ...baseVm(env, '供应商协同详情 · MEDTECH OS v2'), ...vm });
      } catch {
        return errorView(reply, 404, '供应商协同档案不存在 · MEDTECH OS v2', '供应商协同档案不存在或无权访问。', '/portal/suppliers');
      }
    },
  );

  app.post(
    '/portal/suppliers',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建供应商协同档案表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = supplierCreateFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '保存失败 · MEDTECH OS v2', '请检查必填项与格式（供应商编码对应主数据已启用供应商）', '/portal/suppliers');
      try {
        const out = await svc.createSupplier(principal, { ...parsed.data, _idempotencyKey: parsed.data._idempotencyKey || undefined }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/suppliers/${out.item.profile.id}`);
      } catch (err) {
        return errorView(reply, statusOf(err, 400), '保存失败 · MEDTECH OS v2', messageOf(err, '保存失败'), '/portal/suppliers');
      }
    },
  );

  app.post(
    '/portal/suppliers/:id/accounts',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 绑定供应商协同账号（按 username）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = bindAccountFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '绑定失败 · MEDTECH OS v2', '请填写待绑定登录账号', `/portal/suppliers/${id}`);
      try {
        await svc.bindAccount(principal, id, { ...parsed.data, _idempotencyKey: parsed.data._idempotencyKey || undefined }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/suppliers/${id}`);
      } catch (err) {
        return errorView(reply, statusOf(err, 400), '绑定失败 · MEDTECH OS v2', messageOf(err, '绑定失败'), `/portal/suppliers/${id}`);
      }
    },
  );

  app.post(
    '/portal/suppliers/:id/qualifications',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内登记供应商资质', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = supplierQualificationFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '登记失败 · MEDTECH OS v2', '请检查必填项与格式（到期日不得早于发证日）', `/portal/suppliers/${id}`);
      try {
        const detail = await svc.getSupplierDetail(id);
        await svc.createQualificationForSupplier(principal, detail.profile.supplierId, { ...parsed.data, _idempotencyKey: parsed.data._idempotencyKey || undefined }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/suppliers/${id}`);
      } catch (err) {
        return errorView(reply, statusOf(err, 400), '登记失败 · MEDTECH OS v2', messageOf(err, '登记失败'), `/portal/suppliers/${id}`);
      }
    },
  );

  app.post(
    '/portal/suppliers/:id/orders',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内新建供应商订单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = adminOrderFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '创建失败 · MEDTECH OS v2', '请检查必填项与格式（订单号 3–64 位；金额最多两位小数）', `/portal/suppliers/${id}`);
      try {
        const detail = await svc.getSupplierDetail(id);
        await sup.createOrder(
          principal,
          {
            supplierId: detail.profile.supplierId,
            orderNo: parsed.data.orderNo,
            title: parsed.data.title,
            amount: parsed.data.amount,
            expectedDeliveryAt: parsed.data.expectedDeliveryAt === '' ? null : parsed.data.expectedDeliveryAt,
            note: parsed.data.note,
            _idempotencyKey: parsed.data._idempotencyKey || undefined,
          },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect(`/portal/suppliers/${id}`);
      } catch (err) {
        return errorView(reply, statusOf(err, 400), '创建失败 · MEDTECH OS v2', messageOf(err, '创建失败'), `/portal/suppliers/${id}`);
      }
    },
  );

  app.post(
    '/portal/suppliers/:id/contracts',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内新建供应商合同', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = adminContractFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '创建失败 · MEDTECH OS v2', '请检查必填项与格式（结束日不得早于开始日）', `/portal/suppliers/${id}`);
      try {
        const detail = await svc.getSupplierDetail(id);
        await sup.createContract(
          principal,
          {
            supplierId: detail.profile.supplierId,
            contractNo: parsed.data.contractNo,
            title: parsed.data.title,
            amount: parsed.data.amount,
            startsOn: parsed.data.startsOn,
            endsOn: parsed.data.endsOn,
            note: parsed.data.note,
            _idempotencyKey: parsed.data._idempotencyKey || undefined,
          },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect(`/portal/suppliers/${id}`);
      } catch (err) {
        return errorView(reply, statusOf(err, 400), '创建失败 · MEDTECH OS v2', messageOf(err, '创建失败'), `/portal/suppliers/${id}`);
      }
    },
  );

  app.post(
    '/portal/suppliers/:id/invoices',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内代提交供应商发票', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = supplierInvoiceFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '提交失败 · MEDTECH OS v2', '请检查必填项与格式（到期日不得早于开票日）', `/portal/suppliers/${id}`);
      try {
        const detail = await svc.getSupplierDetail(id);
        const orderId = parsed.data.orderId.trim() === '' ? null : parsed.data.orderId.trim();
        await sup.submitInvoice(
          principal,
          detail.profile.supplierId,
          {
            supplierId: detail.profile.supplierId,
            orderId,
            invoiceNo: parsed.data.invoiceNo,
            amount: parsed.data.amount,
            issuedOn: parsed.data.issuedOn,
            dueOn: parsed.data.dueOn,
            note: parsed.data.note,
            _idempotencyKey: parsed.data._idempotencyKey || undefined,
          },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect(`/portal/suppliers/${id}`);
      } catch (err) {
        return errorView(reply, statusOf(err, 400), '提交失败 · MEDTECH OS v2', messageOf(err, '提交失败'), `/portal/suppliers/${id}`);
      }
    },
  );

  app.post(
    '/portal/suppliers/:id/messages',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内向供应商发起留言', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = supplierMessageFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '发送失败 · MEDTECH OS v2', '请检查必填项与格式（主题 1–200 字；内容不超过 5000 字）', `/portal/suppliers/${id}`);
      try {
        const detail = await svc.getSupplierDetail(id);
        await sup.postMessage(
          principal,
          detail.profile.supplierId,
          'staff',
          { category: parsed.data.category, subject: parsed.data.subject, body: parsed.data.body },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect(`/portal/suppliers/${id}`);
      } catch (err) {
        return errorView(reply, statusOf(err, 400), '发送失败 · MEDTECH OS v2', messageOf(err, '发送失败'), `/portal/suppliers/${id}`);
      }
    },
  );
}

/** 供应商详情页 VM（账号/资质/订单/合同/发票/留言/反馈 + 操作表单），供 GET 与表单错误回显复用。 */
export async function buildSupplierDetailVm(
  svc: PortalService,
  sup: PortalSupplierService,
  profileId: string,
  principal: { userId: string; displayName: string },
  canWrite: boolean,
): Promise<Record<string, unknown>> {
  const detail = await svc.getSupplierDetail(profileId);
  const sid = detail.profile.supplierId;
  const [orders, contracts, invoices, messages, feedback] = await Promise.all([
    sup.listOrders({ supplierId: sid, limit: 50, offset: 0 }),
    sup.listContracts({ supplierId: sid, limit: 50, offset: 0 }),
    sup.listInvoices({ supplierId: sid, limit: 50, offset: 0 }),
    sup.listMessages({ supplierId: sid, rootsOnly: true, limit: 50, offset: 0 }),
    sup.listFeedback({ supplierId: sid, limit: 50, offset: 0 }),
  ]);
  const orderOptions: SelectOptionVm[] = [{ value: '', label: '不关联订单', selected: true }, ...orders.items.map((o) => ({ value: o.id, label: `${o.orderNo} · ${o.title}`, selected: false }))];
  const profile = detail.profile;
  return {
    profile,
    accounts: detail.accounts,
    qualifications: detail.qualifications.map(toQualificationCardVm),
    orders: orders.items.map((o) => toOrderCardVm(o, `ord-${o.id}`)),
    contracts: contracts.items.map(toContractCardVm),
    invoices: invoices.items.map((i) => toInvoiceCardVm(i, `inv-${i.id}`)),
    messages: messages.items.map((m) => {
      const card = toMessageCardVm(m, '/portal/messages');
      return {
        ...card,
        replyForm: canWrite && card.canReply ? buildReplyForm(`/portal/messages/${m.id}/replies`, `/portal/suppliers/${profile.id}`, newSsrKey()) : null,
      };
    }),
    feedback: feedback.items.map((f) => {
      const card = toFeedbackCardVm(f, canWrite, `fb-${f.id}`);
      return { ...card, actionAction: `/portal/feedback/${f.id}/actions`, formKey: canWrite && card.actions.length > 0 ? newSsrKey() : '' };
    }),
    bindForm: buildBindAccountForm(profile, newSsrKey()),
    qualificationForm: buildAdminQualificationForm(profile, newSsrKey()),
    orderForm: buildAdminOrderForm(profile, newSsrKey()),
    contractForm: buildAdminContractForm(profile, newSsrKey()),
    invoiceForm: buildAdminInvoiceForm(profile, newSsrKey(), orderOptions),
    messageForm: buildAdminMessageForm(profile, newSsrKey()),
    canWrite,
    principalName: principal.displayName,
    adminNav: adminNav('suppliers'),
    detailHref: `/portal/suppliers/${profile.id}`,
  };
}
