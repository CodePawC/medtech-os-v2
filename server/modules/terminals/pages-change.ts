/**
 * terminals SSR 变动单页面（7 条路由，VM 在 service 预计算，模板只展示）：
 * - GET  /terminals/changes                       变动单列表
 * - GET  /terminals/changes/new                   发起变动单表单（支持 ?deviceId= 预选设备）
 * - POST /terminals/changes                       创建变动单（pending）
 * - GET  /terminals/changes/:id                   变动单详情（含批准/驳回/取消动作）
 * - POST /terminals/changes/:id/approve           批准并同事务执行设备变更
 * - POST /terminals/changes/:id/reject            驳回
 * - POST /terminals/changes/:id/cancel            取消
 */
import type { AppInstance } from '../../shared/types.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  emptyQuerySchema,
  terminalChangeActionFormSchema,
  terminalChangeFormSchema,
  terminalChangeIdParamSchema,
  terminalChangeListPageQuerySchema,
  terminalChangeNewPageQuerySchema,
  type TerminalChangeListPageQuery,
  type TerminalChangeNewPageQuery,
} from './schema.js';
import type { TerminalsService } from './service.js';
import {
  baseVm,
  createPageKit,
  isFormPost,
  messageOf,
  reqCtxOf,
  statusOf,
  type FormRequest,
  type PageKit,
  type PageReply,
} from './pages-helpers.js';

export interface TerminalsChangePagesDeps {
  readonly terminalsService: TerminalsService;
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const T_LIST = '变动单 · MEDTECH OS v2';
const T_NEW = '发起变动单 · MEDTECH OS v2';
const T_DETAIL = '变动单详情 · MEDTECH OS v2';

async function renderChangeDetail(kit: PageKit, svc: TerminalsService, principal: RequestPrincipal, reply: PageReply, id: string, error: string, code?: number): Promise<unknown> {
  try {
    const vm = await svc.changeDetailPage(principal, id);
    return kit.viewPage(reply, 'pages/terminals-detail', { ...baseVm(kit.env, T_DETAIL), ...vm, error }, code);
  } catch {
    return kit.notFoundView(reply, code ?? 404, '无法操作变动单 · MEDTECH OS v2', error, `/terminals/changes/${id}`);
  }
}

async function saveChangeAction(kit: PageKit, svc: TerminalsService, req: unknown, reply: PageReply, action: 'approve' | 'reject' | 'cancel'): Promise<unknown> {
  const r = req as FormRequest;
  const principal = getPrincipal(req as never);
  if (!principal) return reply.redirect('/login');
  const { id } = r.params as { id: string };
  if (!isFormPost(r)) return kit.plain415(reply);
  const parsed = terminalChangeActionFormSchema.safeParse(r.body ?? {});
  if (!parsed.success) return renderChangeDetail(kit, svc, principal, reply, id, '缺少 expectedVersion 或提交内容无效', 400);
  try {
    const ctx = reqCtxOf(r);
    const body = { expectedVersion: parsed.data.expectedVersion, comment: parsed.data.comment, _idempotencyKey: parsed.data._idempotencyKey };
    const out = action === 'approve'
      ? await svc.approveChange(principal, id, body, ctx)
      : action === 'reject'
        ? await svc.rejectChange(principal, id, body, ctx)
        : await svc.cancelChange(principal, id, body, ctx);
    return reply.redirect(`/terminals/changes/${out.item.id}`);
  } catch (err) {
    return renderChangeDetail(kit, svc, principal, reply, id, messageOf(err, '操作失败'), statusOf(err, 400));
  }
}

export async function registerTerminalChangePages(app: AppInstance, deps: TerminalsChangePagesDeps): Promise<void> {
  const svc = deps.terminalsService;
  const kit = createPageKit(app, app.env);

  app.get(
    '/terminals/changes',
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 变动单列表', querystring: terminalChangeListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const parsed = terminalChangeListPageQuerySchema.safeParse(req.query ?? {});
      const query: TerminalChangeListPageQuery = parsed.success ? parsed.data : terminalChangeListPageQuerySchema.parse({});
      const vm = await svc.changeListPage(principal, query);
      return kit.viewPage(reply, 'pages/terminals-list', { ...baseVm(kit.env, T_LIST), ...vm });
    },
  );

  app.get(
    '/terminals/changes/new',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 发起变动单表单（支持 ?deviceId= 预选设备）', querystring: terminalChangeNewPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const parsed = terminalChangeNewPageQuerySchema.safeParse(req.query ?? {});
      const query: TerminalChangeNewPageQuery = parsed.success ? parsed.data : terminalChangeNewPageQuerySchema.parse({});
      const vm = await svc.changeNewPage(principal, query.deviceId);
      return kit.viewPage(reply, 'pages/terminals-form', { ...baseVm(kit.env, T_NEW), ...vm, error: null });
    },
  );

  app.post(
    '/terminals/changes',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 创建变动单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const r = req as FormRequest;
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      if (!isFormPost(r)) return kit.plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.changeNewPage(principal);
          return kit.renderFormError(reply, 'pages/terminals-form', T_NEW, vm, r.body, message, code);
        } catch {
          return kit.notFoundView(reply, code, '无法发起变动单 · MEDTECH OS v2', message, '/terminals/changes');
        }
      };
      const parsed = terminalChangeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查终端设备、变动类型与变动原因（调拨需目标科室，指派需目标责任人）');
      try {
        const out = await svc.saveChangeForm(principal, parsed.data, reqCtxOf(r));
        return reply.redirect(`/terminals/changes/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '发起变动单失败'));
      }
    },
  );

  app.get(
    '/terminals/changes/:id',
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 变动单详情', params: terminalChangeIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.changeDetailPage(principal, id);
        return kit.viewPage(reply, 'pages/terminals-detail', { ...baseVm(kit.env, T_DETAIL), ...vm, error: null });
      } catch (err) {
        return kit.notFoundView(reply, statusOf(err, 404), '变动单不存在 · MEDTECH OS v2', messageOf(err, '终端变动单不存在'), '/terminals/changes');
      }
    },
  );

  app.post(
    '/terminals/changes/:id/approve',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 批准变动单（同事务执行设备变更）', params: terminalChangeIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveChangeAction(kit, svc, req, reply, 'approve'),
  );

  app.post(
    '/terminals/changes/:id/reject',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 驳回变动单', params: terminalChangeIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveChangeAction(kit, svc, req, reply, 'reject'),
  );

  app.post(
    '/terminals/changes/:id/cancel',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 取消变动单', params: terminalChangeIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveChangeAction(kit, svc, req, reply, 'cancel'),
  );
}
