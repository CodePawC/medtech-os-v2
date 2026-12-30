/**
 * portal SSR 页面（薄入口）：视图模型在 service/page-model 预计算，模板只展示。
 * - 公开门户（PUBLIC_PERMISSION，匿名可读，只读，无登录跳转）：
 *   GET /portal/public                    门户首页（医院/设备科简介 + 服务指南 + 公开公告 + 联系渠道）
 *   GET /portal/public/contents/:slug     公开内容详情
 *   GET /portal/public/announcements      公开公告列表（搜索/分类/置顶/分页）
 *   GET /portal/public/announcements/:id  公开公告详情
 * - 院内管理（portal:read 读 / portal:write 写，仅 admin 写）：
 *   GET /portal                           门户内容管理
 *   GET /portal/contents/new              新建内容表单
 *   POST /portal/contents                 新建内容草稿
 *   GET /portal/contents/:id/edit         编辑内容表单
 *   POST /portal/contents/:id             保存内容修改
 *   POST /portal/contents/:id/publish     发布内容
 *   GET /portal/announcements             门户公告管理
 *   GET /portal/announcements/new         新建公告表单
 *   POST /portal/announcements            新建公告草稿
 *   GET /portal/announcements/:id/edit    编辑公告表单
 *   POST /portal/announcements/:id        保存公告修改
 *   POST /portal/announcements/:id/publish 发布公告
 *   POST /portal/announcements/:id/archive 归档公告
 *   GET /portal/contacts                  联系渠道与资质到期提醒
 *   POST /portal/contacts                 新建联系渠道
 *   GET /portal/suppliers                 供应商协同档案列表
 *   GET /portal/suppliers/:id             供应商协同档案详情（账号/资质/订单/合同/发票/留言/反馈）
 *   POST /portal/suppliers                新建供应商协同档案
 *   POST /portal/suppliers/:id/accounts   绑定账号
 *   POST /portal/suppliers/:id/qualifications 登记资质
 *   POST /portal/suppliers/:id/orders     新建订单
 *   POST /portal/suppliers/:id/contracts  新建合同
 *   POST /portal/suppliers/:id/invoices   代提交发票
 *   POST /portal/suppliers/:id/messages   院内留言
 *   POST /portal/orders/:id/transition    订单状态流转
 *   POST /portal/invoices/:id/transition  发票状态流转
 *   POST /portal/messages/:id/replies     回复留言
 *   POST /portal/feedback/:id/actions     处理反馈
 * - 供应商自助（portal:supplier；身份服务端按登录 userId 解析，不信任客户端 supplierId）：
 *   GET /portal/supplier                  供应商工作台（档案/到期提醒/计数/公告）
 *   GET /portal/supplier/profile          企业档案与资质
 *   POST /portal/supplier/qualifications  登记本企业资质
 *   GET /portal/supplier/orders           订单协同
 *   POST /portal/supplier/orders/:id/transition 订单状态流转
 *   GET /portal/supplier/contracts        合同与发票
 *   POST /portal/supplier/invoices        提交发票
 *   GET /portal/supplier/messages         留言与反馈
 *   POST /portal/supplier/messages        发起留言
 *   GET /portal/supplier/messages/:id     留言主题详情
 *   POST /portal/supplier/messages/:id/replies 回复留言
 *   POST /portal/supplier/feedback        提交反馈
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { emptyQuerySchema } from './schema.js';
import type { PortalService } from './service.js';
import type { PortalSupplierService } from './service-supplier.js';
import {
  portalListPageQuerySchema,
  portalAnnouncementPageQuerySchema,
  type PortalListPageQuery,
  type PortalAnnouncementPageQuery,
} from './schema-forms.js';
import { NO_STORE, isFormPost, reqCtx, type PageReply } from './page-types.js';

export interface PortalPagesDeps {
  readonly portalService: PortalService;
  readonly portalSupplierService: PortalSupplierService;
  readonly env?: { readonly APP_ENV?: string };
}

function baseVm(env: { readonly APP_ENV?: string } | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
    showNoticesNav: true,
    showWorkordersNav: true,
    showInspectionsNav: true,
    showLifecycleNav: true,
    showProjectsNav: true,
    showPortalNav: true,
    showFinanceNav: true,
    showIncentiveNav: true,
    showNegotiationNav: true,
    assets: {
      css: '/public/css/tokens.css',
      portalCss: '/public/css/portal.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;

export async function registerPortalPages(app: AppInstance, deps: PortalPagesDeps): Promise<void> {
  const svc = deps.portalService;
  const env = deps.env ?? app.env;
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const errorView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);

  // ================= 公开门户（匿名只读；PUBLIC_PERMISSION，不跳转登录） =================

  app.get(
    '/portal/public',
    {
      config: { permission: 'public' },
      schema: { tags: ['pages'], summary: 'SSR 公开门户首页（医院/设备科简介、服务指南、公开公告、联系渠道；匿名只读）', querystring: emptyQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      const vm = await svc.publicHomePage(principal);
      return viewPage(reply, 'pages/portal-public-home', { ...baseVm(env, '公开门户 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/portal/public/contents/:slug',
    {
      config: { permission: 'public' },
      schema: { tags: ['pages'], summary: 'SSR 公开门户内容详情（仅已发布）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const { slug } = req.params as { slug: string };
      try {
        const vm = await svc.publicContentPage(slug);
        return viewPage(reply, 'pages/portal-public-content', { ...baseVm(env, `${vm.title} · 公开门户`), ...vm });
      } catch {
        return errorView(reply, 404, '内容不存在 · 公开门户', '该公开内容不存在或尚未发布。', '/portal/public');
      }
    },
  );

  app.get(
    '/portal/public/announcements',
    {
      config: { permission: 'public' },
      schema: { tags: ['pages'], summary: 'SSR 公开公告列表（搜索/分类/置顶/分页）', querystring: portalAnnouncementPageQuerySchema },
    } as never,
    async (req, reply) => {
      const parsed = portalAnnouncementPageQuerySchema.safeParse(req.query ?? {});
      const q: PortalAnnouncementPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.publicAnnouncementsPage(q);
      return viewPage(reply, 'pages/portal-public-announcements', { ...baseVm(env, '公开公告 · 公开门户'), ...vm });
    },
  );

  app.get(
    '/portal/public/announcements/:id',
    {
      config: { permission: 'public' },
      schema: { tags: ['pages'], summary: 'SSR 公开公告详情（仅 public 受众、已发布且在有效窗口内）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.publicAnnouncementPage(id);
        return viewPage(reply, 'pages/portal-public-announcement-detail', { ...baseVm(env, `${vm.title} · 公开门户`), ...vm });
      } catch {
        return errorView(reply, 404, '公告不存在 · 公开门户', '该公告不存在或未对外发布。', '/portal/public/announcements');
      }
    },
  );

  // ================= 院内管理：门户内容（portal:read 读 / portal:write 写） =================

  app.get(
    '/portal',
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 门户内容管理（列表 + 筛选 + 分页 + 新建/编辑/发布入口）', querystring: portalListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = portalListPageQuerySchema.safeParse(req.query ?? {});
      const q: PortalListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.contentsPage(principal, q);
      return viewPage(reply, 'pages/portal-contents', { ...baseVm(env, '门户内容 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/portal/contents/new',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建门户内容表单（仅 portal:write）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.contentNewPage();
      return viewPage(reply, 'pages/portal-content-form', { ...baseVm(env, '新建门户内容 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.get(
    '/portal/contents/:id/edit',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑门户内容表单（仅 portal:write）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.contentEditPage(principal, id);
        return viewPage(reply, 'pages/portal-content-form', { ...baseVm(env, '编辑门户内容 · MEDTECH OS v2'), ...vm, error: null });
      } catch {
        return errorView(reply, 404, '无法编辑 · MEDTECH OS v2', '门户内容不存在或无权访问。', '/portal');
      }
    },
  );

  app.get(
    '/portal/announcements',
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 门户公告管理（筛选 + 分页 + 新建/编辑/发布/归档入口）', querystring: portalAnnouncementPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = portalAnnouncementPageQuerySchema.safeParse(req.query ?? {});
      const q: PortalAnnouncementPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.announcementsPage(principal, q);
      return viewPage(reply, 'pages/portal-announcements', { ...baseVm(env, '门户公告 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/portal/announcements/new',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建门户公告表单（仅 portal:write）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.announcementNewPage();
      return viewPage(reply, 'pages/portal-announcement-form', { ...baseVm(env, '新建门户公告 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.get(
    '/portal/announcements/:id/edit',
    {
      config: { permission: PERMISSIONS.PORTAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑门户公告表单（仅 portal:write；已归档只读）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.announcementEditPage(principal, id);
        return viewPage(reply, 'pages/portal-announcement-form', { ...baseVm(env, '编辑门户公告 · MEDTECH OS v2'), ...vm, error: null });
      } catch {
        return errorView(reply, 404, '无法编辑 · MEDTECH OS v2', '门户公告不存在或无权访问。', '/portal/announcements');
      }
    },
  );

  app.get(
    '/portal/contacts',
    {
      config: { permission: PERMISSIONS.PORTAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 联系渠道与资质到期提醒（portal:read）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.contactsPage(principal);
      return viewPage(reply, 'pages/portal-contacts', { ...baseVm(env, '联系渠道与到期提醒 · MEDTECH OS v2'), ...vm });
    },
  );

  // 写请求统一经 service 表单方法（表单校验、CSRF 由全局守卫负责；非表单 415）
  const { registerPortalAdminFormRoutes } = await import('./pages-admin-forms.js');
  registerPortalAdminFormRoutes(app, { portalService: svc, portalSupplierService: deps.portalSupplierService, baseVm, viewPage, errorView, env, isFormPost, reqCtx });
  const { registerPortalSupplierPages } = await import('./pages-supplier.js');
  registerPortalSupplierPages(app, { portalService: svc, portalSupplierService: deps.portalSupplierService, baseVm, viewPage, errorView, env, isFormPost, reqCtx });
}
