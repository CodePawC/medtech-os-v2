/**
 * master-data SSR 页面（薄入口：视图模型在 service/page-service 预计算，模板只展示）：
 * - GET  /master-data                         基础档案分区页（?tab=departments|staff|suppliers|dictionaries|categories；?q=；?page=；?edit=）
 * - POST /master-data/:tab                    新增（表单 POST，x-www-form-urlencoded）
 * - POST /master-data/:tab/:id                更新（隐藏 expectedVersion 乐观锁）
 * - POST /master-data/:tab/:id/deactivate     停用（isActive=false，不物理删除）
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  categoryFormSchema,
  deactivateFormSchema,
  departmentFormSchema,
  dictionaryFormSchema,
  emptyQuerySchema,
  masterPageQuerySchema,
  staffFormSchema,
  supplierFormSchema,
  type MasterPageQuery,
} from './schema.js';
import { MASTER_RESOURCES, MASTER_RESOURCE_LABELS, type MasterResource } from './constants.js';
import type { MasterService, RequestCtx } from './service.js';
import { MasterPageService } from './page-service.js';
import type { FormVm } from './page-model.js';

export interface MasterPagesDeps {
  readonly masterService: MasterService;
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
    navKey: 'master-data',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      masterDataCss: '/public/css/master-data.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

const NO_STORE = 'no-store';
const FORM_QUERY = { querystring: emptyQuerySchema } as const;

function asTab(raw: unknown): MasterResource {
  return (MASTER_RESOURCES as readonly string[]).includes(String(raw)) ? (raw as MasterResource) : 'departments';
}

/** 把已提交的扁平表单值回填到表单字段（仅用于错误回显；不信任为业务值）。 */
function applyRawValues(form: FormVm, body: unknown): FormVm {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string') raw[k] = v;
    }
  }
  return {
    ...form,
    fields: form.fields.map((f) =>
      f.type === 'checkbox'
        ? { ...f, checked: raw[f.name] === 'on' || raw[f.name] === 'true' || raw[f.name] === '1' }
        : raw[f.name] !== undefined && !f.readOnly
          ? { ...f, value: raw[f.name] as string }
          : f,
    ),
  };
}

