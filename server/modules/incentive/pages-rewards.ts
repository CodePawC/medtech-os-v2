/**
 * incentive SSR 页面：兑换商城（/incentive/rewards 列表/新建/编辑/详情/上下架/去兑换）与兑换申请
 * （/incentive/redemptions 列表/提交/详情/审核动作）。薄入口：视图模型在 page-service/page-model 预计算。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  redeemFormSchema,
  redemptionActionFormSchema,
  rewardFormSchema,
  toggleFormSchema,
} from './schema-forms.js';
import {
  emptyQuerySchema,
  redemptionListPageQuerySchema,
  rewardListPageQuerySchema,
  type RedemptionListPageQuery,
  type RewardListPageQuery,
} from './schema.js';
import { dropEmptyStrings } from './schema-common.js';
import type { IncentiveFormVm } from './page-model.js';
import {
  baseVm,
  isFormPost,
  makeIncentivePageKit,
  messageOf,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
} from './pages-helpers.js';
import type { IncentivePagesDeps } from './pages-core.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_REWARD_QUERY: RewardListPageQuery = { page: 1, pageSize: 20 };
const DEFAULT_REDEMPTION_QUERY: RedemptionListPageQuery = { page: 1, pageSize: 20 };

export async function registerIncentiveRewardPages(app: AppInstance, deps: IncentivePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeIncentivePageKit(env);

  // ---------- 兑换商品 ----------

  app.get(
    '/incentive/rewards',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 兑换商城列表（分类/上架筛选 + 分页 + 去兑换）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = rewardListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_REWARD_QUERY;
      const vm = await svc.rewardListPage(principal, query);
      return viewPage(reply, 'pages/incentive-rewards-list', { ...baseVm(env, '兑换商城 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/incentive/rewards/new',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建兑换商品表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newRewardPage(principal);
      return viewPage(reply, 'pages/incentive-reward-form', { ...baseVm(env, '新建兑换商品 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/incentive/rewards',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建兑换商品表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newRewardPage(principal);
        return viewPage(reply, 'pages/incentive-reward-form', { ...baseVm(env, '新建兑换商品 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as IncentiveFormVm, r.body), error: message }, code);
      };
      const parsed = rewardFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（商品编号 3–32 位字母/数字/下划线/连字符；所需积分 1–1000000 整数；库存为非负整数）');
      try {
        const out = await svc.saveRewardForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/incentive/rewards/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/incentive/rewards/:id',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 兑换商品详情（库存/所需积分/上下架/去兑换）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.rewardDetailPage(principal, id);
        return viewPage(reply, 'pages/incentive-reward-detail', { ...baseVm(env, '兑换商品详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '兑换商品不存在 · MEDTECH OS v2', messageOf(err, '兑换商品不存在'), '/incentive/rewards');
        throw err;
      }
    },
  );

  app.get(
    '/incentive/rewards/:id/edit',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑兑换商品表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editRewardPage(principal, id);
        return viewPage(reply, 'pages/incentive-reward-form', { ...baseVm(env, '编辑兑换商品 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该兑换商品'), `/incentive/rewards/${id}`);
      }
    },
  );

  app.post(
    '/incentive/rewards/:id',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存兑换商品修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editRewardPage(principal, id);
          return viewPage(reply, 'pages/incentive-reward-form', { ...baseVm(env, '编辑兑换商品 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as IncentiveFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/incentive/rewards/${id}`);
        }
      };
      const parsed = rewardFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（商品编号 3–32 位；所需积分 1–1000000 整数；库存为非负整数）');
      const form = parsed.data;
      try {
        if (form.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion，请刷新页面后重试');
        const out = await svc.saveRewardForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/incentive/rewards/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/incentive/rewards/:id/toggle',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 上架/下架兑换商品（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = toggleFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/incentive/rewards/${id}`);
      try {
        await svc.toggleRewardAction(principal, id, parsed.data.expectedVersion, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/incentive/rewards/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '状态变更失败 · MEDTECH OS v2', messageOf(err, '状态变更失败'), `/incentive/rewards/${id}`);
      }
    },
  );

  // ---------- 提交兑换申请 ----------

  app.get(
    '/incentive/rewards/:id/redeem',
    {
      config: { permission: PERMISSIONS.INCENTIVE_REDEEM },
      schema: { tags: ['pages'], summary: 'SSR 提交兑换申请表单（选择数量/备注）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.redeemPage(principal, id);
        return viewPage(reply, 'pages/incentive-redeem-form', { ...baseVm(env, '提交兑换申请 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法兑换 · MEDTECH OS v2', messageOf(err, '无法兑换该商品'), `/incentive/rewards/${id}`);
      }
    },
  );

  app.post(
    '/incentive/redemptions',
    {
      config: { permission: PERMISSIONS.INCENTIVE_REDEEM },
      schema: { tags: ['pages'], summary: 'SSR 提交兑换申请（商品行锁防超兑 + 扣分 + 流水）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const parsed = redeemFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '兑换失败 · MEDTECH OS v2', '请检查商品与兑换数量（1–10 件）', '/incentive/rewards');
      try {
        const out = await svc.saveRedeemForm(principal, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/incentive/redemptions/${out.item.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '兑换失败 · MEDTECH OS v2', messageOf(err, '兑换失败'), `/incentive/rewards/${parsed.data.rewardId}`);
      }
    },
  );

  // ---------- 兑换申请列表 / 详情 / 审核动作 ----------

  app.get(
    '/incentive/redemptions',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 兑换申请列表（状态/商品筛选 + 我的申请 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = redemptionListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_REDEMPTION_QUERY;
      const vm = await svc.redemptionListPage(principal, query);
      return viewPage(reply, 'pages/incentive-redemptions-list', { ...baseVm(env, '兑换申请 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/incentive/redemptions/:id',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 兑换申请详情（状态动作 + 关联积分流水）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.redemptionDetailPage(principal, id);
        return viewPage(reply, 'pages/incentive-redemption-detail', { ...baseVm(env, '兑换申请详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '兑换申请不存在 · MEDTECH OS v2', messageOf(err, '兑换申请不存在'), '/incentive/redemptions');
        throw err;
      }
    },
  );

  app.post(
    '/incentive/redemptions/:id/action',
    {
      config: { permission: PERMISSIONS.INCENTIVE_MANAGE },
      schema: { tags: ['pages'], summary: 'SSR 兑换审核动作（approve/reject/issue/verify/cancel；驳回/取消退分退库存）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = redemptionActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '审核动作失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/incentive/redemptions/${id}`);
      try {
        await svc.redemptionAction(principal, id, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/incentive/redemptions/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '审核动作失败 · MEDTECH OS v2', messageOf(err, '审核动作失败'), `/incentive/redemptions/${id}`);
      }
    },
  );
}
