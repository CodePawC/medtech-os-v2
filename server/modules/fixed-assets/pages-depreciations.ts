/**
 * fixed-assets SSR 页面：固定资产批量折旧计提（/fixed-assets/depreciation/batch）。
 * GET：表单页（默认当前月份 YYYY-MM，备注可选）；POST：表单提交 → 成功渲染结果页（汇总 + 逐卡明细）或错误页；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { batchDepreciateFormSchema } from './schema-forms.js';
import { emptyQuerySchema } from './schema.js';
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

export async function registerDepreciationBatchPages(app: AppInstance, deps: FixedAssetsPagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFixedAssetsPageKit(env);

  app.get(
    '/fixed-assets/depreciation/batch',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 批量计提折旧表单（默认当前月份；仅未处置卡片参与）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.batchDepreciatePage(principal);
      return viewPage(reply, 'pages/fixed-assets-depreciation-batch', { ...baseVm(env, '批量计提折旧 · MEDTECH OS v2'), ...vm, result: null, error: null });
    },
  );

  app.post(
    '/fixed-assets/depreciation/batch',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 批量计提折旧表单提交（单事务逐卡计提/跳过；成功渲染结果页）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.batchDepreciatePage(principal);
        return viewPage(reply, 'pages/fixed-assets-depreciation-batch', {
          ...baseVm(env, '批量计提折旧 · MEDTECH OS v2'),
          ...vm,
          form: vm.form ? refillForm(vm.form as FixedAssetsFormVm, r.body) : null,
          result: null,
          error: message,
        }, code);
      };
      const parsed = batchDepreciateFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请填写计提期间（YYYY-MM）与备注（最多 500 字）');
      try {
        const out = await svc.depreciateBatchAction(principal, parsed.data, reqCtx(r));
        const vm = await svc.batchDepreciatePage(principal);
        return viewPage(reply, 'pages/fixed-assets-depreciation-batch', { ...baseVm(env, '批量计提折旧结果 · MEDTECH OS v2'), ...vm, result: out.resultVm, error: null });
      } catch (err) {
        const code = statusOf(err, 422);
        if (code >= 500) return notFoundView(reply, code, '批量计提折旧失败 · MEDTECH OS v2', messageOf(err, '批量计提折旧失败'), '/fixed-assets');
        return renderErr(code, messageOf(err, '批量计提折旧失败'));
      }
    },
  );
}
