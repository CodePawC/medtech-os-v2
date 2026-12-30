/**
 * projects SSR 页面（项目台账 / 重点项目监控）：薄入口（视图模型在 service/page-model 预计算，模板只展示）：
 * - GET  /projects                         项目台账列表（筛选 + 分页）
 * - GET  /projects/new                     新建项目表单
 * - POST /projects                         新建项目
 * - GET  /projects/:id                     项目详情（里程碑/周报/状态动作按权限与状态预计算）
 * - GET  /projects/:id/edit                编辑项目
 * - POST /projects/:id                     保存项目修改（expectedVersion 乐观锁）
 * - POST /projects/:id/status              项目状态动作
 * - POST /projects/:id/milestones          新增里程碑
 * - POST /projects/:id/milestones/:mid     更新里程碑
 * - POST /projects/:id/weekly-reports      提交重点项目周报
 * - GET  /key-projects                     重点项目监控（卡片/列表 + 预警）
 * 写请求由全局守卫强制 CSRF；非表单提交 415。招标页面见 pages-tender.ts。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  emptyQuerySchema,
  milestoneFormSchema,
  projectFormSchema,
  projectListPageQuerySchema,
  projectStatusFormSchema,
  weeklyReportFormSchema,
  type MilestoneForm,
  type ProjectForm,
  type WeeklyReportForm,
} from './schema.js';
import type { ProjectsPageService } from './page-service.js';
import type { ProjectFormVm } from './page-model.js';
import {
  baseVm,
  isFormPost,
  makeViewPage,
  messageOf,
  NO_STORE,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
  type PageReply,
} from './pages-helpers.js';

export interface ProjectsPagesDeps {
  readonly pagesService: ProjectsPageService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;

export async function registerProjectsPages(app: AppInstance, deps: ProjectsPagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const viewPage = makeViewPage();
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);

  // ---------- 项目台账 ----------

  app.get(
    '/projects',
    {
      config: { permission: PERMISSIONS.PROJECT_READ },
      schema: { tags: ['pages'], summary: 'SSR 项目台账列表（类型/状态/重点项目筛选 + 分页 + 进度与预警）', querystring: projectListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = projectListPageQuerySchema.safeParse(req.query ?? {});
      const query = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.listPage(principal, query);
      return viewPage(reply, 'pages/projects-list', { ...baseVm(env, '项目台账 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/projects/new',
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建项目表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newProjectPage(principal);
      return viewPage(reply, 'pages/projects-form', { ...baseVm(env, '新建项目 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/projects',
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建项目表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newProjectPage(principal);
        return viewPage(reply, 'pages/projects-form', { ...baseVm(env, '新建项目 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as ProjectFormVm, r.body), error: message }, code);
      };
      const parsed = projectFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编号 2–32 位；名称 1–200 字；金额最多 2 位小数；结束日期不得早于开始日期）');
      try {
        const out = await svc.saveProjectForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/projects/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/projects/:id',
    {
      config: { permission: PERMISSIONS.PROJECT_READ },
      schema: { tags: ['pages'], summary: 'SSR 项目详情（里程碑/周报/状态动作按权限与状态预计算）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.projectDetailPage(principal, id);
        return viewPage(reply, 'pages/projects-detail', { ...baseVm(env, '项目详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '项目不存在 · MEDTECH OS v2', messageOf(err, '项目不存在'), '/projects');
        throw err;
      }
    },
  );

  app.get(
    '/projects/:id/edit',
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑项目表单（已取消 422 只读）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editProjectPage(principal, id);
        return viewPage(reply, 'pages/projects-form', { ...baseVm(env, '编辑项目 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该项目'), `/projects/${id}`);
      }
    },
  );

  app.post(
    '/projects/:id',
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存项目修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editProjectPage(principal, id);
          return viewPage(reply, 'pages/projects-form', { ...baseVm(env, '编辑项目 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as ProjectFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/projects/${id}`);
        }
      };
      const parsed = projectFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编号 2–32 位；名称 1–200 字；金额最多 2 位小数；结束日期不得早于开始日期）');
      const form: ProjectForm = parsed.data;
      try {
        if (form.expectedVersion === undefined) throw new Error('缺少 expectedVersion');
        const out = await svc.saveProjectForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/projects/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/projects/:id/status',
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 项目状态动作（start/pause/resume/complete/cancel；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = projectStatusFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/projects/${id}`);
      try {
        const out = await svc.changeStatus(principal, id, {
          action: parsed.data.action,
          expectedVersion: parsed.data.expectedVersion,
          comment: parsed.data.comment,
        }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/projects/${out.item.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '状态变更失败 · MEDTECH OS v2', messageOf(err, '状态变更失败'), `/projects/${id}`);
      }
    },
  );

  app.post(
    '/projects/:id/milestones',
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新增里程碑', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = milestoneFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '新增里程碑失败 · MEDTECH OS v2', '请检查里程碑名称与进度（0–100）', `/projects/${id}`);
      const form: MilestoneForm = parsed.data;
      try {
        await svc.createMilestone(principal, id, {
          title: form.title,
          dueDate: form.dueDate,
          status: form.status,
          progress: form.progress,
          note: form.note,
          _idempotencyKey: form._idempotencyKey,
        }, { ...reqCtx(r), idempotencyKey: form._idempotencyKey });
        return reply.redirect(`/projects/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '新增里程碑失败 · MEDTECH OS v2', messageOf(err, '新增里程碑失败'), `/projects/${id}`);
      }
    },
  );

  app.post(
    '/projects/:id/milestones/:milestoneId',
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 更新里程碑（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id, milestoneId } = req.params as { id: string; milestoneId: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = milestoneFormSchema.safeParse(r.body ?? {});
      if (!parsed.success || parsed.data.expectedVersion === undefined) {
        return notFoundView(reply, 400, '更新里程碑失败 · MEDTECH OS v2', '请检查里程碑名称、进度（0–100）与版本', `/projects/${id}`);
      }
      try {
        await svc.updateMilestone(principal, id, milestoneId, {
          expectedVersion: parsed.data.expectedVersion,
          title: parsed.data.title,
          dueDate: parsed.data.dueDate,
          status: parsed.data.status,
          progress: parsed.data.progress,
          note: parsed.data.note,
        }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/projects/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '更新里程碑失败 · MEDTECH OS v2', messageOf(err, '更新里程碑失败'), `/projects/${id}`);
      }
    },
  );

  app.post(
    '/projects/:id/weekly-reports',
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 提交重点项目周报（仅重点项目；同一项目同一周唯一）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = weeklyReportFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '提交周报失败 · MEDTECH OS v2', '请检查周起始日、进度（0–100）与本周总结', `/projects/${id}`);
      const form: WeeklyReportForm = parsed.data;
      try {
        await svc.createWeeklyReport(principal, id, {
          weekStart: form.weekStart,
          progress: form.progress,
          riskLevel: form.riskLevel,
          summary: form.summary,
          issues: form.issues,
          nextPlan: form.nextPlan,
          _idempotencyKey: form._idempotencyKey,
        }, { ...reqCtx(r), idempotencyKey: form._idempotencyKey });
        return reply.redirect(`/projects/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '提交周报失败 · MEDTECH OS v2', messageOf(err, '提交周报失败'), `/projects/${id}`);
      }
    },
  );

  // ---------- 重点项目监控 ----------

  app.get(
    '/key-projects',
    {
      config: { permission: PERMISSIONS.PROJECT_READ },
      schema: { tags: ['pages'], summary: 'SSR 重点项目监控（卡片/列表：里程碑进度、风险级别、最新周报与预警）', querystring: projectListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = projectListPageQuerySchema.safeParse(req.query ?? {});
      const query = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.keyProjectsPage(principal, query);
      return viewPage(reply, 'pages/key-projects', { ...baseVm(env, '重点项目监控 · MEDTECH OS v2'), ...vm });
    },
  );
}
