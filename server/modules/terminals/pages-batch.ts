/**
 * terminals SSR 验收入库批次页面（7 条路由，VM 在 service 预计算，模板只展示）：
 * - GET  /terminals/intake-batches                 批次列表
 * - GET  /terminals/intake-batches/new             新建批次表单
 * - POST /terminals/intake-batches                 创建批次（表单 POST；非表单 415）
 * - GET  /terminals/intake-batches/:id             批次详情（含关联设备 + 完成/取消动作 + 批量入库表单）
 * - POST /terminals/intake-batches/:id/complete    完成批次（重算数量/金额）
 * - POST /terminals/intake-batches/:id/cancel      取消批次（已挂设备 422 LEDGER_INVALID_STATE）
 * - POST /terminals/intake-batches/:id/intake      批量入库（rowsText 文本域 → rows；单事务整批原子）
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  emptyQuerySchema,
  terminalBatchActionBodySchema,
  terminalBatchFormSchema,
  terminalBatchIdParamSchema,
  terminalBatchIntakeFormSchema,
  terminalBatchListPageQuerySchema,
  type TerminalBatchListPageQuery,
} from './schema.js';
import type { TerminalsService } from './service.js';
import { patchIntakeRowsText, type BatchIntakeFormVm } from './vm-batch.js';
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

export interface TerminalsBatchPagesDeps {
  readonly terminalsService: TerminalsService;
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const T_LIST = '验收入库批次 · MEDTECH OS v2';
const T_NEW = '新建入库批次 · MEDTECH OS v2';
const T_DETAIL = '入库批次详情 · MEDTECH OS v2';

async function renderBatchDetail(kit: PageKit, svc: TerminalsService, principal: import('../../shared/request-auth.js').RequestPrincipal, reply: PageReply, id: string, error: string, code?: number): Promise<unknown> {
  try {
    const vm = await svc.batchDetailPage(principal, id);
    return kit.viewPage(reply, 'pages/terminals-detail', { ...baseVm(kit.env, T_DETAIL), ...vm, error }, code);
  } catch {
    return kit.notFoundView(reply, code ?? 404, '无法操作批次 · MEDTECH OS v2', error, `/terminals/intake-batches/${id}`);
  }
}

async function saveBatchAction(kit: PageKit, svc: TerminalsService, req: unknown, reply: PageReply, action: 'complete' | 'cancel'): Promise<unknown> {
  const r = req as FormRequest;
  const principal = getPrincipal(req as never);
  if (!principal) return reply.redirect('/login');
  const { id } = r.params as { id: string };
  if (!isFormPost(r)) return kit.plain415(reply);
  const parsed = terminalBatchActionBodySchema.safeParse(r.body ?? {});
  if (!parsed.success) return renderBatchDetail(kit, svc, principal, reply, id, '缺少 expectedVersion 或提交内容无效', 400);
  try {
    const out = action === 'complete'
      ? await svc.completeBatch(principal, id, parsed.data, reqCtxOf(r))
      : await svc.cancelBatch(principal, id, parsed.data, reqCtxOf(r));
    return reply.redirect(`/terminals/intake-batches/${out.item.id}`);
  } catch (err) {
    return renderBatchDetail(kit, svc, principal, reply, id, messageOf(err, '操作失败'), statusOf(err, 400));
  }
}

export async function registerTerminalBatchPages(app: AppInstance, deps: TerminalsBatchPagesDeps): Promise<void> {
  const svc = deps.terminalsService;
  const kit = createPageKit(app, app.env);

  app.get(
    '/terminals/intake-batches',
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 验收入库批次列表', querystring: terminalBatchListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const parsed = terminalBatchListPageQuerySchema.safeParse(req.query ?? {});
      const query: TerminalBatchListPageQuery = parsed.success ? parsed.data : terminalBatchListPageQuerySchema.parse({});
      const vm = await svc.batchListPage(principal, query);
      return kit.viewPage(reply, 'pages/terminals-list', { ...baseVm(kit.env, T_LIST), ...vm });
    },
  );

  app.get(
    '/terminals/intake-batches/new',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建验收入库批次表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.batchNewPage(principal);
      return kit.viewPage(reply, 'pages/terminals-form', { ...baseVm(kit.env, T_NEW), ...vm, error: null });
    },
  );

  app.post(
    '/terminals/intake-batches',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 创建验收入库批次', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const r = req as FormRequest;
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      if (!isFormPost(r)) return kit.plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.batchNewPage(principal);
          return kit.renderFormError(reply, 'pages/terminals-form', T_NEW, vm, r.body, message, code);
        } catch {
          return kit.notFoundView(reply, code, '无法创建批次 · MEDTECH OS v2', message, '/terminals/intake-batches');
        }
      };
      const parsed = terminalBatchFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查批次号、入库日期（YYYY-MM-DD）等必填项');
      try {
        const out = await svc.saveBatchForm(principal, parsed.data, reqCtxOf(r));
        return reply.redirect(`/terminals/intake-batches/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '创建批次失败'));
      }
    },
  );

  app.get(
    '/terminals/intake-batches/:id',
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 验收入库批次详情（含关联设备与动作）', params: terminalBatchIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.batchDetailPage(principal, id);
        return kit.viewPage(reply, 'pages/terminals-detail', { ...baseVm(kit.env, T_DETAIL), ...vm, error: null });
      } catch (err) {
        return kit.notFoundView(reply, statusOf(err, 404), '批次不存在 · MEDTECH OS v2', messageOf(err, '验收入库批次不存在'), '/terminals/intake-batches');
      }
    },
  );

  app.post(
    '/terminals/intake-batches/:id/complete',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 完成验收入库批次', params: terminalBatchIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveBatchAction(kit, svc, req, reply, 'complete'),
  );

  app.post(
    '/terminals/intake-batches/:id/cancel',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 取消验收入库批次', params: terminalBatchIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveBatchAction(kit, svc, req, reply, 'cancel'),
  );

  app.post(
    '/terminals/intake-batches/:id/intake',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 批量入库表单提交（rowsText 一行一台设备；单事务整批原子）', params: terminalBatchIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const r = req as FormRequest;
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const { id } = r.params as { id: string };
      if (!isFormPost(r)) return kit.plain415(reply);
      const rawRowsText = typeof (r.body as { rowsText?: unknown } | null)?.rowsText === 'string' ? String((r.body as { rowsText?: unknown }).rowsText) : '';
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.batchDetailPage(principal, id);
          const form = patchIntakeRowsText(vm.intakeForm as BatchIntakeFormVm | null, rawRowsText);
          return kit.viewPage(reply, 'pages/terminals-detail', { ...baseVm(kit.env, T_DETAIL), ...vm, intakeForm: form, error: message }, code);
        } catch {
          return kit.notFoundView(reply, code, '无法批量入库 · MEDTECH OS v2', message, `/terminals/intake-batches/${id}`);
        }
      };
      const parsed = terminalBatchIntakeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查批量入库表单（至少一行设备；expectedVersion 必填）');
      try {
        await svc.batchIntakeForm(principal, id, parsed.data, reqCtxOf(r));
        return reply.redirect(`/terminals/intake-batches/${id}`);
      } catch (err) {
        return renderErr(statusOf(err, 422), messageOf(err, '批量入库失败'));
      }
    },
  );
}
