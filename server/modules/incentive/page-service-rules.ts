/**
 * incentive SSR 页面服务（积分规则 + 积分发放/调整表单，从 page-service.ts 拆出）：
 * 规则列表/新建/编辑/详情（启停动作）与积分发放/人工调整表单页；模板只做展示循环。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildIncentivePagination, buildIncentiveTabs } from './page-model.js';
import { toRuleRowVm } from './page-model-lists.js';
import { buildRuleDetailVm } from './page-model-detail.js';
import { buildAdjustForm, buildAwardForm, buildRuleFilterSelects, buildRuleForm } from './page-model-forms.js';
import { IncentivePageCore, badRequest } from './page-service-core.js';
import type { AdjustForm, AwardForm, RuleForm } from './schema-forms.js';
import type {
  AdjustPointsBody,
  AwardPointsBody,
  CreateRuleBody,
  RuleListPageQuery,
  UpdateRuleBody,
} from './schema.js';

export class IncentiveRulePages extends IncentivePageCore {
  // ---------- 积分规则 ----------

  async ruleListPage(principal: RequestPrincipal, query: RuleListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listRules(principal, {
      q: query.q,
      category: query.category,
      active: query.active,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteIncentive(principal);
    const filter = { category: query.category, active: query.active };
    return {
      tabs: buildIncentiveTabs('rules'),
      rows: list.items.map((v) => toRuleRowVm(v, canWrite)),
      total: list.total,
      filters: { q: query.q ?? '', category: query.category ?? '', active: query.active ?? '' },
      selects: buildRuleFilterSelects(filter),
      pagination: buildIncentivePagination({
        basePath: '/incentive/rules',
        params: { q: query.q, category: query.category, active: query.active },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newRulePage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildIncentiveTabs('rules'),
      form: buildRuleForm('create', null, newSsrKey()),
      canWrite: this.canWriteIncentive(principal),
      principalName: principal.displayName,
    };
  }

  async editRulePage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const rule = await this.svc.getRule(principal, id);
    return {
      tabs: buildIncentiveTabs('rules'),
      form: buildRuleForm('edit', rule, newSsrKey()),
      canWrite: this.canWriteIncentive(principal),
      principalName: principal.displayName,
    };
  }

  async ruleDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const rule = await this.svc.getRule(principal, id);
    const canWrite = this.canWriteIncentive(principal);
    const toggleKey = `ssr-${id}-${principal.userId}-rule-toggle-v${rule.version}`;
    const vm = buildRuleDetailVm(rule, canWrite, toggleKey);
    return { ...vm, tabs: buildIncentiveTabs('rules'), principalName: principal.displayName };
  }

  async saveRuleForm(
    principal: RequestPrincipal,
    form: RuleForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      code: form.code,
      name: form.name,
      category: form.category,
      points: form.points,
      maxPerMonth: form.maxPerMonth,
      description: form.description,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      const body: UpdateRuleBody = { expectedVersion: opts.expectedVersion, ...common };
      return this.svc.updateRule(principal, opts.id, body, c);
    }
    const body: CreateRuleBody = { ...common, isActive: form.isActive ?? true };
    return this.svc.createRule(principal, body, c);
  }

  /** 详情页启停表单：取当前 version 作为 expectedVersion 提交。 */
  async toggleRuleAction(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const res = await this.svc.toggleRule(principal, id, { expectedVersion }, ctx);
    return { item: { id: res.item.id }, replayed: res.replayed };
  }

  // ---------- 积分发放 / 人工调整 ----------

  async newAwardPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const [users, rules] = await Promise.all([this.userOptions(), this.ruleOptions()]);
    return {
      tabs: buildIncentiveTabs('points'),
      form: buildAwardForm(newSsrKey(), users, rules),
      canWrite: this.canWriteIncentive(principal),
      principalName: principal.displayName,
    };
  }

  async newAdjustPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const users = await this.userOptions();
    return {
      tabs: buildIncentiveTabs('points'),
      form: buildAdjustForm(newSsrKey(), users),
      canWrite: this.canWriteIncentive(principal),
      principalName: principal.displayName,
    };
  }

  async saveAwardForm(principal: RequestPrincipal, form: AwardForm, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: AwardPointsBody = {
      userId: form.userId,
      ruleId: form.ruleId,
      points: form.points,
      sourceType: form.sourceType ? form.sourceType : undefined,
      sourceId: form.sourceId,
      occurredOn: form.occurredOn,
      note: form.note,
    };
    return this.svc.awardPoints(principal, body, { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey });
  }

  async saveAdjustForm(principal: RequestPrincipal, form: AdjustForm, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: AdjustPointsBody = {
      userId: form.userId,
      points: form.points,
      occurredOn: form.occurredOn,
      note: form.note,
    };
    return this.svc.adjustPoints(principal, body, { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey });
  }
}
