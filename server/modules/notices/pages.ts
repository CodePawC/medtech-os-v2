/**
 * notices SSR 页面（薄入口：视图模型在 service 预计算，模板只展示）：
 * - GET  /notices                     列表（?readState=all|unread|read + 筛选 q/category/level/status/pinned + 分页；未读徽标）
 * - GET  /notices/new                 新建公告表单（仅 notice:write）
 * - POST /notices                     新建公告草稿（表单 POST，x-www-form-urlencoded）
 * - GET  /notices/:id                 详情（含发布/归档/标记已读/编辑入口，按权限与状态预计算）
 * - GET  /notices/:id/edit            编辑公告（已归档 422 只读）
 * - POST /notices/:id                 保存修改（隐藏 expectedVersion 乐观锁）
 * - POST /notices/:id/publish         发布（仅草稿；隐藏 expectedVersion）
 * - POST /notices/:id/archive         归档（仅已发布；隐藏 expectedVersion）
 * - POST /notices/:id/read            标记已读（幂等；所有角色可执行）
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  emptyQuerySchema,
  noticeActionFormSchema,
  noticeFormSchema,
  noticeListPageQuerySchema,
  noticeReadFormSchema,
  type NoticeForm,
  type NoticeListPageQuery,
} from './schema.js';
import type { NoticesService, RequestCtx } from './service.js';
import type { NoticeFormVm } from './page-model.js';

export interface NoticesPagesDeps {
  readonly noticesService: NoticesService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

interface FormRequest {
  readonly ip?: string;
  readonly id: string;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
  readonly params: unknown;
  readonly query: unknown;
}

function isFormPost(req: FormRequest): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().includes('application/x-www-form-urlencoded');
}

function reqCtx(req: FormRequest): RequestCtx {
  return { ip: req.ip, requestId: req.id };
}

function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: number }).status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : fallback;
}

function messageOf(err: unknown, fallback: string): string {
  const msg = (err as { message?: string }).message;
  return msg || fallback;
}

function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
    showNoticesNav: true,
    showWorkordersNav: true,
    navKey: 'notices',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      noticesCss: '/public/css/notices.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

const NO_STORE = 'no-store';
const FORM_QUERY = { querystring: emptyQuerySchema } as const;

/** 把已提交的扁平表单值回填到表单字段（仅用于错误回显；不信任为业务值）。 */
function applyRawValues(form: NoticeFormVm, body: unknown): NoticeFormVm {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string') raw[k] = v;
    }
  }
  return {
    ...form,
    fields: form.fields.map((f) => {
      if (raw[f.name] === undefined || f.readOnly) return f;
      const next = { ...f, value: raw[f.name] as string };
      if (f.type === 'select' && f.options.length > 0) {
        return { ...next, options: f.options.map((o) => ({ ...o, selected: o.value === next.value })) };
      }
      return next;
    }),
  };
}

export async function registerNoticesPages(app: AppInstance, deps: NoticesPagesDeps): Promise<void> {
  const svc = deps.noticesService;
  const env = deps.env ?? app.env;
  type PageReply = {
    status: (code: number) => PageReply;
    header: (k: string, v: string) => PageReply;
    view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
    type: (t: string) => PageReply;
    send: (b: string) => unknown;
    redirect: (url: string, code?: number) => unknown;
  };
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);

  app.get(
    '/notices',
    {
      config: { permission: PERMISSIONS.NOTICE_READ },
      schema: { tags: ['pages'], summary: 'SSR 公告列表（已读/未读/全部 + 分类/级别/状态/置顶筛选 + 分页 + 未读徽标）', querystring: noticeListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = noticeListPageQuerySchema.safeParse(req.query ?? {});
      const query: NoticeListPageQuery = parsed.success ? parsed.data : { readState: 'all', page: 1, pageSize: 20 };
      const vm = await svc.listPage(principal, query);
      return viewPage(reply, 'pages/notices-list', { ...baseVm(env, '通知公告 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/notices/new',
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建公告表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newPage(principal);
      return viewPage(reply, 'pages/notices-form', { ...baseVm(env, '新建公告 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/notices',
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建公告表单提交（保存草稿）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newPage(principal);
        return viewPage(reply, 'pages/notices-form', { ...baseVm(env, '新建公告 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as NoticeFormVm, r.body), error: message }, code);
      };
      const parsed = noticeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（标题 1–200 字；正文不超过 5000 字；失效时间不得早于发布时间）');
      try {
        const out = await svc.saveForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/notices/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/notices/:id',
    {
      config: { permission: PERMISSIONS.NOTICE_READ },
      schema: { tags: ['pages'], summary: 'SSR 公告详情（发布/归档/标记已读/编辑入口按权限与状态预计算）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.detailPage(principal, id);
        return viewPage(reply, 'pages/notices-detail', { ...baseVm(env, '公告详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '公告不存在 · MEDTECH OS v2', messageOf(err, '公告不存在'), '/notices');
        throw err;
      }
    },
  );

  app.get(
    '/notices/:id/edit',
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑公告表单（已归档 422 只读）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editPage(principal, id);
        return viewPage(reply, 'pages/notices-form', { ...baseVm(env, '编辑公告 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该公告'), `/notices/${id}`);
      }
    },
  );

  app.post(
    '/notices/:id',
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存公告修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editPage(principal, id);
          return viewPage(reply, 'pages/notices-form', { ...baseVm(env, '编辑公告 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as NoticeFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/notices/${id}`);
        }
      };
      const parsed = noticeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（标题 1–200 字；正文不超过 5000 字；失效时间不得早于发布时间）');
      const form: NoticeForm = parsed.data;
      try {
        if (form.expectedVersion === undefined) throw new Error('缺少 expectedVersion');
        const out = await svc.saveForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/notices/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/notices/:id/publish',
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 发布公告表单（仅草稿；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = noticeActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '发布失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/notices/${id}`);
      try {
        const out = await svc.publish(principal, id, parsed.data.expectedVersion, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/notices/${out.item.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '发布失败 · MEDTECH OS v2', messageOf(err, '发布失败'), `/notices/${id}`);
      }
    },
  );

  app.post(
    '/notices/:id/archive',
    {
      config: { permission: PERMISSIONS.NOTICE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 归档公告表单（仅已发布；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = noticeActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '归档失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/notices/${id}`);
      try {
        const out = await svc.archive(principal, id, parsed.data.expectedVersion, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/notices/${out.item.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '归档失败 · MEDTECH OS v2', messageOf(err, '归档失败'), `/notices/${id}`);
      }
    },
  );

  app.post(
    '/notices/:id/read',
    {
      config: { permission: PERMISSIONS.NOTICE_READ },
      schema: { tags: ['pages'], summary: 'SSR 标记公告已读表单（幂等）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = noticeReadFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '标记失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/notices/${id}`);
      try {
        const out = await svc.markRead(principal, id, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/notices/${out.item.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '标记失败 · MEDTECH OS v2', messageOf(err, '标记失败'), `/notices/${id}`);
      }
    },
  );
}
