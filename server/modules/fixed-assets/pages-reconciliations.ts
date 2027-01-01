/**
 * fixed-assets SSR 页面：对账单（/fixed-assets/reconciliations 列表/新建/详情/计算/关闭/取消）。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { reconciliationActionFormSchema, reconciliationFormSchema } from './schema-forms.js';
import { emptyQuerySchema, normalizeReconciliationPageQuery } from './schema.js';
import type { FixedAssetsFormVm } from './page-model-forms.js';
import {
  baseVm,
  isFormPost,
  makeFixedAssetsPageKit,
  messageOf,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
} from './pages-helpers.js';
import type { FixedAssetsPagesDeps } from './pages-contracts.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const LOOSE_QUERY = { querystring: z.unknown() } as const;

export async function registerReconciliationPages(app: AppInstance, deps: FixedAssetsPagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFixedAssetsPageKit(env);

  app.get(
    '/fixed-assets/reconciliations',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 固定资产对账单列表（关键词/期间/状态筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const query = normalizeReconciliationPageQuery(req.query ?? {});
      const vm = await svc.reconciliationListPage(principal, query);
      return viewPage(reply, 'pages/fixed-assets-reconciliations-list', { ...baseVm(env, '对账管理 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/fixed-assets/reconciliations/new',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建对账单表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newReconciliationPage(principal);
      return viewPage(reply, 'pages/fixed-assets-reconciliation-form', { ...baseVm(env, '新建对账单 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/fixed-assets/reconciliations',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建对账单表单提交（草稿）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newReconciliationPage(principal);
        return viewPage(reply, 'pages/fixed-assets-reconciliation-form', { ...baseVm(env, '新建对账单 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FixedAssetsFormVm, r.body), error: message }, code);
      };
      const parsed = reconciliationFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请填写对账单标题（1–200 字）与对账期间（YYYY-MM）');
      try {
        const out = await svc.saveReconciliationForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`/fixed-assets/reconciliations/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '创建对账单失败'));
      }
    },
  );

  app.get(
    '/fixed-assets/reconciliations/:id',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 对账单详情（台账口径/财务口径/差异 + 计算/关闭/取消动作）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.reconciliationDetailPage(principal, id);
        return viewPage(reply, 'pages/fixed-assets-reconciliation-detail', { ...baseVm(env, '对账单详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '对账单不存在 · MEDTECH OS v2', messageOf(err, '对账单不存在'), '/fixed-assets/reconciliations');
        throw err;
      }
    },
  );

  const recLabels: Record<'compute' | 'close' | 'cancel', string> = {
    compute: '执行对账计算（仅草稿/对账中）',
    close: '关闭对账单（仅平衡/不平衡）',
    cancel: '取消对账单',
  };
  for (const recAction of ['compute', 'close', 'cancel'] as const) {
    const label = recLabels[recAction];
    app.post(
      `/fixed-assets/reconciliations/:id/${recAction}`,
      {
        config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
        schema: { tags: ['pages'], summary: `SSR ${label}`, querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const r = req as unknown as FormRequest;
        const { id } = req.params as { id: string };
        if (!isFormPost(r)) return plain415(reply);
        const parsed = reconciliationActionFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return notFoundView(reply, 400, '对账操作失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/fixed-assets/reconciliations/${id}`);
        try {
          await svc.reconciliationAction(principal, id, recAction, parsed.data, reqCtx(r));
          return reply.redirect(`/fixed-assets/reconciliations/${id}`);
        } catch (err) {
          return notFoundView(reply, statusOf(err, 422), '对账操作失败 · MEDTECH OS v2', messageOf(err, '对账操作失败'), `/fixed-assets/reconciliations/${id}`);
        }
      },
    );
  }
}
