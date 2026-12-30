/**
 * inspections SSR 页面：巡检工作台 + 巡检任务（列表/新建/执行页/开始/完成/取消）。
 * 视图模型在 service 预计算，模板只展示；写请求由全局守卫强制 CSRF，非表单提交 415。
 * 其余计划/风险路由见 pages-plans.ts / pages-risks.ts。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  taskActionFormSchema,
  taskCancelFormSchema,
  taskCompleteFormSchema,
  taskFormSchema,
  taskListPageQuerySchema,
  type TaskListPageQuery,
} from './schema.js';
import type { InspectionsService } from './service.js';
import type { TaskFormVm } from './page-model.js';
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
import { registerInspectionPlanPages } from './pages-plans.js';
import { registerInspectionRiskPages } from './pages-risks.js';

export interface InspectionsPagesDeps {
  readonly inspectionsService: InspectionsService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

export async function registerInspectionsPages(app: AppInstance, deps: InspectionsPagesDeps): Promise<void> {
  const svc = deps.inspectionsService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415, action } = createPageKit(env);
  const base = (title: string): Record<string, unknown> => baseVm(env, title);

  // ================= 巡检工作台 =================
  app.get(
    '/inspections',
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: { tags: ['pages'], summary: 'SSR 巡检工作台（我的任务/计划/风险待办入口）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.workbenchPage(principal);
      return viewPage(reply, 'pages/inspections-home', { ...base('巡检工作台 · MEDTECH OS v2'), ...vm });
    },
  );

  // ================= 巡检任务 =================
  app.get(
    '/inspections/tasks',
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: { tags: ['pages'], summary: 'SSR 巡检任务列表（我的任务/状态筛选 + 分页）', querystring: taskListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = taskListPageQuerySchema.safeParse(req.query ?? {});
      const query: TaskListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.tasksPage(principal, query);
      return viewPage(reply, 'pages/inspections-tasks', { ...base('巡检任务 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/inspections/tasks/new',
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建巡检任务表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const q = (req.query ?? {}) as { planId?: string };
      const vm = await svc.taskNewPage(principal, q.planId ? { planId: q.planId } : {});
      return viewPage(reply, 'pages/inspections-task-form', { ...base('新建巡检任务 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/inspections/tasks',
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 创建巡检任务表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.taskNewPage(principal);
        return viewPage(reply, 'pages/inspections-task-form', { ...base('新建巡检任务 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as TaskFormVm, r.body), error: message }, code);
      };
      const parsed = taskFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、巡检人、任务标题、截止时间必填）');
      try {
        const out = await svc.saveTaskForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`/inspections/tasks/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/inspections/tasks/:id',
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: { tags: ['pages'], summary: 'SSR 巡检任务执行页（手机卡片化；按状态与权限预计算可执行动作）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.taskDetailPage(principal, id);
        return viewPage(reply, 'pages/inspections-task-detail', { ...base('巡检任务 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '巡检任务不存在 · MEDTECH OS v2', messageOf(err, '巡检任务不存在'), '/inspections/tasks');
        throw err;
      }
    },
  );

  app.post(
    '/inspections/tasks/:id/start',
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 开始巡检（pending → in_progress）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '开始巡检失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/inspections/tasks/${id}`, (body) => {
        const p = taskActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return { ok: true, run: () => svc.startTask(principal, id, p.data.expectedVersion, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }, (out) => `/inspections/tasks/${out.item.id}`);
    },
  );

  app.post(
    '/inspections/tasks/:id/complete',
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 完成巡检（提交全部巡检项结果；必检项不可不适用）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '完成巡检失败 · MEDTECH OS v2', '请为每个巡检项选择检查结果', `/inspections/tasks/${id}`, (body) => {
        const p = taskCompleteFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const raw = (body ?? {}) as Record<string, unknown>;
        const seqs = Object.keys(raw)
          .map((k) => /^result_(\d+)$/.exec(k))
          .filter((m): m is RegExpExecArray => m !== null)
          .map((m) => Number(m[1]))
          .sort((a, b) => a - b);
        if (seqs.length === 0) return { ok: false };
        const items = seqs.map((seq) => ({
          seq,
          result: String(raw[`result_${seq}`] ?? '') as 'ok' | 'abnormal' | 'na',
          note: typeof raw[`note_${seq}`] === 'string' ? String(raw[`note_${seq}`]).slice(0, 1000) : '',
        }));
        const principal = getPrincipal(req)!;
        const dto = { expectedVersion: p.data.expectedVersion, summary: p.data.summary, items, _idempotencyKey: p.data._idempotencyKey };
        return { ok: true, run: () => svc.completeTask(principal, id, dto, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: dto._idempotencyKey }) };
      }, (out) => `/inspections/tasks/${out.item.id}`);
    },
  );

  app.post(
    '/inspections/tasks/:id/cancel',
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 取消巡检任务', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '取消任务失败 · MEDTECH OS v2', '请填写取消原因', `/inspections/tasks/${id}`, (body) => {
        const p = taskCancelFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return { ok: true, run: () => svc.cancelTask(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }, (out) => `/inspections/tasks/${out.item.id}`);
    },
  );

  await registerInspectionPlanPages(app, { inspectionsService: svc, env });
  await registerInspectionRiskPages(app, { inspectionsService: svc, env });
}
