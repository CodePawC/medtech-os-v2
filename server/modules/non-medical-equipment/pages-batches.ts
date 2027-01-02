/**
 * non-medical-equipment SSR 页面（入库批次）：列表/新建/详情与完成/取消动作。
 * 薄入口：视图模型在 page-service / page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  batchActionFormSchema,
  batchFormSchema,
  batchIntakeFormSchema,
  batchListPageQuerySchema,
  type BatchListPageQuery,
} from './schema-forms.js';
import { emptyQuerySchema, dropEmptyStrings } from './schema-common.js';
import type { NmeFormVm } from './page-model-forms.js';
import type { BatchIntakeFormVm } from './page-model-detail.js';
import {
  baseVm,
  isFormPost,
  makeNmePageKit,
  messageOf,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
  type NmePagesDeps,
} from './pages-helpers.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_QUERY: BatchListPageQuery = { page: 1, pageSize: 20 };
const BASE = `/non-medical-equipment/intake-batches`;
const CREATE_ERR = '请检查必填项与格式（批次编号 1–64 字；验收日期 YYYY-MM-DD）';

export async function registerNonMedicalEquipmentBatchPages(app: AppInstance, deps: NmePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeNmePageKit(env);

  app.get(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 非医设备入库批次列表（筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = batchListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query: BatchListPageQuery = parsed.success ? parsed.data : DEFAULT_QUERY;
      const vm = await svc.batchListPage(principal, query);
      return viewPage(reply, 'pages/non-medical-equipment-batch-list', { ...baseVm(env, '非医设备入库批次 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    `${BASE}/new`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建入库批次表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newBatchPage(principal);
      return viewPage(reply, 'pages/non-medical-equipment-batch-form', { ...baseVm(env, '新建入库批次 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建入库批次表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newBatchPage(principal);
        return viewPage(reply, 'pages/non-medical-equipment-batch-form', { ...baseVm(env, '新建入库批次 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as NmeFormVm, r.body), error: message }, code);
      };
      const parsed = batchFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, CREATE_ERR);
      try {
        const out = await svc.saveBatchForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`${BASE}/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    `${BASE}/:id`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 入库批次详情（含已挂设备与完成/取消动作）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.batchDetailPage(principal, id);
        return viewPage(reply, 'pages/non-medical-equipment-batch-detail', { ...baseVm(env, '入库批次详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '批次不存在 · MEDTECH OS v2', messageOf(err, '入库批次不存在'), BASE);
        throw err;
      }
    },
  );

  app.post(
    `${BASE}/:id/intake`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 批量入库表单提交（rowsText 一行一台设备；单事务整批原子）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string, rawRowsText: string): Promise<unknown> => {
        try {
          const vm = await svc.batchDetailPage(principal, id);
          const form = vm.intakeForm as BatchIntakeFormVm | null;
          const patched = form ? { ...form, rowsText: rawRowsText } : form;
          return viewPage(reply, 'pages/non-medical-equipment-batch-detail', { ...baseVm(env, '入库批次详情 · MEDTECH OS v2'), ...vm, intakeForm: patched, intakeError: message }, code);
        } catch {
          return notFoundView(reply, code, '无法批量入库 · MEDTECH OS v2', message, BASE);
        }
      };
      const rawBody = (r.body ?? {}) as { rowsText?: unknown };
      const rawRowsText = typeof rawBody.rowsText === 'string' ? rawBody.rowsText : '';
      const parsed = batchIntakeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查批量入库表单（至少一行设备；expectedVersion 必填）', rawRowsText);
      try {
        await svc.batchIntakeForm(principal, id, parsed.data.rowsText, parsed.data.expectedVersion, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`${BASE}/${id}`);
      } catch (err) {
        return renderErr(statusOf(err, 422), messageOf(err, '批量入库失败'), parsed.data.rowsText);
      }
    },
  );

  for (const action of ['complete', 'cancel'] as const) {
    const summary = action === 'complete' ? 'SSR 完成入库批次（重算数量与金额）' : 'SSR 取消入库批次（仅草稿且未挂设备）';
    const failTitle = action === 'complete' ? '完成批次失败 · MEDTECH OS v2' : '取消批次失败 · MEDTECH OS v2';
    const failFallback = action === 'complete' ? '完成批次失败' : '取消批次失败';
    app.post(
      `${BASE}/:id/${action}`,
      {
        config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
        schema: { tags: ['pages'], summary, querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const r = req as unknown as FormRequest;
        const { id } = req.params as { id: string };
        if (!isFormPost(r)) return plain415(reply);
        const parsed = batchActionFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return notFoundView(reply, 400, failTitle, '表单参数无效，请返回重试', `${BASE}/${id}`);
        try {
          await svc.batchAction(principal, id, action, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
          return reply.redirect(`${BASE}/${id}`);
        } catch (err) {
          return notFoundView(reply, statusOf(err, 422), failTitle, messageOf(err, failFallback), `${BASE}/${id}`);
        }
      },
    );
  }
}
