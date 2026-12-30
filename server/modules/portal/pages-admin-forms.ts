/**
 * portal SSR 院内管理表单路由（薄入口；由 pages.ts 动态 import 后同步注册）：
 * 内容/公告/联系渠道的表单 POST；供应商协同档案与单据表单委托 pages-admin-supplier.ts；
 * 订单/发票/留言/反馈流转委托 pages-admin-transitions.ts。
 * 写请求由全局守卫强制 CSRF；非表单提交 415；错误回显通过 applyRawValues 回填表单字段。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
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
  contentCreateFormSchema,
  contentUpdateFormSchema,
  announcementAdminCreateFormSchema,
  announcementAdminUpdateFormSchema,
  announcementFormToBody,
  announcementPublishFormSchema,
  contactFormSchema,
} from './schema-forms.js';
import type { UpdateAnnouncementBody } from './schema-admin.js';
import { applyRawValues, type FormVm } from './page-model-forms.js';
import { registerPortalAdminSupplierRoutes } from './pages-admin-supplier.js';
import { registerPortalTransitionRoutes } from './pages-admin-transitions.js';

export interface PortalAdminFormDeps {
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

export function registerPortalAdminFormRoutes(app: AppInstance, deps: PortalAdminFormDeps): void {
  const svc = deps.portalService;
  const env = deps.env;
  const { baseVm, viewPage, errorView, isFormPost, reqCtx } = deps;

  // ---- 表单渲染助手：错误回显 ----
  const renderErr = (
    reply: PageReply,
    template: string,
    vm: Record<string, unknown>,
    title: string,
    code: number,
    message: string,
    rawBody: unknown,
  ): unknown => {
    const form = applyRawValues(vm.form as FormVm, rawBody);
    return viewPage(reply, template, { ...baseVm(env, title), ...vm, form, error: message }, code);
  };

  // ================= 公开门户内容（portal:write） =================

  app.post(
    '/portal/contents',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建门户内容表单提交（保存草稿）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = contentCreateFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) {
        const vm = await svc.contentNewPage();
        return renderErr(reply, 'pages/portal-content-form', { ...vm }, '新建门户内容 · MEDTECH OS v2', 400, '请检查必填项与格式（slug 2–64 位小写字母/数字/连字符；标题 1–200 字）', r.body);
      }
      try {
        const body = { ...parsed.data, _idempotencyKey: parsed.data._idempotencyKey || undefined };
        const out = await svc.createContent(principal, body, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/contents/${out.item.id}/edit`);
      } catch (err) {
        const vm = await svc.contentNewPage();
        return renderErr(reply, 'pages/portal-content-form', { ...vm }, '新建门户内容 · MEDTECH OS v2', statusOf(err, 400), messageOf(err, '保存失败'), r.body);
      }
    },
  );

  app.post(
    '/portal/contents/:id',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存门户内容修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = contentUpdateFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) {
        try {
          const vm = await svc.contentEditPage(principal, id);
          return renderErr(reply, 'pages/portal-content-form', { ...vm }, '编辑门户内容 · MEDTECH OS v2', 400, '请检查必填项与格式（slug 2–64 位小写字母/数字/连字符；标题 1–200 字）', r.body);
        } catch {
          return errorView(reply, 404, '无法保存 · MEDTECH OS v2', '门户内容不存在或无权访问。', '/portal');
        }
      }
      try {
        const out = await svc.updateContent(principal, id, { ...parsed.data, _idempotencyKey: parsed.data._idempotencyKey || undefined }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/contents/${out.item.id}/edit`);
      } catch (err) {
        try {
          const vm = await svc.contentEditPage(principal, id);
          return renderErr(reply, 'pages/portal-content-form', { ...vm }, '编辑门户内容 · MEDTECH OS v2', statusOf(err, 400), messageOf(err, '保存失败'), r.body);
        } catch {
          return errorView(reply, statusOf(err, 400), '保存失败 · MEDTECH OS v2', messageOf(err, '保存失败'), '/portal');
        }
      }
    },
  );

  app.post(
    '/portal/contents/:id/publish',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 发布门户内容（仅草稿；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = announcementPublishFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '发布失败 · MEDTECH OS v2', '表单参数无效，请返回重试', '/portal');
      try {
        const out = await svc.publishContent(principal, id, parsed.data.expectedVersion, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/contents/${out.item.id}/edit`);
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '发布失败 · MEDTECH OS v2', messageOf(err, '发布失败'), '/portal');
      }
    },
  );

  // ================= 门户公告（portal:write） =================

  app.post(
    '/portal/announcements',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建门户公告表单提交（保存草稿）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = announcementAdminCreateFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) {
        const vm = await svc.announcementNewPage();
        return renderErr(reply, 'pages/portal-announcement-form', { ...vm }, '新建门户公告 · MEDTECH OS v2', 400, '请检查必填项与格式（标题 1–200 字；失效时间不得早于发布时间）', r.body);
      }
      try {
        const body = announcementFormToBody(parsed.data);
        const out = await svc.createAnnouncement(principal, body, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/announcements/${out.item.id}/edit`);
      } catch (err) {
        const vm = await svc.announcementNewPage();
        return renderErr(reply, 'pages/portal-announcement-form', { ...vm }, '新建门户公告 · MEDTECH OS v2', statusOf(err, 400), messageOf(err, '保存失败'), r.body);
      }
    },
  );

  app.post(
    '/portal/announcements/:id',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存门户公告修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = announcementAdminUpdateFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) {
        try {
          const vm = await svc.announcementEditPage(principal, id);
          return renderErr(reply, 'pages/portal-announcement-form', { ...vm }, '编辑门户公告 · MEDTECH OS v2', 400, '请检查必填项与格式（标题 1–200 字；失效时间不得早于发布时间）', r.body);
        } catch {
          return errorView(reply, 404, '无法保存 · MEDTECH OS v2', '门户公告不存在或无权访问。', '/portal/announcements');
        }
      }
      try {
        const body = announcementFormToBody(parsed.data, parsed.data.expectedVersion) as UpdateAnnouncementBody;
        const out = await svc.updateAnnouncement(principal, id, body, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/announcements/${out.item.id}/edit`);
      } catch (err) {
        try {
          const vm = await svc.announcementEditPage(principal, id);
          return renderErr(reply, 'pages/portal-announcement-form', { ...vm }, '编辑门户公告 · MEDTECH OS v2', statusOf(err, 400), messageOf(err, '保存失败'), r.body);
        } catch {
          return errorView(reply, statusOf(err, 400), '保存失败 · MEDTECH OS v2', messageOf(err, '保存失败'), '/portal/announcements');
        }
      }
    },
  );

  app.post(
    '/portal/announcements/:id/publish',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 发布门户公告（仅草稿；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = announcementPublishFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '发布失败 · MEDTECH OS v2', '表单参数无效，请返回重试', '/portal/announcements');
      try {
        const out = await svc.publishAnnouncement(principal, id, parsed.data.expectedVersion, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect(`/portal/announcements/${out.item.id}/edit`);
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '发布失败 · MEDTECH OS v2', messageOf(err, '发布失败'), '/portal/announcements');
      }
    },
  );

  app.post(
    '/portal/announcements/:id/archive',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 归档门户公告（仅已发布；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = announcementPublishFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '归档失败 · MEDTECH OS v2', '表单参数无效，请返回重试', '/portal/announcements');
      try {
        await svc.archiveAnnouncement(principal, id, parsed.data.expectedVersion, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect('/portal/announcements');
      } catch (err) {
        return errorView(reply, statusOf(err, 422), '归档失败 · MEDTECH OS v2', messageOf(err, '归档失败'), '/portal/announcements');
      }
    },
  );

  // ================= 联系渠道（portal:write） =================

  app.post(
    '/portal/contacts',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建公开联系渠道表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return rejectNonForm(reply);
      const parsed = contactFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return errorView(reply, 400, '保存失败 · MEDTECH OS v2', '请检查必填项与格式（渠道名称 1–100 字）', '/portal/contacts');
      try {
        await svc.createContact(principal, { ...parsed.data, _idempotencyKey: parsed.data._idempotencyKey || undefined }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey || undefined });
        return reply.redirect('/portal/contacts');
      } catch (err) {
        return errorView(reply, statusOf(err, 400), '保存失败 · MEDTECH OS v2', messageOf(err, '保存失败'), '/portal/contacts');
      }
    },
  );

  // 供应商协同档案/单据表单 + 订单/发票/留言/反馈流转（拆分为独立文件，保持每文件 ≤400 行）
  registerPortalAdminSupplierRoutes(app, deps);
  registerPortalTransitionRoutes(app, deps);
}
