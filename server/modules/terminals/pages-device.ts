/**
 * terminals SSR 设备页面（7 条路由，视图模型在 service 预计算，模板只展示）：
 * - GET  /terminals               列表（筛选 + 分页 + 合计条）
 * - GET  /terminals/new           新增终端设备表单
 * - POST /terminals               新增提交（表单 POST；非表单 415）
 * - GET  /terminals/:id           详情（含履历时间线 + 状态变更动作）
 * - GET  /terminals/:id/edit      编辑表单
 * - POST /terminals/:id           保存修改（隐藏 expectedVersion 乐观锁）
 * - POST /terminals/:id/status    状态变更（隐藏 expectedVersion）
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  emptyQuerySchema,
  terminalDeviceIdParamSchema,
  terminalDeviceFormSchema,
  terminalStatusFormSchema,
  terminalsListPageQuerySchema,
  type TerminalsListPageQuery,
} from './schema.js';
import type { TerminalsService } from './service.js';
import type { TerminalsFormVm } from './page-model.js';
import {
  baseVm,
  createPageKit,
  isFormPost,
  messageOf,
  reqCtxOf,
  statusOf,
  type FormRequest,
  type PageKit,
} from './pages-helpers.js';

export interface TerminalsPagesDeps {
  readonly terminalsService: TerminalsService;
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;

function renderDeviceForm(kit: PageKit, reply: import('./pages-helpers.js').PageReply, template: string, title: string, vm: Record<string, unknown>, body: unknown, message: string, code: number): unknown {
  return kit.renderFormError(reply, template, title, vm, body, message, code);
}

async function saveDeviceForm(kit: PageKit, svc: TerminalsService, req: unknown, reply: import('./pages-helpers.js').PageReply, opts: { id?: string; title: string }): Promise<unknown> {
  const r = req as FormRequest;
  const principal = getPrincipal(req as never);
  if (!principal) return reply.redirect('/login');
  if (!isFormPost(r)) return kit.plain415(reply);
  const id = opts.id;
  const renderErr = async (code: number, message: string): Promise<unknown> => {
    try {
      const vm = id === undefined ? await svc.deviceNewPage(principal) : await svc.deviceEditPage(principal, id);
      const template = 'pages/terminals-form';
      return renderDeviceForm(kit, reply, template, opts.title, vm, r.body, message, code);
    } catch {
      return kit.notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, id === undefined ? '/terminals' : `/terminals/${id}`);
    }
  };
  const parsed = terminalDeviceFormSchema.safeParse(r.body ?? {});
  if (!parsed.success) {
    return renderErr(400, '请检查必填项与格式（资产编码 2–64 位；IP 如 192.168.1.10；MAC 如 00:1A:2B:3C:4D:5E；金额最多两位小数；日期 YYYY-MM-DD；保修截止不早于采购日期）');
  }
  try {
    if (id !== undefined) {
      if (parsed.data.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion');
      const out = await svc.saveDeviceForm(principal, parsed.data, { id, expectedVersion: parsed.data.expectedVersion }, reqCtxOf(r));
      return reply.redirect(`/terminals/${out.item.id}`);
    }
    const out = await svc.saveDeviceForm(principal, parsed.data, {}, reqCtxOf(r));
    return reply.redirect(`/terminals/${out.item.id}`);
  } catch (err) {
    return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
  }
}

export async function registerTerminalDevicePages(app: AppInstance, deps: TerminalsPagesDeps): Promise<void> {
  const svc = deps.terminalsService;
  const kit = createPageKit(app, app.env);

  app.get(
    '/terminals',
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 终端台账列表（筛选 + 分页）', querystring: terminalsListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const parsed = terminalsListPageQuerySchema.safeParse(req.query ?? {});
      const query: TerminalsListPageQuery = parsed.success ? parsed.data : terminalsListPageQuerySchema.parse({});
      const vm = await svc.deviceListPage(principal, query);
      return kit.viewPage(reply, 'pages/terminals-list', { ...baseVm(kit.env, '终端台账 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/terminals/new',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新增终端设备表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.deviceNewPage(principal);
      return kit.viewPage(reply, 'pages/terminals-form', { ...baseVm(kit.env, '新增终端设备 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/terminals',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新增终端设备表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => saveDeviceForm(kit, svc, req, reply, { title: '新增终端设备 · MEDTECH OS v2' }),
  );

  app.get(
    '/terminals/:id',
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: { tags: ['pages'], summary: 'SSR 终端设备详情（含履历 + 状态变更动作）', params: terminalDeviceIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.deviceDetailPage(principal, id);
        return kit.viewPage(reply, 'pages/terminals-detail', { ...baseVm(kit.env, '终端设备详情 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        if (statusOf(err, 404) === 404) {
          return kit.notFoundView(reply, 404, '设备不存在 · MEDTECH OS v2', messageOf(err, '终端设备不存在'), '/terminals');
        }
        throw err;
      }
    },
  );

  app.get(
    '/terminals/:id/edit',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑终端设备表单', params: terminalDeviceIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.deviceEditPage(principal, id);
        return kit.viewPage(reply, 'pages/terminals-form', { ...baseVm(kit.env, '编辑终端设备 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return kit.notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该设备'), `/terminals/${id}`);
      }
    },
  );

  app.post(
    '/terminals/:id',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存终端设备修改（expectedVersion 乐观锁）', params: terminalDeviceIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const { id } = req.params as { id: string };
      return saveDeviceForm(kit, svc, req, reply, { id, title: '编辑终端设备 · MEDTECH OS v2' });
    },
  );

  app.post(
    '/terminals/:id/status',
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 终端设备状态变更（expectedVersion 乐观锁；同事务写履历）', params: terminalDeviceIdParamSchema, querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const r = req as FormRequest;
      const principal = getPrincipal(req as never);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return kit.plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.deviceDetailPage(principal, id);
          return kit.viewPage(reply, 'pages/terminals-detail', { ...baseVm(kit.env, '终端设备详情 · MEDTECH OS v2'), ...vm, error: message }, code);
        } catch {
          return kit.notFoundView(reply, code, '无法变更状态 · MEDTECH OS v2', message, `/terminals/${id}`);
        }
      };
      const parsed = terminalStatusFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请选择有效的状态并检查 expectedVersion');
      try {
        const out = await svc.statusChange(principal, id, parsed.data, reqCtxOf(r));
        return reply.redirect(`/terminals/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '状态变更失败'));
      }
    },
  );
}

export type { TerminalsFormVm };
