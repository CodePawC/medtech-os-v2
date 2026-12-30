/**
 * portal SSR 供应商自助页面：合同与发票 / 留言与反馈 / 留言详情与回复（由 pages-supplier-docs.ts 同步调用）。
 * 供应商身份一律由服务端按登录 userId 解析；跨供应商访问返回 404 页面；未绑定返回 409 页面。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { SupplierBinding } from './types.js';
import {
  rejectNonForm,
  statusOf,
  messageOf,
  type FormRequest,
  type PageReply,
} from './page-types.js';
import {
  supplierInvoiceFormSchema,
  supplierMessageFormSchema,
  supplierReplyFormSchema,
  supplierFeedbackFormSchema,
} from './schema-forms.js';
import {
  buildSupplierInvoiceForm,
  buildSupplierMessageForm,
  buildSupplierReplyForm,
  buildSupplierFeedbackForm,
  applyRawValues,
  type FormVm,
} from './page-model-forms.js';
import { buildPagination, type SelectOptionVm } from './page-model.js';
import {
  toContractCardVm,
  toInvoiceCardVm,
  toMessageCardVm,
  toFeedbackCardVm,
} from './page-model-supplier.js';
import { newSsrKey } from './page-service.js';
import {
  FORM_QUERY,
  bindingError,
  navFor,
  pageOf,
  type PortalSupplierPageDeps,
} from './pages-supplier-shared.js';

export function registerSupplierBillingPages(app: AppInstance, deps: PortalSupplierPageDeps): void {
  const svc = deps.portalService;
  const sup = deps.portalSupplierService;
  const env = deps.env;
  const { baseVm, viewPage, errorView, isFormPost, reqCtx } = deps;

  const renderErr = (
    reply: PageReply,
    template: string,
    vm: Record<string, unknown>,
    title: string,
    code: number,
    message: string,
    rawBody: unknown,
    formKey: 'form' | 'messageForm' | 'feedbackForm' = 'form',
  ): unknown => {
    const form = applyRawValues(vm[formKey] as FormVm, rawBody);
    return viewPage(reply, template, { ...baseVm(env, title), ...vm, [formKey]: form, error: message }, code);
  };

  // ================= 合同与发票 =================

  const contractsVm = async (principal: { displayName: string }, binding: SupplierBinding, query: unknown): Promise<Record<string, unknown>> => {
    const p = pageOf(query);
    const [contracts, invoices, orderList] = await Promise.all([
      sup.listContracts({ supplierId: binding.supplierId, q: p.q || undefined, limit: p.pageSize, offset: (p.page - 1) * p.pageSize }),
      sup.listInvoices({ supplierId: binding.supplierId, limit: 50, offset: 0 }),
      sup.listOrders({ supplierId: binding.supplierId, limit: 50, offset: 0 }),
    ]);
    const orderOptions: SelectOptionVm[] = orderList.items.map((o) => ({ value: o.id, label: `${o.orderNo} · ${o.title}`, selected: false }));
    return {
      binding,
      contracts: contracts.items.map(toContractCardVm),
      contractsTotal: contracts.total,
      invoices: invoices.items.map((i) => toInvoiceCardVm(i, `inv-${i.id}`)),
      invoicesTotal: invoices.total,
      filters: { q: p.q },
      pagination: buildPagination('/portal/supplier/contracts', { q: p.q }, p.page, p.pageSize, contracts.total),
      form: buildSupplierInvoiceForm(newSsrKey(), orderOptions),
      principalName: principal.displayName,
      supplierNav: navFor('contracts'),
    };
  };

  app.get(
    '/portal/supplier/contracts',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商合同与发票列表（本企业；含提交发票表单）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      try {
        const binding = await svc.requireBinding(principal);
        const vm = await contractsVm(principal, binding, req.query);
        return viewPage(reply, 'pages/portal-supplier-contracts', { ...baseVm(env, '合同与发票 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
    },
  );

  app.post(
    '/portal/supplier/invoices',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商提交发票（supplierId 由登录身份解析；orderId 必须属于本企业）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return rejectNonForm(reply);
      let binding: SupplierBinding;
      try {
        binding = await svc.requireBinding(principal);
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
      const parsed = supplierInvoiceFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) {
        try {
          const vm = await contractsVm(principal, binding, req.query);
          return renderErr(reply, 'pages/portal-supplier-contracts', vm, '合同与发票 · MEDTECH OS v2', 400, '请检查必填项与格式（到期日不得早于开票日；金额最多两位小数）', r.body);
        } catch (err) {
          return bindingError(errorView, reply, err, '/portal/supplier/contracts');
        }
      }
      try {
        const orderId = parsed.data.orderId.trim() === '' ? null : parsed.data.orderId.trim();
        await sup.submitInvoice(
          principal,
          binding.supplierId,
          {
            supplierId: binding.supplierId,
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
        return reply.redirect('/portal/supplier/contracts');
      } catch (err) {
        try {
          const vm = await contractsVm(principal, binding, req.query);
          return renderErr(reply, 'pages/portal-supplier-contracts', vm, '合同与发票 · MEDTECH OS v2', statusOf(err, 400), messageOf(err, '提交失败'), r.body);
        } catch (inner) {
          return bindingError(errorView, reply, inner, '/portal/supplier/contracts');
        }
      }
    },
  );

  // ================= 留言与反馈 =================

  const messagesVm = async (principal: { displayName: string }, binding: SupplierBinding): Promise<Record<string, unknown>> => {
    const [messages, feedback] = await Promise.all([
      sup.listMessages({ supplierId: binding.supplierId, rootsOnly: true, limit: 50, offset: 0 }),
      sup.listFeedback({ supplierId: binding.supplierId, limit: 50, offset: 0 }),
    ]);
    return {
      binding,
      messages: messages.items.map((m) => toMessageCardVm(m, '/portal/supplier/messages')),
      feedback: feedback.items.map((f) => toFeedbackCardVm(f, false, `fb-${f.id}`)),
      messageForm: buildSupplierMessageForm(newSsrKey()),
      feedbackForm: buildSupplierFeedbackForm(newSsrKey()),
      principalName: principal.displayName,
      supplierNav: navFor('messages'),
    };
  };

  app.get(
    '/portal/supplier/messages',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商留言与反馈列表（本企业；含发起留言/提交反馈表单）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      try {
        const binding = await svc.requireBinding(principal);
        const vm = await messagesVm(principal, binding);
        return viewPage(reply, 'pages/portal-supplier-messages', { ...baseVm(env, '留言与反馈 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
    },
  );

  app.post(
    '/portal/supplier/messages',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商发起留言（主题必填；senderType=supplier）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return rejectNonForm(reply);
      let binding: SupplierBinding;
      try {
        binding = await svc.requireBinding(principal);
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
      const parsed = supplierMessageFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) {
        try {
          const vm = await messagesVm(principal, binding);
          return renderErr(reply, 'pages/portal-supplier-messages', vm, '留言与反馈 · MEDTECH OS v2', 400, '请检查必填项与格式（主题 1–200 字；内容不超过 5000 字）', r.body, 'messageForm');
        } catch (err) {
          return bindingError(errorView, reply, err, '/portal/supplier/messages');
        }
      }
      try {
        await sup.postMessage(
          principal,
          binding.supplierId,
          'supplier',
          { category: parsed.data.category, subject: parsed.data.subject, body: parsed.data.body, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect('/portal/supplier/messages');
      } catch (err) {
        try {
          const vm = await messagesVm(principal, binding);
          return renderErr(reply, 'pages/portal-supplier-messages', vm, '留言与反馈 · MEDTECH OS v2', statusOf(err, 400), messageOf(err, '发送失败'), r.body, 'messageForm');
        } catch (inner) {
          return bindingError(errorView, reply, inner, '/portal/supplier/messages');
        }
      }
    },
  );

  app.post(
    '/portal/supplier/feedback',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商提交反馈（supplierId 由登录身份解析；状态 open）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return rejectNonForm(reply);
      let binding: SupplierBinding;
      try {
        binding = await svc.requireBinding(principal);
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
      const parsed = supplierFeedbackFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) {
        try {
          const vm = await messagesVm(principal, binding);
          return renderErr(reply, 'pages/portal-supplier-messages', vm, '留言与反馈 · MEDTECH OS v2', 400, '请检查必填项与格式（主题 1–200 字；内容 1–5000 字）', r.body, 'feedbackForm');
        } catch (err) {
          return bindingError(errorView, reply, err, '/portal/supplier/messages');
        }
      }
      try {
        await sup.submitFeedback(
          principal,
          binding.supplierId,
          { category: parsed.data.category, subject: parsed.data.subject, content: parsed.data.content, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect('/portal/supplier/messages');
      } catch (err) {
        try {
          const vm = await messagesVm(principal, binding);
          return renderErr(reply, 'pages/portal-supplier-messages', vm, '留言与反馈 · MEDTECH OS v2', statusOf(err, 400), messageOf(err, '提交失败'), r.body, 'feedbackForm');
        } catch (inner) {
          return bindingError(errorView, reply, inner, '/portal/supplier/messages');
        }
      }
    },
  );

  // ================= 留言详情与回复 =================

  app.get(
    '/portal/supplier/messages/:id',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商留言主题详情（主题 + 回复；仅本企业）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const binding = await svc.requireBinding(principal);
        const root = await sup.getMessageForSupplier(binding.supplierId, id);
        const rootId = root.parentId ?? root.id;
        const replies = await sup.listMessages({ supplierId: binding.supplierId, parentId: rootId, limit: 100, offset: 0 });
        const rootCard = toMessageCardVm(root, '/portal/supplier/messages');
        const replyCards = replies.items.map((m) => toMessageCardVm(m, '/portal/supplier/messages'));
        const vm = {
          binding,
          root: rootCard,
          replies: replyCards,
          replyForm: rootCard.canReply ? buildSupplierReplyForm(rootId, newSsrKey()) : null,
          error: null as string | null,
          principalName: principal.displayName,
          supplierNav: navFor('messages'),
        };
        return viewPage(reply, 'pages/portal-supplier-message-detail', { ...baseVm(env, '留言详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        return errorView(reply, statusOf(err, 404), '留言不存在 · MEDTECH OS v2', messageOf(err, '留言不存在或无权访问'), '/portal/supplier/messages');
      }
    },
  );

  app.post(
    '/portal/supplier/messages/:id/replies',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商回复本企业留言（已关闭 422）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      let binding: SupplierBinding;
      try {
        binding = await svc.requireBinding(principal);
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
      const parsed = supplierReplyFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '回复失败 · MEDTECH OS v2', '请填写回复内容（1–5000 字）', `/portal/supplier/messages/${id}`);
      try {
        await sup.replyMessage(
          principal,
          id,
          'supplier',
          { body: parsed.data.body, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
          binding.supplierId,
        );
        return reply.redirect(`/portal/supplier/messages/${id}`);
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '回复失败 · MEDTECH OS v2', messageOf(err, '回复失败'), `/portal/supplier/messages/${id}`);
      }
    },
  );
}
