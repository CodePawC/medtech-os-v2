/**
 * lifecycle SSR 页面（报废）：/lifecycle/scrap*（列表/新建/编辑/详情/提交/审批/驳回/处置）。
 * 视图模型在 ssr-scrap.ts 预计算；写请求由全局守卫强制 CSRF，非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  scrapDecisionFormSchema,
  scrapDisposeFormSchema,
  scrapFormSchema,
  scrapListPageQuerySchema,
  scrapSubmitFormSchema,
  type ScrapListPageQuery,
} from './schema.js';
import type { LifecycleService } from './service.js';
import * as ssr from './ssr-scrap.js';
import type { LifecycleFormVm } from './vm-forms.js';
import { withSelectValues } from './form-defaults.js';
import { FORM_QUERY, baseVm, createPageKit, isFormPost, messageOf, reqCtx, statusOf, type FormRequest } from './pages-helpers.js';

export interface LifecycleScrapPagesDeps {
  readonly lifecycleService: LifecycleService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

const SCRAP_SELECTS = ['equipmentId', 'suggestedMethod'] as const;

export async function registerLifecycleScrapPages(app: AppInstance, deps: LifecycleScrapPagesDeps): Promise<void> {
  const svc = deps.lifecycleService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415, action } = createPageKit(env);
  const base = (title: string): Record<string, unknown> => baseVm(env, title);

  app.get(
    '/lifecycle/scrap',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 报废申请列表（状态筛选 + 分页）', querystring: scrapListPageQuerySchema } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = scrapListPageQuerySchema.safeParse(req.query ?? {});
      const query: ScrapListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.scrapPage(principal, query);
      return viewPage(reply, 'pages/lifecycle-list', { ...base('报废处置 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/lifecycle/scrap/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 新建报废申请表单', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.scrapNewPage(principal);
      return viewPage(reply, 'pages/lifecycle-form', { ...base('新建报废申请 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/lifecycle/scrap/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 创建报废申请表单提交', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.scrapNewPage(principal);
        const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, SCRAP_SELECTS);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('新建报废申请 · MEDTECH OS v2'), ...vm, form, error: message }, code);
      };
      const parsed = scrapFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、报废原因必填；金额非负最多两位小数）');
      try {
        const out = await svc.saveScrapForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/lifecycle/scrap/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/lifecycle/scrap/:id',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 报废申请详情（提交/审批/驳回/处置动作 + 处置单）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.scrapDetailPage(principal, id);
        return viewPage(reply, 'pages/lifecycle-detail', { ...base('报废申请详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '报废申请不存在 · MEDTECH OS v2', messageOf(err, '报废申请不存在'), '/lifecycle/scrap');
        throw err;
      }
    },
  );

  app.get(
    '/lifecycle/scrap/:id/edit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 编辑报废申请表单（仅 draft）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await ssr.scrapEditPage(svc, principal, id);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑报废申请 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该报废申请'), `/lifecycle/scrap/${id}`);
      }
    },
  );

  app.post(
    '/lifecycle/scrap/:id/edit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 保存报废申请修改（仅 draft；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await ssr.scrapEditPage(svc, principal, id);
          const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, SCRAP_SELECTS);
          return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑报废申请 · MEDTECH OS v2'), ...vm, form, error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/lifecycle/scrap/${id}`);
        }
      };
      const parsed = scrapFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、报废原因必填；金额非负最多两位小数）');
      if (parsed.data.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion');
      try {
        const out = await svc.saveScrapForm(principal, parsed.data, { id, expectedVersion: parsed.data.expectedVersion }, reqCtx(r));
        return reply.redirect(`/lifecycle/scrap/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/lifecycle/scrap/:id/submit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 提交报废审批（draft → pending）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '提交审批失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/lifecycle/scrap/${id}`, (body) => {
        const p = scrapSubmitFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return { ok: true, run: () => svc.submitScrap(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }) };
      }, (out) => `/lifecycle/scrap/${out.item.id}`);
    },
  );

  for (const decision of ['approve', 'reject'] as const) {
    app.post(
      `/lifecycle/scrap/:id/${decision}`,
      { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: `SSR 报废审批${decision === 'approve' ? '通过' : '驳回'}（pending → ${decision === 'approve' ? 'approved' : 'rejected'}）`, querystring: FORM_QUERY.querystring } } as never,
      (req, reply) => {
        const { id } = req.params as { id: string };
        return action(req, reply, '审批失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/lifecycle/scrap/${id}`, (body) => {
          const p = scrapDecisionFormSchema.safeParse(body);
          if (!p.success) return { ok: false };
          if (decision === 'reject' && p.data.note.trim().length === 0) return { ok: false };
          const principal = getPrincipal(req)!;
          return {
            ok: true,
            run: () => svc.decideScrap(principal, id, decision === 'approve' ? 'approved' : 'rejected', p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }),
          };
        }, (out) => `/lifecycle/scrap/${out.item.id}`);
      },
    );
  }

  app.post(
    '/lifecycle/scrap/:id/dispose',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 登记报废处置（approved → disposed；同事务生成处置单）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '登记处置失败 · MEDTECH OS v2', '请填写处置日期与处置方式', `/lifecycle/scrap/${id}`, (body) => {
        const p = scrapDisposeFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return { ok: true, run: () => svc.disposeScrap(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }) };
      }, (out) => `/lifecycle/scrap/${out.item.id}`);
    },
  );
}
