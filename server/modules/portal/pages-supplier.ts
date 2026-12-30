/**
 * portal SSR 供应商自助页面（由 pages.ts 动态 import 后同步注册；薄入口）：
 * 工作台 / 企业档案与资质 / 资质登记（本文件）+ 订单 / 合同与发票 / 留言与反馈（pages-supplier-docs.ts）。
 * 供应商身份一律由服务端按登录 userId 解析（portalService.requireBinding），不信任客户端 supplierId。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { PortalService } from './service.js';
import type { PortalSupplierService } from './service-supplier.js';
import type { SupplierBinding } from './types.js';
import {
  rejectNonForm,
  statusOf,
  messageOf,
  type FormRequest,
  type PageReply,
} from './page-types.js';
import { supplierQualificationFormSchema } from './schema-forms.js';
import {
  buildSupplierQualificationForm,
  applyRawValues,
  type FormVm,
} from './page-model-forms.js';
import { toQualificationCardVm, toReminderVm } from './page-model.js';
import { newSsrKey } from './page-service.js';
import type { AnnouncementView, QualificationView, SupplierProfileView } from './schema.js';
import {
  FORM_QUERY,
  bindingError,
  navFor,
  toSupplierAnnouncementVm,
  type PortalSupplierPageDeps,
} from './pages-supplier-shared.js';
import { registerSupplierDocPages } from './pages-supplier-docs.js';

export type { PortalSupplierPageDeps };

export function registerPortalSupplierPages(app: AppInstance, deps: PortalSupplierPageDeps): void {
  const svc = deps.portalService;
  const sup = deps.portalSupplierService;
  const env = deps.env;
  const { baseVm, viewPage, errorView, isFormPost, reqCtx } = deps;

  const renderErr = (reply: PageReply, template: string, vm: Record<string, unknown>, title: string, code: number, message: string, rawBody: unknown): unknown => {
    const form = applyRawValues(vm.form as FormVm, rawBody);
    return viewPage(reply, template, { ...baseVm(env, title), ...vm, form, error: message }, code);
  };

  // ================= 工作台 =================

  app.get(
    '/portal/supplier',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商协同工作台（档案/到期提醒/计数/公告）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      try {
        const binding = await svc.requireBinding(principal);
        const [me, anns] = await Promise.all([svc.supplierMe(principal), svc.supplierAnnouncements({ limit: 5, offset: 0 })]);
        const profile = me.profile as SupplierProfileView;
        const qualifications = (me.qualifications as QualificationView[]).map(toQualificationCardVm);
        const reminders = (me.reminders as QualificationView[]).map(toReminderVm);
        const counts = me.counts as { orders: number; contracts: number; invoices: number; messages: number; feedback: number };
        const announcements = anns.items.map((r) => toSupplierAnnouncementVm(r));
        const vm = {
          binding,
          profile,
          qualifications,
          reminders,
          counts,
          announcements,
          hasAnnouncements: announcements.length > 0,
          principalName: principal.displayName,
          supplierNav: navFor('overview'),
        };
        return viewPage(reply, 'pages/portal-supplier-dashboard', { ...baseVm(env, '供应商协同工作台 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
    },
  );

  // ================= 企业档案与资质 =================

  const profileVm = async (principal: { userId: string; displayName: string }, binding: SupplierBinding): Promise<Record<string, unknown>> => {
    const [profile, quals] = await Promise.all([sup.supplierProfile(binding), svc.supplierQualifications(principal as never)]);
    return {
      binding,
      profile,
      qualifications: quals.map(toQualificationCardVm),
      form: buildSupplierQualificationForm(newSsrKey()),
      principalName: principal.displayName,
      supplierNav: navFor('profile'),
    };
  };

  app.get(
    '/portal/supplier/profile',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商企业档案与资质（含登记资质表单）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      try {
        const binding = await svc.requireBinding(principal);
        const vm = await profileVm(principal, binding);
        return viewPage(reply, 'pages/portal-supplier-profile', { ...baseVm(env, '企业档案与资质 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return bindingError(errorView, reply, err, '/portal/public');
      }
    },
  );

  app.post(
    '/portal/supplier/qualifications',
    {
      config: { permission: PERMISSIONS.PORTAL_SUPPLIER },
      schema: { tags: ['pages'], summary: 'SSR 供应商登记本企业资质（supplierId 由登录身份解析）', querystring: FORM_QUERY.querystring },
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
      const parsed = supplierQualificationFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) {
        try {
          const vm = await profileVm(principal, binding);
          return renderErr(reply, 'pages/portal-supplier-profile', vm, '企业档案与资质 · MEDTECH OS v2', 400, '请检查必填项与格式（到期日不得早于发证日）', r.body);
        } catch (err) {
          return bindingError(errorView, reply, err, '/portal/public');
        }
      }
      try {
        await sup.createOwnQualification(
          principal,
          binding,
          { ...parsed.data, _idempotencyKey: parsed.data._idempotencyKey || undefined },
          { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined },
        );
        return reply.redirect('/portal/supplier/profile');
      } catch (err) {
        try {
          const vm = await profileVm(principal, binding);
          return renderErr(reply, 'pages/portal-supplier-profile', vm, '企业档案与资质 · MEDTECH OS v2', statusOf(err, 400), messageOf(err, '登记失败'), r.body);
        } catch (inner) {
          return bindingError(errorView, reply, inner, '/portal/supplier/profile');
        }
      }
    },
  );

  // 订单 / 合同与发票 / 留言与反馈（拆分为独立文件，保持每文件 ≤400 行）
  registerSupplierDocPages(app, deps);
}
