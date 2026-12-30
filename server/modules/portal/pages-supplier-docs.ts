/**
 * portal SSR 供应商自助页面：订单协同（由 pages-supplier.ts 同步调用）。
 * 供应商身份一律由服务端按登录 userId 解析；跨供应商访问返回 404 页面；未绑定返回 409 页面。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { SupplierBinding } from './types.js';
import { rejectNonForm, statusOf, messageOf, type FormRequest } from './page-types.js';
import { supplierOrderTransitionFormSchema } from './schema-forms.js';
import { buildSupplierOrderTransitionForm } from './page-model-forms.js';
import { buildPagination } from './page-model.js';
import { orderStatusOptions, toOrderCardVm } from './page-model-supplier.js';
import { newSsrKey } from './page-service.js';
import {
  FORM_QUERY,
  bindingError,
  navFor,
  pageOf,
  type PortalSupplierPageDeps,
} from './pages-supplier-shared.js';
import { registerSupplierBillingPages } from './pages-supplier-billing.js';

export function registerSupplierDocPages(app: AppInstance, deps: PortalSupplierPageDeps): void {
  const svc = deps.portalService;
  const sup = deps.portalSupplierService;
  const env = deps.env;
  const { baseVm, viewPage, errorView, isFormPost, reqCtx } = deps;

  // ================= 订单协同 =================

  app.get(
    '/portal/supplier/orders',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商订单协同列表（本企业；筛选 + 分页 + 流转表单）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      try {
        const binding = await svc.requireBinding(principal);
        const p = pageOf(req.query);
        const { items, total } = await sup.listOrders({ supplierId: binding.supplierId, status: p.status || undefined, q: p.q || undefined, limit: p.pageSize, offset: (p.page - 1) * p.pageSize });
        const orders = items.map((o) => {
          const card = toOrderCardVm(o, `ord-${o.id}`);
          return {
            ...card,
            transitionForm: card.actions.length > 0
              ? buildSupplierOrderTransitionForm(o.id, card.actions.map((a) => ({ action: a.action, label: a.label })), o.version, newSsrKey())
              : null,
          };
        });
        const vm = {
          binding,
          orders,
          total,
          filters: { q: p.q, status: p.status },
          statusOptions: orderStatusOptions(p.status || undefined),
          pagination: buildPagination('/portal/supplier/orders', { q: p.q, status: p.status }, p.page, p.pageSize, total),
          principalName: principal.displayName,
          supplierNav: navFor('orders'),
        };
        return viewPage(reply, 'pages/portal-supplier-orders', { ...baseVm(env, '订单协同 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
    },
  );

  app.post(
    '/portal/supplier/orders/:id/transition',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商订单状态流转（仅本企业订单；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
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
      const parsed = supplierOrderTransitionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '流转失败 · MEDTECH OS v2', '表单参数无效，请返回重试', '/portal/supplier/orders');
      try {
        await sup.transitionOrder(
          principal,
          id,
          { action: parsed.data.action, expectedVersion: parsed.data.expectedVersion, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
          binding.supplierId,
        );
        return reply.redirect('/portal/supplier/orders');
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '流转失败 · MEDTECH OS v2', messageOf(err, '流转失败'), '/portal/supplier/orders');
      }
    },
  );

  // 合同与发票 / 留言与反馈 / 留言详情与回复（拆分为独立文件，保持每文件 ≤400 行）
  registerSupplierBillingPages(app, deps);
}
