/**
 * finance SSR 页面：固定资产（/finance/fixed-assets 列表/新建/编辑/详情含折旧明细与计提）与折旧计提明细（/finance/depreciation）。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { assetFormSchema, depreciationFormSchema } from './schema-forms.js';
import {
  assetListPageQuerySchema,
  depreciationListPageQuerySchema,
  emptyQuerySchema,
  type AssetListPageQuery,
  type DepreciationListPageQuery,
} from './schema.js';
import { dropEmptyStrings } from './schema-common.js';
import type { FinanceFormVm } from './page-model-forms.js';
import {
  baseVm,
  isFormPost,
  makeFinancePageKit,
  messageOf,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
} from './pages-helpers.js';
import type { FinancePagesDeps } from './pages-contracts.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
/** 页面查询的宽松校验：空串/非法值回退默认，不因筛选参数 400（页面自行 safeParse）。 */
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_ASSET_QUERY: AssetListPageQuery = { page: 1, pageSize: 20 };
const DEFAULT_DEPRECIATION_QUERY: DepreciationListPageQuery = { page: 1, pageSize: 20 };

export async function registerAssetPages(app: AppInstance, deps: FinancePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFinancePageKit(env);

  app.get(
    '/finance/fixed-assets',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 固定资产列表（分类/状态筛选 + 分页 + 累计折旧/净值）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = assetListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_ASSET_QUERY;
      const vm = await svc.assetListPage(principal, query);
      return viewPage(reply, 'pages/finance-assets-list', { ...baseVm(env, '固定资产 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/finance/fixed-assets/new',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建固定资产卡片表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newAssetPage(principal);
      return viewPage(reply, 'pages/finance-asset-form', { ...baseVm(env, '新建固定资产 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/finance/fixed-assets',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建固定资产卡片表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newAssetPage(principal);
        return viewPage(reply, 'pages/finance-asset-form', { ...baseVm(env, '新建固定资产 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FinanceFormVm, r.body), error: message }, code);
      };
      const parsed = assetFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（卡片编号 2–64 位；名称 1–200 字；原值最多 2 位小数；残值率 0–100；使用年限 1–100；启用日期 YYYY-MM-DD）');
      try {
        const out = await svc.saveAssetForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/finance/fixed-assets/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/finance/fixed-assets/:id',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 固定资产详情（卡片信息 + 折旧计提明细 + 计提表单）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.assetDetailPage(principal, id);
        return viewPage(reply, 'pages/finance-asset-detail', { ...baseVm(env, '固定资产详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '固定资产不存在 · MEDTECH OS v2', messageOf(err, '固定资产不存在'), '/finance/fixed-assets');
        throw err;
      }
    },
  );

  app.get(
    '/finance/fixed-assets/:id/edit',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑固定资产卡片（已处置 422 只读）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editAssetPage(principal, id);
        return viewPage(reply, 'pages/finance-asset-form', { ...baseVm(env, '编辑固定资产 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该固定资产'), `/finance/fixed-assets/${id}`);
      }
    },
  );

  app.post(
    '/finance/fixed-assets/:id',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存固定资产修改（净值=原值-累计折旧且不得为负；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editAssetPage(principal, id);
          return viewPage(reply, 'pages/finance-asset-form', { ...baseVm(env, '编辑固定资产 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FinanceFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/finance/fixed-assets/${id}`);
        }
      };
      const parsed = assetFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（卡片编号 2–64 位；名称 1–200 字；原值最多 2 位小数；残值率 0–100；使用年限 1–100；启用日期 YYYY-MM-DD）');
      const form = parsed.data;
      try {
        if (form.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion，请刷新页面后重试');
        const out = await svc.saveAssetForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/finance/fixed-assets/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  // ---------- 折旧计提明细 ----------

  app.get(
    '/finance/depreciation',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 折旧计提明细列表（资产/期间筛选 + 分页 + 计提表单）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = depreciationListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_DEPRECIATION_QUERY;
      const vm = await svc.depreciationListPage(principal, query);
      return viewPage(reply, 'pages/finance-depreciation-list', { ...baseVm(env, '折旧计提 · MEDTECH OS v2'), ...vm });
    },
  );

  app.post(
    '/finance/depreciation',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 月度折旧计提（同资产同期间唯一；同步更新资产累计折旧/净值）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const parsed = depreciationFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '计提折旧失败 · MEDTECH OS v2', '请选择固定资产并填写期间（YYYY-MM）', '/finance/depreciation');
      try {
        const out = await svc.saveDepreciationForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`/finance/fixed-assets/${parsed.data.assetId}?accrued=${out.item.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '计提折旧失败 · MEDTECH OS v2', messageOf(err, '计提折旧失败'), '/finance/depreciation');
      }
    },
  );
}
