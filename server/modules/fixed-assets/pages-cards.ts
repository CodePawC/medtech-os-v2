/**
 * fixed-assets SSR 页面：固定资产卡片（/fixed-assets 列表/新建/编辑/详情/状态变更/折旧计提）。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。写请求由全局守卫强制 CSRF；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { assetFormSchema, assetStatusFormSchema, depreciateFormSchema } from './schema-forms.js';
import { emptyQuerySchema, normalizeAssetPageQuery } from './schema.js';
import { dropEmptyStrings } from './schema-common.js';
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
/** 页面查询的宽松校验：空串/非法值回退默认，不因筛选参数 400（页面自行 safeParse）。 */
const LOOSE_QUERY = { querystring: z.unknown() } as const;

export async function registerCardPages(app: AppInstance, deps: FixedAssetsPagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFixedAssetsPageKit(env);

  app.get(
    '/fixed-assets',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 固定资产卡片列表（关键词/分类/状态/使用科室筛选 + 分页 + 累计折旧/净值）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const query = normalizeAssetPageQuery(dropEmptyStrings(req.query ?? {}));
      const vm = await svc.assetListPage(principal, query);
      return viewPage(reply, 'pages/fixed-assets-list', { ...baseVm(env, '固定资产台账 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/fixed-assets/new',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建固定资产卡片表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newAssetPage(principal);
      return viewPage(reply, 'pages/fixed-assets-form', { ...baseVm(env, '新建固定资产 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/fixed-assets',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建固定资产卡片表单提交（cardNo 留空自动生成；同事务写履历 create）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newAssetPage(principal);
        return viewPage(reply, 'pages/fixed-assets-form', { ...baseVm(env, '新建固定资产 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FixedAssetsFormVm, r.body), error: message }, code);
      };
      const parsed = assetFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（卡片编号可留空自动生成，填写须 2–64 位；名称 1–200 字；原值最多 2 位小数；残值率 0–100；使用年限 1–100；启用日期 YYYY-MM-DD）');
      try {
        const out = await svc.saveAssetForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/fixed-assets/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/fixed-assets/:id',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 固定资产详情（卡片信息 + 履历时间线 + 折旧计提明细 + 关联变更）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.assetDetailPage(principal, id);
        return viewPage(reply, 'pages/fixed-assets-detail', { ...baseVm(env, '固定资产详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '固定资产不存在 · MEDTECH OS v2', messageOf(err, '固定资产不存在'), '/fixed-assets');
        throw err;
      }
    },
  );

  app.get(
    '/fixed-assets/:id/edit',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑固定资产卡片（已处置 422 只读）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editAssetPage(principal, id);
        return viewPage(reply, 'pages/fixed-assets-form', { ...baseVm(env, '编辑固定资产 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该固定资产'), `/fixed-assets/${id}`);
      }
    },
  );

  app.post(
    '/fixed-assets/:id',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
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
          return viewPage(reply, 'pages/fixed-assets-form', { ...baseVm(env, '编辑固定资产 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FixedAssetsFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/fixed-assets/${id}`);
        }
      };
      const parsed = assetFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（卡片编号 2–64 位；名称 1–200 字；原值最多 2 位小数；残值率 0–100；使用年限 1–100；启用日期 YYYY-MM-DD）');
      const form = parsed.data;
      try {
        if (form.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion，请刷新页面后重试');
        const out = await svc.saveAssetForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/fixed-assets/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/fixed-assets/:id/status',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 固定资产状态变更（在用/闲置/待报废/已处置；已处置终态只读；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = assetStatusFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '状态变更失败 · MEDTECH OS v2', '状态变更参数无效，请返回重试', `/fixed-assets/${id}`);
      try {
        await svc.assetStatusAction(principal, id, {
          expectedVersion: parsed.data.expectedVersion,
          status: parsed.data.status,
          comment: parsed.data.comment,
          _idempotencyKey: parsed.data._idempotencyKey,
        }, reqCtx(r));
        return reply.redirect(`/fixed-assets/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '状态变更失败 · MEDTECH OS v2', messageOf(err, '状态变更失败'), `/fixed-assets/${id}`);
      }
    },
  );

  app.post(
    '/fixed-assets/:id/depreciate',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 计提月度折旧（同资产同期间唯一；同步更新累计折旧/净值/version 并写履历）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = depreciateFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '计提折旧失败 · MEDTECH OS v2', '请填写计提期间（YYYY-MM）与备注（最多 500 字）', `/fixed-assets/${id}`);
      try {
        await svc.depreciateAction(principal, id, parsed.data, reqCtx(r));
        return reply.redirect(`/fixed-assets/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '计提折旧失败 · MEDTECH OS v2', messageOf(err, '计提折旧失败'), `/fixed-assets/${id}`);
      }
    },
  );
}
