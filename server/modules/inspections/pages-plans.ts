/**
 * inspections SSR 页面（巡检计划）：/inspections/plans*。
 * 视图模型在 service 预计算，模板只展示；写请求由全局守卫强制 CSRF，非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  planFormSchema,
  planListPageQuerySchema,
  planStatusFormSchema,
  type PlanForm,
  type PlanListPageQuery,
} from './schema.js';
import type { InspectionsService } from './service.js';
import type { PlanFormVm } from './page-model.js';
import {
  FORM_QUERY,
  applyRawValues,
  baseVm,
  createPageKit,
  isFormPost,
  messageOf,
  reqCtx,
  statusOf,
  type FormRequest,
} from './pages-helpers.js';

export interface InspectionPlanPagesDeps {
  readonly inspectionsService: InspectionsService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

export async function registerInspectionPlanPages(app: AppInstance, deps: InspectionPlanPagesDeps): Promise<void> {
  const svc = deps.inspectionsService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415, action } = createPageKit(env);
    // ================= 巡检计划 =================
    app.get(
      '/inspections/plans',
      {
        config: { permission: PERMISSIONS.INSPECTION_READ },
        schema: { tags: ['pages'], summary: 'SSR 巡检计划列表（状态/周期筛选 + 分页）', querystring: planListPageQuerySchema },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const parsed = planListPageQuerySchema.safeParse(req.query ?? {});
        const query: PlanListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
        const vm = await svc.plansPage(principal, query);
        return viewPage(reply, 'pages/inspections-plans', { ...baseVm(env, '巡检计划 · MEDTECH OS v2'), ...vm });
      },
    );
  
    app.get(
      '/inspections/plans/new',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 新建巡检计划表单', querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const vm = await svc.planNewPage(principal);
        return viewPage(reply, 'pages/inspections-plan-form', { ...baseVm(env, '新建巡检计划 · MEDTECH OS v2'), ...vm, error: null });
      },
    );
  
    app.post(
      '/inspections/plans',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 创建巡检计划表单提交', querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const r = req as unknown as FormRequest;
        if (!isFormPost(r)) return plain415(reply);
        const renderErr = async (code: number, message: string): Promise<unknown> => {
          const vm = await svc.planNewPage(principal);
          return viewPage(reply, 'pages/inspections-plan-form', { ...baseVm(env, '新建巡检计划 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as PlanFormVm, r.body), error: message }, code);
        };
        const parsed = planFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return renderErr(400, '请检查必填项与格式（计划名称、设备、巡检项必填；每行一个巡检项）');
        try {
          const out = await svc.savePlanForm(principal, parsed.data, {}, reqCtx(r));
          return reply.redirect(`/inspections/plans/${out.item.id}`);
        } catch (err) {
          return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
        }
      },
    );
  
    app.get(
      '/inspections/plans/:id',
      {
        config: { permission: PERMISSIONS.INSPECTION_READ },
        schema: { tags: ['pages'], summary: 'SSR 巡检计划详情（含巡检项与启停入口）', querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const { id } = req.params as { id: string };
        try {
          const vm = await svc.planDetailPage(principal, id);
          return viewPage(reply, 'pages/inspections-plan-detail', { ...baseVm(env, '巡检计划详情 · MEDTECH OS v2'), ...vm });
        } catch (err) {
          if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '巡检计划不存在 · MEDTECH OS v2', messageOf(err, '巡检计划不存在'), '/inspections/plans');
          throw err;
        }
      },
    );
  
    app.get(
      '/inspections/plans/:id/edit',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 编辑巡检计划表单', querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const { id } = req.params as { id: string };
        try {
          const vm = await svc.planEditPage(principal, id);
          return viewPage(reply, 'pages/inspections-plan-form', { ...baseVm(env, '编辑巡检计划 · MEDTECH OS v2'), ...vm, error: null });
        } catch (err) {
          return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该巡检计划'), `/inspections/plans/${id}`);
        }
      },
    );
  
    app.post(
      '/inspections/plans/:id',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 保存巡检计划修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const r = req as unknown as FormRequest;
        const { id } = req.params as { id: string };
        if (!isFormPost(r)) return plain415(reply);
        const renderErr = async (code: number, message: string): Promise<unknown> => {
          try {
            const vm = await svc.planEditPage(principal, id);
            return viewPage(reply, 'pages/inspections-plan-form', { ...baseVm(env, '编辑巡检计划 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as PlanFormVm, r.body), error: message }, code);
          } catch {
            return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/inspections/plans/${id}`);
          }
        };
        const parsed = planFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return renderErr(400, '请检查必填项与格式（计划名称、设备、巡检项必填；每行一个巡检项）');
        const form: PlanForm = parsed.data;
        try {
          if (form.expectedVersion === undefined) throw new Error('缺少 expectedVersion');
          const out = await svc.savePlanForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
          return reply.redirect(`/inspections/plans/${out.item.id}`);
        } catch (err) {
          return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
        }
      },
    );
  
    app.post(
      '/inspections/plans/:id/status',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 启用/停用巡检计划（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
      } as never,
      (req, reply) => {
        const { id } = req.params as { id: string };
        return action(req, reply, '计划状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/inspections/plans/${id}`, (body) => {
          const p = planStatusFormSchema.safeParse(body);
          if (!p.success) return { ok: false };
          const principal = getPrincipal(req)!;
          return { ok: true, run: () => svc.setPlanStatus(principal, id, { expectedVersion: p.data.expectedVersion, status: p.data.status, _idempotencyKey: p.data._idempotencyKey }, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
        }, (out) => `/inspections/plans/${out.item.id}`);
      },
    );
}
