/**
 * equipment 入库批次 SSR 页面（薄入口：视图模型在 service 预计算，模板只展示）：
 * - GET  /equipment/intake-batches              批次列表（q/status 筛选 + 分页）
 * - GET  /equipment/intake-batches/new          新建批次表单（可选 rowsText 顺带批量入库）
 * - POST /equipment/intake-batches              新建批次（表单 POST；rowsText 非空则同请求批量入库）
 * - GET  /equipment/intake-batches/:id          批次详情（含关联设备、完成/取消动作、批量入库表单）
 * - POST /equipment/intake-batches/:id/complete 完成批次
 * - POST /equipment/intake-batches/:id/cancel   取消批次
 * - POST /equipment/intake-batches/:id/intake   批量入库（rowsText 文本域 → rows）
 * 注意：本文件路由必须在 /equipment/:id 之前注册（pages.ts 先调用 registerEquipmentBatchPages）。
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  batchActionFormSchema,
  batchFormSchema,
  batchIntakeFormSchema,
  batchListPageQuerySchema,
  parseIntakeRows,
  type BatchForm,
  type BatchListPageQuery,
} from './schema-batch.js';
import { emptyQuerySchema, errorResponses } from './schema.js';
import type { EquipmentService, RequestCtx } from './service.js';
import type { EquipmentFormVm } from './page-model.js';
import type { BatchIntakeFormVm } from './page-model-batch.js';

export interface EquipmentPagesDeps {
  readonly equipmentService: EquipmentService;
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

type PageReply = {
  status: (code: number) => PageReply;
  header: (k: string, v: string) => PageReply;
  view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
  type: (t: string) => PageReply;
  send: (b: string) => unknown;
  redirect: (url: string, code?: number) => unknown;
};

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
    navKey: 'equipment',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      equipmentCss: '/public/css/equipment.css',
      equipmentBatchCss: '/public/css/equipment-batch.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

const NO_STORE = 'no-store';
const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const LOOSE_QUERY = { querystring: z.unknown() } as const;

function applyRawValues(form: EquipmentFormVm, body: unknown): EquipmentFormVm {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string') raw[k] = v;
    }
  }
  return {
    ...form,
    fields: form.fields.map((f) => {
      if (raw[f.name] === undefined || f.readOnly) return f;
      const next = { ...f, value: raw[f.name] as string };
      if (f.type === 'select' && f.options.length > 0) {
        return { ...next, options: f.options.map((o) => ({ ...o, selected: o.value === next.value })) };
      }
      return next;
    }),
  };
}

export async function registerEquipmentBatchPages(app: AppInstance, deps: EquipmentPagesDeps): Promise<void> {
  const svc = deps.equipmentService;
  const env = deps.env ?? app.env;
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);

  app.get(
    '/equipment/intake-batches',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 入库批次列表（筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = batchListPageQuerySchema.safeParse(req.query ?? {});
      const query: BatchListPageQuery = parsed.success ? parsed.data : batchListPageQuerySchema.parse({});
      const vm = await svc.batchListPage(principal, query);
      return viewPage(reply, 'pages/equipment-batch-list', { ...baseVm(env, '入库批次 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/equipment/intake-batches/new',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建入库批次表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.batchNewPage(principal);
      return viewPage(reply, 'pages/equipment-batch-form', { ...baseVm(env, '新建入库批次 · MEDTECH OS v2'), ...vm, rowsText: '', error: null });
    },
  );

  app.post(
    '/equipment/intake-batches',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建入库批次表单提交（rowsText 非空则顺带批量入库）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.batchNewPage(principal);
        const rawRows = r.body && typeof r.body === 'object' && typeof (r.body as { rowsText?: unknown }).rowsText === 'string' ? String((r.body as { rowsText?: unknown }).rowsText) : '';
        return viewPage(reply, 'pages/equipment-batch-form', { ...baseVm(env, '新建入库批次 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as EquipmentFormVm, r.body), rowsText: rawRows, error: message }, code);
      };
      const parsed = batchFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（入库日期 YYYY-MM-DD；批次号 1–64 位字母/数字/_/-）');
      const form: BatchForm = parsed.data;
      const rowsText = form.rowsText.trim();
      // 先校验批量入库文本（避免批次已创建但文本解析失败；解析失败时回显到新建页）。
      let parsedRows: ReturnType<typeof parseIntakeRows> | null = null;
      if (rowsText !== '') {
        parsedRows = parseIntakeRows(rowsText);
        if (!parsedRows.ok) {
          const first = parsedRows.errors[0]!;
          return renderErr(400, first.line > 0 ? `第 ${first.line} 行：${first.message}` : first.message);
        }
      }
      let createdId: string;
      try {
        const out = await svc.saveBatchForm(principal, form, reqCtx(r));
        createdId = out.item.id;
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
      if (parsedRows && parsedRows.ok) {
        try {
          await svc.intakeBatch(principal, createdId, { rows: parsedRows.rows, expectedVersion: 1 }, reqCtx(r));
        } catch (err) {
          const code = statusOf(err, 422);
          try {
            const vm = await svc.batchDetailPage(principal, createdId);
            const form = vm.intakeForm as BatchIntakeFormVm | null;
            const patched = form ? { ...form, rowsText } : form;
            return viewPage(reply, 'pages/equipment-batch-detail', { ...baseVm(env, '入库批次详情 · MEDTECH OS v2'), ...vm, intakeForm: patched, error: null, intakeError: messageOf(err, '批量入库失败') }, code);
          } catch {
            return reply.redirect(`/equipment/intake-batches/${createdId}?intakeError=${encodeURIComponent(messageOf(err, '批量入库失败'))}`);
          }
        }
      }
      return reply.redirect(`/equipment/intake-batches/${createdId}`);
    },
  );

  app.get(
    '/equipment/intake-batches/:id',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 入库批次详情（含关联设备、状态动作、批量入库表单）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.batchDetailPage(principal, id);
        const q = (req.query ?? {}) as Record<string, unknown>;
        const intakeError = typeof q.intakeError === 'string' && q.intakeError.trim() ? q.intakeError.trim().slice(0, 500) : null;
        return viewPage(reply, 'pages/equipment-batch-detail', { ...baseVm(env, '入库批次详情 · MEDTECH OS v2'), ...vm, error: null, intakeError });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '入库批次不存在 · MEDTECH OS v2', messageOf(err, '入库批次不存在'), '/equipment/intake-batches');
        throw err;
      }
    },
  );

  app.post(
    '/equipment/intake-batches/:id/complete',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 完成入库批次（仅草稿；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.batchDetailPage(principal, id);
          return viewPage(reply, 'pages/equipment-batch-detail', { ...baseVm(env, '入库批次详情 · MEDTECH OS v2'), ...vm, error: message, intakeError: null }, code);
        } catch {
          return notFoundView(reply, code, '无法完成批次 · MEDTECH OS v2', message, '/equipment/intake-batches');
        }
      };
      const parsed = batchActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '缺少或非法的 expectedVersion');
      try {
        const ctx: RequestCtx = { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey };
        await svc.completeBatch(principal, id, parsed.data.expectedVersion, parsed.data.comment, ctx);
        return reply.redirect(`/equipment/intake-batches/${id}`);
      } catch (err) {
        return renderErr(statusOf(err, 422), messageOf(err, '完成批次失败'));
      }
    },
  );

  app.post(
    '/equipment/intake-batches/:id/cancel',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 取消入库批次（仅草稿；已关联设备 422）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.batchDetailPage(principal, id);
          return viewPage(reply, 'pages/equipment-batch-detail', { ...baseVm(env, '入库批次详情 · MEDTECH OS v2'), ...vm, error: message, intakeError: null }, code);
        } catch {
          return notFoundView(reply, code, '无法取消批次 · MEDTECH OS v2', message, '/equipment/intake-batches');
        }
      };
      const parsed = batchActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '缺少或非法的 expectedVersion');
      try {
        const ctx: RequestCtx = { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey };
        await svc.cancelBatch(principal, id, parsed.data.expectedVersion, parsed.data.comment, ctx);
        return reply.redirect(`/equipment/intake-batches/${id}`);
      } catch (err) {
        return renderErr(statusOf(err, 422), messageOf(err, '取消批次失败'));
      }
    },
  );

  app.post(
    '/equipment/intake-batches/:id/intake',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 批量入库表单提交（rowsText 一行一台设备；单事务整批原子）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string, rawRowsText: string): Promise<unknown> => {
        try {
          const vm = await svc.batchDetailPage(principal, id);
          const form = vm.intakeForm as BatchIntakeFormVm | null;
          const patched = form ? { ...form, rowsText: rawRowsText } : form;
          return viewPage(reply, 'pages/equipment-batch-detail', { ...baseVm(env, '入库批次详情 · MEDTECH OS v2'), ...vm, intakeForm: patched, error: null, intakeError: message }, code);
        } catch {
          return notFoundView(reply, code, '无法批量入库 · MEDTECH OS v2', message, '/equipment/intake-batches');
        }
      };
      const parsed = batchIntakeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查批量入库表单（至少一行设备；expectedVersion 必填）', typeof (r.body as { rowsText?: unknown })?.rowsText === 'string' ? String((r.body as { rowsText?: unknown }).rowsText) : '');
      try {
        const ctx: RequestCtx = { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey };
        await svc.batchIntakeForm(principal, id, parsed.data.rowsText, parsed.data.expectedVersion, ctx);
        return reply.redirect(`/equipment/intake-batches/${id}`);
      } catch (err) {
        return renderErr(statusOf(err, 422), messageOf(err, '批量入库失败'), parsed.data.rowsText);
      }
    },
  );
}

export { errorResponses };
