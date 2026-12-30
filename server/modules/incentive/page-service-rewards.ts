/**
 * incentive SSR 页面服务（兑换商品 + 兑换申请，从 page-service.ts 拆出）：
 * 商品列表/新建/编辑/详情（上下架 + 去兑换）、兑换申请表单、兑换申请列表/详情（审核动作 + 关联流水）。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildIncentivePagination, buildIncentiveTabs } from './page-model.js';
import { toRedemptionRowVm, toRewardRowVm } from './page-model-lists.js';
import { buildRedemptionDetailVm, buildRewardDetailVm } from './page-model-detail.js';
import { buildRedeemForm, buildRedemptionFilterSelects, buildRewardFilterSelects, buildRewardForm } from './page-model-forms.js';
import { IncentiveRulePages } from './page-service-rules.js';
import { badRequest, readonlyError } from './page-service-core.js';
import type { RedeemForm, RedemptionActionForm, RewardForm } from './schema-forms.js';
import type {
  CreateRedemptionBody,
  CreateRewardBody,
  RedemptionActionBody,
  RedemptionListPageQuery,
  RewardListPageQuery,
  UpdateRewardBody,
} from './schema.js';
import { availableActions } from './view-model.js';

export class IncentiveRewardPages extends IncentiveRulePages {
  // ---------- 兑换商品 ----------

  async rewardListPage(principal: RequestPrincipal, query: RewardListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listRewards(principal, {
      q: query.q,
      category: query.category,
      active: query.active,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteIncentive(principal);
    const canRedeem = this.canRedeemIncentive(principal);
    const filter = { category: query.category, active: query.active };
    return {
      tabs: buildIncentiveTabs('rewards'),
      rows: list.items.map((v) => toRewardRowVm(v, canWrite, canRedeem)),
      total: list.total,
      filters: { q: query.q ?? '', category: query.category ?? '', active: query.active ?? '' },
      selects: buildRewardFilterSelects(filter),
      pagination: buildIncentivePagination({
        basePath: '/incentive/rewards',
        params: { q: query.q, category: query.category, active: query.active },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      canRedeem,
      principalName: principal.displayName,
    };
  }

  async newRewardPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildIncentiveTabs('rewards'),
      form: buildRewardForm('create', null, newSsrKey()),
      canWrite: this.canWriteIncentive(principal),
      principalName: principal.displayName,
    };
  }

  async editRewardPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const reward = await this.svc.getReward(principal, id);
    return {
      tabs: buildIncentiveTabs('rewards'),
      form: buildRewardForm('edit', reward, newSsrKey()),
      canWrite: this.canWriteIncentive(principal),
      principalName: principal.displayName,
    };
  }

  async rewardDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const reward = await this.svc.getReward(principal, id);
    const canWrite = this.canWriteIncentive(principal);
    const canRedeem = this.canRedeemIncentive(principal);
    const toggleKey = `ssr-${id}-${principal.userId}-reward-toggle-v${reward.version}`;
    const vm = buildRewardDetailVm(reward, canWrite, canRedeem, toggleKey);
    return { ...vm, tabs: buildIncentiveTabs('rewards'), principalName: principal.displayName };
  }

  async saveRewardForm(
    principal: RequestPrincipal,
    form: RewardForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      code: form.code,
      name: form.name,
      category: form.category,
      pointsCost: form.pointsCost,
      stock: form.stock,
      description: form.description,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      const body: UpdateRewardBody = { expectedVersion: opts.expectedVersion, ...common };
      return this.svc.updateReward(principal, opts.id, body, c);
    }
    const body: CreateRewardBody = { ...common, isActive: form.isActive ?? true };
    return this.svc.createReward(principal, body, c);
  }

  async toggleRewardAction(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const res = await this.svc.toggleReward(principal, id, { expectedVersion }, ctx);
    return { item: { id: res.item.id }, replayed: res.replayed };
  }

  async redeemPage(principal: RequestPrincipal, rewardId: string): Promise<Record<string, unknown>> {
    const reward = await this.svc.getReward(principal, rewardId);
    if (!reward.isActive) throw readonlyError('兑换商品已下架，不可兑换');
    if (reward.stock <= 0) throw readonlyError('兑换商品库存不足，暂不可兑换');
    const rewards = await this.svc.listActiveRewards(principal);
    const form = buildRedeemForm(newSsrKey(), rewards, reward.id);
    return {
      tabs: buildIncentiveTabs('rewards'),
      reward,
      form,
      canRedeem: this.canRedeemIncentive(principal),
      principalName: principal.displayName,
    };
  }

  // ---------- 兑换申请 ----------

  async redemptionListPage(principal: RequestPrincipal, query: RedemptionListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listRedemptions(principal, {
      q: query.q,
      status: query.status,
      rewardId: query.rewardId,
      mine: query.mine,
      page: query.page,
      pageSize: query.pageSize,
    });
    const filter = { status: query.status };
    return {
      tabs: buildIncentiveTabs('redemptions'),
      rows: list.items.map(toRedemptionRowVm),
      total: list.total,
      filters: { q: query.q ?? '', status: query.status ?? '', rewardId: query.rewardId ?? '', mine: query.mine ?? '' },
      selects: buildRedemptionFilterSelects(filter, await this.rewardOptions()),
      pagination: buildIncentivePagination({
        basePath: '/incentive/redemptions',
        params: { q: query.q, status: query.status, rewardId: query.rewardId, mine: query.mine },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canRedeem: this.canRedeemIncentive(principal),
      canManage: this.canManageIncentive(principal),
      principalName: principal.displayName,
    };
  }

  async redemptionDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const redemption = await this.svc.getRedemption(principal, id);
    const ledger = await this.svc.getRedemptionLedger(principal, id);
    const canManage = this.canManageIncentive(principal);
    const keys: Record<string, string> = {};
    for (const action of availableActions(redemption.status)) {
      keys[action] = `ssr-${id}-${principal.userId}-redemption-${action}-v${redemption.version}`;
    }
    const vm = buildRedemptionDetailVm(redemption, ledger, canManage, keys);
    return { ...vm, tabs: buildIncentiveTabs('redemptions'), principalName: principal.displayName };
  }

  async saveRedeemForm(principal: RequestPrincipal, form: RedeemForm, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: CreateRedemptionBody = { rewardId: form.rewardId, quantity: form.quantity, remark: form.remark };
    return this.svc.createRedemption(principal, body, { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey });
  }

  redemptionAction(principal: RequestPrincipal, id: string, form: RedemptionActionForm, ctx?: RequestCtx): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: RedemptionActionBody = { action: form.action, expectedVersion: form.expectedVersion, reviewNote: form.reviewNote };
    return this.svc.redemptionAction(principal, id, body, { ...ctx, idempotencyKey: (ctx && ctx.idempotencyKey) ?? form._idempotencyKey });
  }
}