export async function registerMasterPages(app: AppInstance, deps: MasterPagesDeps): Promise<void> {
  const svc = deps.masterService;
  const pages = new MasterPageService(svc);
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
  const formError = (reply: PageReply, code: number, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, '无法保存 · MEDTECH OS v2'), message, backHref }, code);
  const renderPage = async (
    reply: PageReply,
    principal: NonNullable<ReturnType<typeof getPrincipal>>,
    query: MasterPageQuery,
    opts: { error?: string; rawBody?: unknown; status?: number } = {},
  ): Promise<unknown> => {
    const vm = await pages.masterPage(principal, query);
    if (opts.rawBody !== undefined) vm.form = applyRawValues(vm.form as FormVm, opts.rawBody);
    return viewPage(reply, 'pages/master-data', { ...baseVm(env, '基础档案 · MEDTECH OS v2'), ...vm, error: opts.error ?? null }, opts.status);
  };

  app.get(
    '/master-data',
    {
      config: { permission: PERMISSIONS.MASTER_READ },
      schema: { tags: ['pages'], summary: 'SSR 基础档案管理页（科室/人员/供应商/字典/设备分类分区 + 新增/编辑/停用）', querystring: masterPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = masterPageQuerySchema.safeParse(req.query ?? {});
      const query = parsed.success ? parsed.data : masterPageQuerySchema.parse({});
      return renderPage(reply, principal, query);
    },
  );

  // ---- 新增 ----
  app.post(
    '/master-data/:tab',
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 基础档案新增表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const tab = asTab((r.params as { tab?: string }).tab);
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const query: MasterPageQuery = { tab, page: 1, pageSize: 20 };
      try {
        if (tab === 'departments') {
          const p = departmentFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式（编码 2–32 位字母/数字/_/-）', rawBody: r.body, status: 400 });
          await pages.saveDepartmentForm(principal, p.data, undefined, reqCtx(r));
        } else if (tab === 'staff') {
          const p = staffFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式（工号 2–32 位；邮箱格式）', rawBody: r.body, status: 400 });
          await pages.saveStaffForm(principal, p.data, undefined, reqCtx(r));
        } else if (tab === 'suppliers') {
          const p = supplierFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式（编码 2–32 位；邮箱格式）', rawBody: r.body, status: 400 });
          await pages.saveSupplierForm(principal, p.data, undefined, reqCtx(r));
        } else if (tab === 'dictionaries') {
          const p = dictionaryFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式（分类小写字母开头；编码小写）', rawBody: r.body, status: 400 });
          await pages.saveDictionaryForm(principal, p.data, undefined, reqCtx(r));
        } else {
          const p = categoryFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式（分类编码小写字母开头）', rawBody: r.body, status: 400 });
          await pages.saveCategoryForm(principal, p.data, undefined, reqCtx(r));
        }
        return reply.redirect(`/master-data?tab=${tab}`);
      } catch (err) {
        return renderPage(reply, principal, query, { error: messageOf(err, '保存失败'), rawBody: r.body, status: statusOf(err, 400) });
      }
    },
  );

  // ---- 更新 ----
  app.post(
    '/master-data/:tab/:id',
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 基础档案编辑表单提交（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const params = r.params as { tab?: string; id?: string };
      const tab = asTab(params.tab);
      const id = String(params.id ?? '');
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const query: MasterPageQuery = { tab, page: 1, pageSize: 20, edit: id };
      try {
        if (tab === 'departments') {
          const p = departmentFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式', rawBody: r.body, status: 400 });
          await pages.saveDepartmentForm(principal, p.data, id, reqCtx(r));
        } else if (tab === 'staff') {
          const p = staffFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式', rawBody: r.body, status: 400 });
          await pages.saveStaffForm(principal, p.data, id, reqCtx(r));
        } else if (tab === 'suppliers') {
          const p = supplierFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式', rawBody: r.body, status: 400 });
          await pages.saveSupplierForm(principal, p.data, id, reqCtx(r));
        } else if (tab === 'dictionaries') {
          const p = dictionaryFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式', rawBody: r.body, status: 400 });
          await pages.saveDictionaryForm(principal, p.data, id, reqCtx(r));
        } else {
          const p = categoryFormSchema.safeParse(r.body ?? {});
          if (!p.success) return renderPage(reply, principal, query, { error: '请检查必填项与格式', rawBody: r.body, status: 400 });
          await pages.saveCategoryForm(principal, p.data, id, reqCtx(r));
        }
        return reply.redirect(`/master-data?tab=${tab}`);
      } catch (err) {
        const status = statusOf(err, 400);
        if (status === 404) return formError(reply, 404, messageOf(err, '基础档案记录不存在'), `/master-data?tab=${tab}`);
        return renderPage(reply, principal, query, { error: messageOf(err, '保存失败'), rawBody: r.body, status });
      }
    },
  );

  // ---- 停用 ----
  app.post(
    '/master-data/:tab/:id/deactivate',
    {
      config: { permission: PERMISSIONS.MASTER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 基础档案停用（isActive=false，不物理删除）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const params = r.params as { tab?: string; id?: string };
      const tab = asTab(params.tab);
      const id = String(params.id ?? '');
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = deactivateFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return formError(reply, 400, '表单参数无效，请返回重试', `/master-data?tab=${tab}`);
      try {
        if (tab === 'departments') await pages.deactivateDepartment(principal, id, parsed.data, reqCtx(r));
        else if (tab === 'staff') await pages.deactivateStaff(principal, id, parsed.data, reqCtx(r));
        else if (tab === 'suppliers') await pages.deactivateSupplier(principal, id, parsed.data, reqCtx(r));
        else if (tab === 'dictionaries') await pages.deactivateDictionary(principal, id, parsed.data, reqCtx(r));
        else await pages.deactivateCategory(principal, id, parsed.data, reqCtx(r));
        return reply.redirect(`/master-data?tab=${tab}`);
      } catch (err) {
        return formError(reply, statusOf(err, 400), messageOf(err, '停用失败'), `/master-data?tab=${tab}`);
      }
    },
  );
}

export { MASTER_RESOURCE_LABELS };
