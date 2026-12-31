/**
 * approvals SSR 页面（薄入口：视图模型在 service 预计算，模板只展示）：
 * - GET  /approvals                        列表（状态标签 + 搜索/6 类类型/紧急度 + 服务端分页）
 * - GET  /approvals/new?type=...           发起申请（缺省 procurement_increase；声明式字段元数据驱动通用 renderer）
 * - POST /approvals                        创建（按 type 解析表单；草稿 / 提交）
 * - GET  /approvals/:id                    详情（时间线、附件、金额/手机号按权限脱敏、可执行动作、子表、打印入口）
 * - GET  /approvals/:id/edit               编辑草稿（按申请 type 渲染）
 * - POST /approvals/:id                    保存草稿 / 保存并提交（按申请 type 解析表单）
 * - GET  /approvals/:id/decide?action=...  同意/驳回表单页（快捷意见模板）
 * - POST /approvals/:id/decisions          决策提交（同 API 命令：行锁 + 状态机 + 版本 + 审计/outbox）
 * - POST /approvals/:id/submit             提交草稿
 * - POST /approvals/:id/archive            归档
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）。
 */
import type { AppInstance } from '../../shared/types.js';
import type { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import { emptyQuerySchema, newPageQuerySchema } from './schema.js';
import type { ApprovalService, RequestCtx } from './service.js';
import {
  decidePageQuerySchema,
  decisionFormSchema,
  archiveFormSchema,
  listPageQuerySchema,
  submitFormSchema,
} from './schema.js';
import { formSchemaFor, getApprovalDefinition, type ApprovalType } from './definitions/index.js';
import { APPROVAL_ERROR_CODES } from './constants.js';
import { formatFormError } from './form-errors.js';

export interface ApprovalPagesDeps {
  readonly approvalService: ApprovalService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

interface FormRequest {
  readonly ip?: string;
  readonly id: string;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
}

function isFormPost(req: FormRequest): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().includes('application/x-www-form-urlencoded');
}

function reqCtx(req: FormRequest): RequestCtx {
  return { ip: req.ip, requestId: req.id };
}

function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: number }).status;
  return typeof s === 'number' && s >= 400 && s < 500 ? s : fallback;
}

function messageOf(err: unknown, fallback: string): string {
  const msg = (err as { message?: string }).message;
  return msg || fallback;
}

function codeOf(err: unknown): string {
  return String((err as { code?: string }).code ?? '');
}

function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
    showNoticesNav: true,
    showWorkordersNav: true,
    navKey: 'approvals',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const NO_STORE = 'no-store';
/** 表单回显：把已提交的扁平字段安全转成字符串（仅用于错误回显，不信任为业务值）。 */
function flattenForm(body: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string' && k !== '_idempotencyKey' && k !== 'expectedVersion' && k !== 'type') out[k] = v;
    }
  }
  return out;
}
/** 解析表单的审批类型：优先显式 type 字段，其次当前上下文类型；非法值回退采购增配（由 schema 兜底校验）。 */
function typeOfForm(body: unknown, fallback: ApprovalType): ApprovalType {
  if (body && typeof body === 'object') {
    const t = (body as Record<string, unknown>).type;
    if (typeof t === 'string' && getApprovalDefinition(t)) return t as ApprovalType;
  }
  return fallback;
}
/** 表单模板附带隐藏域 type（渲染时已知类型，校验 schema 不含该字段）；重试时仅剔除 type，保留 intent/expectedVersion/_idempotencyKey。 */
function stripFormMeta(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body ?? {};
  const out: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  delete out.type;
  return out;
}
function parseForm(type: ApprovalType, body: unknown): { success: true; data: Record<string, unknown> } | { success: false; issues: readonly z.core.$ZodIssue[] } {
  const schema = formSchemaFor(type);
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    const retry = schema.safeParse(stripFormMeta(body));
    if (!retry.success) return { success: false, issues: retry.error.issues };
    return { success: true, data: retry.data as Record<string, unknown> };
  }
  return { success: true, data: parsed.data as Record<string, unknown> };
}

