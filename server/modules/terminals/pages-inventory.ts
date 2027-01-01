/**
 * terminals SSR 盘点单页面（8 条路由，VM 在 service 预计算，模板只展示）：
 * - GET  /terminals/inventories                          盘点单列表
 * - GET  /terminals/inventories/new                      新建盘点单表单
 * - POST /terminals/inventories                          创建盘点单（draft）
 * - GET  /terminals/inventories/:id                      盘点单详情（含明细，盘点中每条可登记）
 * - POST /terminals/inventories/:id/start                开始盘点（生成明细）
 * - POST /terminals/inventories/:id/items/:itemId        登记明细（仅盘点中）
 * - POST /terminals/inventories/:id/complete             完成盘点
 * - POST /terminals/inventories/:id/cancel               取消盘点
 */
import type { AppInstance } from '../../shared/types.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  actionPlainBodySchema,
  emptyQuerySchema,
  terminalInventoryFormSchema,
  terminalInventoryIdParamSchema,
  terminalInventoryItemFormSchema,
  terminalInventoryItemParamSchema,
  terminalInventoryListPageQuerySchema,
  type TerminalInventoryListPageQuery,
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

export interface TerminalsInventoryPagesDeps {
  readonly terminalsService: TerminalsService;
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const T_LIST = '盘点单 · MEDTECH OS v2';
const T_NEW = '新建盘点单 · MEDTECH OS v2';
const T_DETAIL = '盘点单详情 · MEDTECH OS v2';

async function renderInventoryDetail(kit: PageKit, svc: TerminalsService, principal: RequestPrincipal, reply: PageReply, id: string, error: string, code?: number): Promise<unknown> {
  try {
    const vm = await svc.inventoryDetailPage(principal, id);
    return kit.viewPage(reply, 'pages/terminals-inventory-detail', { ...baseVm(kit.env, T_DETAIL), ...vm, error }, code);
  } catch {
    return kit.notFoundView(reply, code ?? 404, '无法操作盘点单 · MEDTECH OS v2', error, `/terminals/inventories/${id}`);
  }
}

async function saveInventoryAction(kit: PageKit, svc: TerminalsService, req: unknown, reply: PageReply, action: 'start' | 'complete' | 'cancel'): Promise<unknown> {
  const r = req as FormRequest;
  const principal = getPrincipal(req as never);
  if (!principal) return reply.redirect('/login');
  const { id } = r.params as { id: string };
  if (!isFormPost(r)) return kit.plain415(reply);
  const parsed = actionPlainBodySchema.safeParse(r.body ?? {});
  if (!parsed.success) return renderInventoryDetail(kit, svc, principal, reply, id, '缺少 expectedVersion 或提交内容无效', 400);
  try {
    const ctx = reqCtxOf(r);
    const out = action === 'start'
      ? await svc.startInventory(principal, id, parsed.data, ctx)
      : action === 'complete'
        ? await svc.completeInventory(principal, id, parsed.data, ctx)
        : await svc.cancelInventory(principal, id, parsed.data, ctx);
    return reply.redirect(`/terminals/inventories/${out.item.id}`);
  } catch (err) {
    return renderInventoryDetail(kit, svc, principal, reply, id, messageOf(err, '操作失败'), statusOf(err, 400));
  }
}

export async function registerTerminalInventoryPages(app: AppInstance, deps: TerminalsInventoryPagesDeps): Promise<void> {
  const svc = deps.terminalsService;
  const kit = createPageKit(app, app.env);

  app.get(
    '/terminals/inventories',
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 盘点单列表', querystring: terminalInventoryListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const parsed = terminalInventoryListPageQuerySchema.safeParse(req.query ?? {});
      const query: TerminalInventoryListPageQuery = parsed.success ? parsed.data : terminalInventoryListPageQuerySchema.parse({});
      const vm = await svc.inventoryListPage(principal, query);
      return kit.viewPage(reply, 'pages/terminals-list', { ...baseVm(kit.env, T_LIST), ...vm });
    },
  );

  app.get(
    '/terminals/inventories/new',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建盘点单表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.inventoryNewPage(principal);
      return kit.viewPage(reply, 'pages/terminals-form', { ...baseVm(kit.env, T_NEW), ...vm, error: null });
    },
  );

  app.post(
    '/terminals/inventories',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 创建盘点单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const r = req as FormRequest;
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      if (!isFormPost(r)) return kit.plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.inventoryNewPage(principal);
          return kit.renderFormError(reply, 'pages/terminals-form', T_NEW, vm, r.body, message, code);
        } catch {
          return kit.notFoundView(reply, code, '无法创建盘点单 · MEDTECH OS v2', message, '/terminals/inventories');
        }
      };
      const parsed = terminalInventoryFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请填写盘点标题（1–200 字符）');
      try {
        const out = await svc.saveInventoryForm(principal, parsed.data, reqCtxOf(r));
        return reply.redirect(`/terminals/inventories/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '创建盘点单失败'));
      }
    },
  );

  app.get(
    '/terminals/inventories/:id',
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 盘点单详情（含明细）', params: terminalInventoryIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.inventoryDetailPage(principal, id);
        return kit.viewPage(reply, 'pages/terminals-inventory-detail', { ...baseVm(kit.env, T_DETAIL), ...vm, error: null });
      } catch (err) {
        return kit.notFoundView(reply, statusOf(err, 404), '盘点单不存在 · MEDTECH OS v2', messageOf(err, '终端盘点单不存在'), '/terminals/inventories');
      }
    },
  );

  app.post(
    '/terminals/inventories/:id/start',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 开始盘点', params: terminalInventoryIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveInventoryAction(kit, svc, req, reply, 'start'),
  );

  app.post(
    '/terminals/inventories/:id/items/:itemId',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记盘点明细', params: terminalInventoryItemParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const r = req as FormRequest;
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const { id, itemId } = r.params as { id: string; itemId: string };
      if (!isFormPost(r)) return kit.plain415(reply);
      const parsed = terminalInventoryItemFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderInventoryDetail(kit, svc, principal, reply, id, '请选择盘点结果（实际位置与备注可选）', 400);
      try {
        await svc.updateInventoryItem(principal, id, Number(itemId), parsed.data, reqCtxOf(r));
        return reply.redirect(`/terminals/inventories/${id}`);
      } catch (err) {
        return renderInventoryDetail(kit, svc, principal, reply, id, messageOf(err, '登记盘点明细失败'), statusOf(err, 400));
      }
    },
  );

  app.post(
    '/terminals/inventories/:id/complete',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 完成盘点', params: terminalInventoryIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveInventoryAction(kit, svc, req, reply, 'complete'),
  );

  app.post(
    '/terminals/inventories/:id/cancel',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 取消盘点', params: terminalInventoryIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveInventoryAction(kit, svc, req, reply, 'cancel'),
  );
}
