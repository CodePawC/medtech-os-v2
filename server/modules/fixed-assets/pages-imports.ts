/**
 * fixed-assets SSR 页面：导入批次（/fixed-assets/import-batches 列表/新建（CSV 粘贴）/详情/处理/取消）。
 * 薄入口：CSV 解析在 schema-forms.parseImportCsv（纯函数），视图模型在 page-service/page-model 预计算。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { importActionFormSchema, importFormSchema } from './schema-forms.js';
import { emptyQuerySchema, normalizeImportBatchPageQuery } from './schema.js';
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

export async function registerImportPages(app: AppInstance, deps: FixedAssetsPagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFixedAssetsPageKit(env);

  app.get(
    '/fixed-assets/import-batches',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 固定资产导入批次列表（关键词/状态筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const query = normalizeImportBatchPageQuery(req.query ?? {});
      const vm = await svc.importBatchListPage(principal, query);
      return viewPage(reply, 'pages/fixed-assets-imports-list', { ...baseVm(env, '导入批次 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/fixed-assets/import-batches/new',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建导入批次表单（粘贴 CSV/TSV 文本）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newImportBatchPage(principal);
      return viewPage(reply, 'pages/fixed-assets-import-form', { ...baseVm(env, '新建导入批次 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/fixed-assets/import-batches',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建导入批次表单提交（解析 CSV 为行；校验失败回填）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newImportBatchPage(principal);
        return viewPage(reply, 'pages/fixed-assets-import-form', { ...baseVm(env, '新建导入批次 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FixedAssetsFormVm, r.body), error: message }, code);
      };
      const parsed = importFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请填写批次号（1–64 字）并粘贴 CSV 数据（单次最多 500 行，200000 字以内）');
      try {
        const out = await svc.saveImportBatchForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`/fixed-assets/import-batches/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '创建导入批次失败'));
      }
    },
  );

  app.get(
    '/fixed-assets/import-batches/:id',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 导入批次详情（统计 + 行列表 + 处理/取消动作）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.importBatchDetailPage(principal, id);
        return viewPage(reply, 'pages/fixed-assets-import-detail', { ...baseVm(env, '导入批次详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '导入批次不存在 · MEDTECH OS v2', messageOf(err, '导入批次不存在'), '/fixed-assets/import-batches');
        throw err;
      }
    },
  );

  const importLabels: Record<'process' | 'cancel', string> = {
    process: '执行导入批次匹配处理（按卡片号合并 merge_by_card_no：命中卡片更新/挂接，未命中行落 error，不新建卡片）',
    cancel: '取消导入批次',
  };
  for (const batchAction of ['process', 'cancel'] as const) {
    const label = importLabels[batchAction];
    app.post(
      `/fixed-assets/import-batches/:id/${batchAction}`,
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
        const parsed = importActionFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return notFoundView(reply, 400, '导入批次操作失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/fixed-assets/import-batches/${id}`);
        try {
          await svc.importAction(principal, id, batchAction, parsed.data, reqCtx(r));
          return reply.redirect(`/fixed-assets/import-batches/${id}`);
        } catch (err) {
          return notFoundView(reply, statusOf(err, 422), '导入批次操作失败 · MEDTECH OS v2', messageOf(err, '导入批次操作失败'), `/fixed-assets/import-batches/${id}`);
        }
      },
    );
  }
}
