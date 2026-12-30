/**
 * portal SSR 院内管理：订单 / 发票 / 留言 / 反馈 流转表单（由 pages-admin-forms.ts 同步调用）。
 * 写请求由全局守卫强制 CSRF；非表单提交 415；错误走 errorView（不保留表单现场，返回重试）。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { emptyQuerySchema } from './schema.js';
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
  supplierOrderTransitionFormSchema,
  invoiceTransitionFormSchema,
  supplierReplyFormSchema,
  supplierActionFormSchema,
} from './schema-forms.js';
import type { PortalService } from './service.js';
import type { PortalSupplierService } from './service-supplier.js';
import type { AppEnv } from '../../config/env.js';

export interface PortalTransitionDeps {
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

export function registerPortalTransitionRoutes(app: AppInstance, deps: PortalTransitionDeps): void {
  const sup = deps.portalSupplierService;
  const { errorView, isFormPost, reqCtx } = deps;

  app.post(
    '/portal/orders/:id/transition',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内订单状态流转（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = supplierOrderTransitionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '流转失败 · MEDTECH OS v2', '表单参数无效，请返回重试', '/portal/suppliers');
      try {
        await sup.transitionOrder(
          principal,
          id,
          { action: parsed.data.action, expectedVersion: parsed.data.expectedVersion, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect('/portal/suppliers');
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '流转失败 · MEDTECH OS v2', messageOf(err, '流转失败'), '/portal/suppliers');
      }
    },
  );

  app.post(
    '/portal/invoices/:id/transition',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内发票状态流转（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = invoiceTransitionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '流转失败 · MEDTECH OS v2', '表单参数无效，请返回重试', '/portal/suppliers');
      try {
        await sup.transitionInvoice(
          principal,
          id,
          { action: parsed.data.action, expectedVersion: parsed.data.expectedVersion, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect('/portal/suppliers');
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '流转失败 · MEDTECH OS v2', messageOf(err, '流转失败'), '/portal/suppliers');
      }
    },
  );

  app.post(
    '/portal/messages/:id/replies',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内回复供应商留言', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = supplierReplyFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '回复失败 · MEDTECH OS v2', '请填写回复内容（1–5000 字）', '/portal/suppliers');
      try {
        await sup.replyMessage(
          principal,
          id,
          'staff',
          { body: parsed.data.body, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect('/portal/suppliers');
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '回复失败 · MEDTECH OS v2', messageOf(err, '回复失败'), '/portal/suppliers');
      }
    },
  );

  app.post(
    '/portal/feedback/:id/actions',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 院内处理供应商反馈（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = supplierActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '处理失败 · MEDTECH OS v2', '表单参数无效，请返回重试', '/portal/suppliers');
      try {
        await sup.handleFeedback(
          principal,
          id,
          { action: parsed.data.action, handlingNote: parsed.data.handlingNote, expectedVersion: parsed.data.expectedVersion, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect('/portal/suppliers');
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '处理失败 · MEDTECH OS v2', messageOf(err, '处理失败'), '/portal/suppliers');
      }
    },
  );
}