export async function registerApprovalPages(app: AppInstance, deps: ApprovalPagesDeps): Promise<void> {
  const svc = deps.approvalService;
  const env = deps.env ?? app.env;
  type PageReply = {
    status: (code: number) => PageReply;
    header: (k: string, v: string) => PageReply;
    view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
  };
  // 所有 SSR 响应（含 400/403/404/415/422 错误回显与 notFoundView）统一 Cache-Control: no-store。
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const render = (reply: PageReply, template: string, vm: Record<string, unknown>): unknown => viewPage(reply, template, vm);
  const renderError = (reply: PageReply, code: number, template: string, vm: Record<string, unknown>): unknown => viewPage(reply, template, vm, code);
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);

  app.get(
    '/approvals',
    {
      config: { permission: PERMISSIONS.APPROVAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 审批列表（状态标签 + 搜索/6 类类型/紧急度 + 分页）', querystring: listPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = listPageQuerySchema.safeParse(req.query ?? {});
      const query = parsed.success ? parsed.data : listPageQuerySchema.parse({});
      const vm = await svc.listPage(principal, query);
      return render(reply, 'pages/approvals-list', { ...baseVm(env, '审批 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/approvals/new',
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 发起审批申请（6 类声明式表单；?type= 切换，缺省采购增配）', querystring: newPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = newPageQuerySchema.safeParse(req.query ?? {});
      const type = parsed.success ? parsed.data.type : undefined;
      const vm = svc.newPage(type);
      return render(reply, 'pages/approval-form', { ...baseVm(env, '发起申请 · MEDTECH OS v2'), ...vm });
    },
  );

  app.post(
    '/approvals',
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 创建审批表单提交（6 类；草稿 / 提交）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const type = typeOfForm(r.body, 'procurement_increase');
      const parsed = parseForm(type, r.body);
      if (!parsed.success) {
        const vm = svc.newPage(type);
        return renderError(reply, 400, 'pages/approval-form', { ...baseVm(env, '发起申请 · MEDTECH OS v2'), ...vm, values: { ...(vm.values as Record<string, string>), ...flattenForm(r.body) }, error: formatFormError(type, parsed.issues) });
      }
      try {
        const out = await svc.saveForm(principal, type, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/approvals/${out.approval.id}`);
      } catch (err) {
        const vm = svc.newPage(type);
        return renderError(reply, statusOf(err, 400), 'pages/approval-form', { ...baseVm(env, '发起申请 · MEDTECH OS v2'), ...vm, values: { ...(vm.values as Record<string, string>), ...flattenForm(r.body) }, error: messageOf(err, '保存失败') });
      }
    },
  );

  app.get(
    '/approvals/:id',
    {
      config: { permission: PERMISSIONS.APPROVAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 审批详情（时间线/附件/脱敏/可执行动作/通用分组与子表）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.detailPage(principal, id);
        return render(reply, 'pages/approval-detail', { ...baseVm(env, '审批详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '审批不存在 · MEDTECH OS v2', messageOf(err, '审批申请不存在'), '/approvals');
        throw err;
      }
    },
  );

  app.get(
    '/approvals/:id/edit',
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 编辑审批草稿（按申请类型渲染声明式字段）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editPage(principal, id);
        return render(reply, 'pages/approval-form', { ...baseVm(env, '编辑草稿 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 400), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该审批'), `/approvals/${id}`);
      }
    },
  );

  app.post(
    '/approvals/:id',
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 保存草稿 / 保存并提交（按申请类型解析表单）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      // 先取当前申请类型（决定用哪套扁平表单 schema 校验）；失败回退采购增配。
      let type: ApprovalType = 'procurement_increase';
      try {
        const loaded = await svc.load(id);
        type = getApprovalDefinition(loaded.app.type) ? (loaded.app.type as ApprovalType) : 'procurement_increase';
      } catch {
        type = typeOfForm(r.body, 'procurement_increase');
      }
      const parsed = parseForm(type, r.body);
      const formVm = async (): Promise<Record<string, unknown>> => ({ ...(await svc.editPage(principal, id).catch(() => svc.newPage(type))) });
      if (!parsed.success) {
        const vm = await formVm();
        return renderError(reply, 400, 'pages/approval-form', { ...baseVm(env, '编辑草稿 · MEDTECH OS v2'), ...vm, values: { ...((vm.values as Record<string, string>) ?? {}), ...flattenForm(r.body) }, error: formatFormError(type, parsed.issues) });
      }
      const expectedVersion = parsed.data.expectedVersion as number | undefined;
      try {
        if (expectedVersion === undefined) throw new Error('缺少 expectedVersion');
        const out = await svc.saveForm(principal, type, parsed.data, { id, expectedVersion }, reqCtx(r));
        return reply.redirect(`/approvals/${out.approval.id}`);
      } catch (err) {
        const vm = await formVm();
        return renderError(reply, statusOf(err, 400), 'pages/approval-form', { ...baseVm(env, '编辑草稿 · MEDTECH OS v2'), ...vm, values: { ...((vm.values as Record<string, string>) ?? {}), ...flattenForm(r.body) }, error: messageOf(err, '保存失败') });
      }
    },
  );

  app.get(
    '/approvals/:id/print',
    {
      config: { permission: PERMISSIONS.APPROVAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 审批打印页（红头呈批表 + 通用分组/子表，按权限脱敏）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.printPage(principal, id);
        return render(reply, 'pages/approval-print', { ...baseVm(env, '打印呈批表 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '审批不存在 · MEDTECH OS v2', messageOf(err, '审批申请不存在'), '/approvals');
        throw err;
      }
    },
  );

  app.get(
    '/approvals/:id/decide',
    {
      config: { permission: PERMISSIONS.APPROVAL_DECIDE },
      schema: { tags: ['pages'], summary: 'SSR 审批决策表单页（同意/驳回 + 快捷意见模板）', querystring: decidePageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      const parsed = decidePageQuerySchema.safeParse(req.query ?? {});
      const action = parsed.success ? parsed.data.action : 'approve';
      try {
        const vm = await svc.decidePage(principal, id, action);
        return render(reply, 'pages/approval-decide', { ...baseVm(env, `${vm.actionLabel as string}审批 · MEDTECH OS v2`), ...vm });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 403), '不可审批 · MEDTECH OS v2', messageOf(err, '当前不可执行该审批动作'), `/approvals/${id}`);
      }
    },
  );

  app.post(
    '/approvals/:id/decisions',
    {
      config: { permission: PERMISSIONS.APPROVAL_DECIDE },
      schema: { tags: ['pages'], summary: 'SSR 审批决策表单提交（同意/驳回）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = decisionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '决策失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/approvals/${id}`);
      const form = parsed.data;
      try {
        if (form.action === 'reject' && form.comment.trim() === '') throw new Error('驳回必须填写审批意见');
        const out = await svc.decideFromForm(principal, id, form, reqCtx(r));
        return reply.redirect(`/approvals/${out.approval.id}`);
      } catch (err) {
        try {
          const vm = await svc.decidePage(principal, id, form.action);
          return renderError(reply, statusOf(err, 422), 'pages/approval-decide', { ...baseVm(env, `${vm.actionLabel as string}审批 · MEDTECH OS v2`), ...vm, comment: form.comment, error: messageOf(err, '提交失败') });
        } catch {
          return notFoundView(reply, statusOf(err, 422), '决策失败 · MEDTECH OS v2', messageOf(err, '提交失败'), `/approvals/${id}`);
        }
      }
    },
  );

  app.post(
    '/approvals/:id/submit',
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 提交草稿表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = submitFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return reply.status(400).header('Cache-Control', NO_STORE).redirect(`/approvals/${id}`);
      try {
        const out = await svc.submitFromForm(principal, id, parsed.data, reqCtx(r));
        return reply.redirect(`/approvals/${out.approval.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '提交失败 · MEDTECH OS v2', messageOf(err, '提交失败'), `/approvals/${id}`);
      }
    },
  );

  app.post(
    '/approvals/:id/archive',
    {
      config: { permission: PERMISSIONS.APPROVAL_ARCHIVE },
      schema: { tags: ['pages'], summary: 'SSR 归档表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = archiveFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return reply.status(400).header('Cache-Control', NO_STORE).redirect(`/approvals/${id}`);
      try {
        const out = await svc.archiveFromForm(principal, id, parsed.data, reqCtx(r));
        return reply.redirect(`/approvals/${out.approval.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '归档失败 · MEDTECH OS v2', messageOf(err, '归档失败'), `/approvals/${id}`);
      }
    },
  );
}

export { APPROVAL_ERROR_CODES, codeOf };
