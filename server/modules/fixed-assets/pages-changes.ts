/**
 * fixed-assets SSR 页面：变更申请（/fixed-assets/changes 列表/新建/详情/批准/驳回/撤销）与
 * 盘点单（/fixed-assets/inventories 列表/新建/详情/开始/明细盘点/完成/取消）。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { changeDecisionFormSchema, changeFormSchema, inventoryActionFormSchema, inventoryFormSchema, inventoryItemFormSchema } from './schema-forms.js';
import { emptyQuerySchema, normalizeChangePageQuery, normalizeInventoryPageQuery } from './schema.js';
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

export async function registerChangeInvPages(app: AppInstance, deps: FixedAssetsPagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFixedAssetsPageKit(env);

  // ---------- 变更申请 ----------

  app.get(
    '/fixed-assets/changes',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 固定资产变更申请列表（关键词/资产/类型/状态筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const query = normalizeChangePageQuery(req.query ?? {});
      const vm = await svc.changeListPage(principal, query);
      return viewPage(reply, 'pages/fixed-assets-changes-list', { ...baseVm(env, '变更申请 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/fixed-assets/changes/new',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建变更申请表单（可带 assetId 预选资产）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const q = (req.query ?? {}) as { assetId?: string };
      const vm = await svc.newChangePage(principal, typeof q.assetId === 'string' ? q.assetId : '');
      return viewPage(reply, 'pages/fixed-assets-change-form', { ...baseVm(env, '新建变更申请 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/fixed-assets/changes',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建变更申请表单提交（同事务写卡片履历 change）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newChangePage(principal, '');
        return viewPage(reply, 'pages/fixed-assets-change-form', { ...baseVm(env, '新建变更申请 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FixedAssetsFormVm, r.body), error: message }, code);
      };
      const parsed = changeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（资产、变更类型、原因 1–1000 字；金额最多 2 位小数）');
      try {
        const out = await svc.saveChangeForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`/fixed-assets/changes/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '提交失败'));
      }
    },
  );

  app.get(
    '/fixed-assets/changes/:id',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 变更申请详情（批准/驳回/撤销动作与审批意见表单）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.changeDetailPage(principal, id);
        return viewPage(reply, 'pages/fixed-assets-change-detail', { ...baseVm(env, '变更申请详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '变更申请不存在 · MEDTECH OS v2', messageOf(err, '变更申请不存在'), '/fixed-assets/changes');
        throw err;
      }
    },
  );

  const decisionLabels: Record<'approve' | 'reject' | 'cancel', string> = {
    approve: '批准变更申请',
    reject: '驳回变更申请',
    cancel: '撤销变更申请',
  };
  for (const decisionAction of ['approve', 'reject', 'cancel'] as const) {
    const label = decisionLabels[decisionAction];
    app.post(
      `/fixed-assets/changes/:id/${decisionAction}`,
      {
        config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
        schema: { tags: ['pages'], summary: `SSR ${label}（仅待审批可操作；批准同事务应用到卡片并写履历）`, querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const r = req as unknown as FormRequest;
        const { id } = req.params as { id: string };
        if (!isFormPost(r)) return plain415(reply);
        const parsed = changeDecisionFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return notFoundView(reply, 400, '变更审批失败 · MEDTECH OS v2', '审批参数无效，请返回重试', `/fixed-assets/changes/${id}`);
        try {
          await svc.changeDecisionAction(principal, id, decisionAction, parsed.data, reqCtx(r));
          return reply.redirect(`/fixed-assets/changes/${id}`);
        } catch (err) {
          return notFoundView(reply, statusOf(err, 422), '变更审批失败 · MEDTECH OS v2', messageOf(err, '变更审批失败'), `/fixed-assets/changes/${id}`);
        }
      },
    );
  }

  // ---------- 盘点单 ----------

  app.get(
    '/fixed-assets/inventories',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 固定资产盘点单列表（关键词/状态筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const query = normalizeInventoryPageQuery(req.query ?? {});
      const vm = await svc.inventoryListPage(principal, query);
      return viewPage(reply, 'pages/fixed-assets-inventories-list', { ...baseVm(env, '资产盘点 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/fixed-assets/inventories/new',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建盘点单表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newInventoryPage(principal);
      return viewPage(reply, 'pages/fixed-assets-inventory-form', { ...baseVm(env, '新建盘点单 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/fixed-assets/inventories',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建盘点单表单提交（草稿）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newInventoryPage(principal);
        return viewPage(reply, 'pages/fixed-assets-inventory-form', { ...baseVm(env, '新建盘点单 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FixedAssetsFormVm, r.body), error: message }, code);
      };
      const parsed = inventoryFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请填写盘点单标题（1–200 字），备注最多 1000 字');
      try {
        const out = await svc.saveInventoryForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`/fixed-assets/inventories/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/fixed-assets/inventories/:id',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: { tags: ['pages'], summary: 'SSR 盘点单详情（开始/完成/取消动作 + 盘点明细列表与登记表单）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.inventoryDetailPage(principal, id);
        return viewPage(reply, 'pages/fixed-assets-inventory-detail', { ...baseVm(env, '盘点单详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '盘点单不存在 · MEDTECH OS v2', messageOf(err, '盘点单不存在'), '/fixed-assets/inventories');
        throw err;
      }
    },
  );

  const invLabels: Record<'start' | 'complete' | 'cancel', string> = {
    start: '开始盘点（快照全部未处置卡片）',
    complete: '完成盘点',
    cancel: '取消盘点',
  };
  for (const inventoryAction of ['start', 'complete', 'cancel'] as const) {
    const label = invLabels[inventoryAction];
    app.post(
      `/fixed-assets/inventories/:id/${inventoryAction}`,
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
        const parsed = inventoryActionFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return notFoundView(reply, 400, '盘点操作失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/fixed-assets/inventories/${id}`);
        try {
          await svc.inventoryAction(principal, id, inventoryAction, parsed.data, reqCtx(r));
          return reply.redirect(`/fixed-assets/inventories/${id}`);
        } catch (err) {
          return notFoundView(reply, statusOf(err, 422), '盘点操作失败 · MEDTECH OS v2', messageOf(err, '盘点操作失败'), `/fixed-assets/inventories/${id}`);
        }
      },
    );
  }

  app.post(
    '/fixed-assets/inventories/:id/items/:itemId',
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记盘点明细结果（相符/不符/盘亏/盘盈 + 实际位置 + 说明）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id, itemId } = req.params as { id: string; itemId: string };
      if (!isFormPost(r)) return plain415(reply);
      const numericItemId = Number(itemId);
      if (!Number.isInteger(numericItemId) || numericItemId < 1) {
        return notFoundView(reply, 400, '盘点登记失败 · MEDTECH OS v2', '盘点明细编号无效', `/fixed-assets/inventories/${id}`);
      }
      const parsed = inventoryItemFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '盘点登记失败 · MEDTECH OS v2', '请选择盘点结果（相符/不符/盘亏/盘盈），说明最多 1000 字', `/fixed-assets/inventories/${id}`);
      try {
        await svc.checkInventoryItemAction(principal, id, numericItemId, parsed.data, reqCtx(r));
        return reply.redirect(`/fixed-assets/inventories/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '盘点登记失败 · MEDTECH OS v2', messageOf(err, '盘点登记失败'), `/fixed-assets/inventories/${id}`);
      }
    },
  );
}
