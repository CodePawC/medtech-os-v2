/**
 * incentive 服务（S5 P1 报修积分 / 榜单 / 兑换）：
 * 积分规则与账户/流水查询、积分发放与人工调整、兑换商品维护、兑换申请与审核/发放/核销/取消、榜单聚合。
 * 写操作全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import * as rRepo from './repository-rewards.js';
import { RuleAndPointsCommands } from './commands-rules.js';
import { RewardAndRedemptionCommands } from './commands-rewards.js';
import { RedemptionActionCommands } from './commands-redemption-actions.js';
import {
  leaderboardPeriod,
  leaderboardPeriodLabel,
  leaderboardScope,
  leaderboardScopeLabel,
  toAccountView,
  toLeaderboardEntries,
  toLedgerView,
  toRedemptionView,
  toRewardView,
  toRuleView,
} from './view-model.js';
import { periodRange, shanghaiToday, yearRange, type PeriodRange } from './calc.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  AccountView,
  AdjustPointsBody,
  AwardPointsBody,
  CreateRedemptionBody,
  CreateRewardBody,
  CreateRuleBody,
  LeaderboardEntryView,
  LeaderboardQuery,
  LedgerView,
  ListLedgerQuery,
  ListPointsQuery,
  ListRedemptionsQuery,
  ListRewardsQuery,
  ListRulesQuery,
  RedemptionActionBody,
  RedemptionView,
  RewardView,
  RuleView,
  ToggleRewardBody,
  ToggleRuleBody,
  UpdateRewardBody,
  UpdateRuleBody,
} from './schema.js';

export interface IncentiveServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface ListResult<T> {
  readonly items: T[];
  readonly total: number;
}

export interface WriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}

export interface LeaderboardResult {
  readonly scope: string;
  readonly scopeLabel: string;
  readonly period: string;
  readonly periodLabel: string;
  readonly periodKey: string;
  readonly from: string;
  readonly to: string;
  readonly items: LeaderboardEntryView[];
  readonly total: number;
}

export interface DashboardStats {
  readonly rules: number;
  readonly activeRules: number;
  readonly accounts: number;
  readonly ledger: number;
  readonly rewards: number;
  readonly activeRewards: number;
  readonly pendingRedemptions: number;
  readonly totalBalance: number;
  readonly totalEarned: number;
  readonly myEarned: number;
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

/** 解析榜单周期：月榜 YYYY-MM（缺省当月），年榜 YYYY（缺省当年；YYYY-MM 取年份）。 */
export function resolveLeaderboardPeriod(period: string, periodKey?: string): { periodKey: string; from: string; to: string } {
  const today = shanghaiToday();
  let key: string;
  let range: PeriodRange | null;
  if (period === 'year') {
    const raw = periodKey && periodKey !== '' ? periodKey.slice(0, 4) : today.slice(0, 4);
    const year = Number(raw);
    key = String(year);
    range = yearRange(year);
    if (!range) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '年度周期格式应为 YYYY', { field: 'periodKey' });
  } else {
    key = periodKey && periodKey !== '' ? periodKey : today.slice(0, 7);
    range = periodRange(key);
    if (!range) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '月度周期格式应为 YYYY-MM', { field: 'periodKey' });
  }
  return { periodKey: key, from: range.from, to: range.to };
}

export class IncentiveService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly ruleCommands: RuleAndPointsCommands;
  private readonly rewardCommands: RewardAndRedemptionCommands;
  private readonly redemptionCommands: RedemptionActionCommands;

  constructor(opts: IncentiveServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    const deps = (): CommandDeps => this.cmdDeps();
    this.ruleCommands = new RuleAndPointsCommands(deps);
    this.rewardCommands = new RewardAndRedemptionCommands(deps);
    this.redemptionCommands = new RedemptionActionCommands(deps);
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 积分规则 ----------

  async listRules(_principal: RequestPrincipal, query: ListRulesQuery): Promise<ListResult<RuleView>> {
    const { rows, total } = await repo.listRules(this.db(), {
      q: query.q,
      category: query.category,
      active: query.active === undefined ? undefined : query.active === 'true',
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toRuleView), total };
  }

  async getRule(_principal: RequestPrincipal, id: string): Promise<RuleView> {
    const row = await repo.findRuleById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.INCENTIVE_RULE_NOT_FOUND, HTTP_STATUS.notFound, '积分规则不存在');
    return toRuleView(row);
  }

  async listActiveRules(_principal: RequestPrincipal): Promise<RuleView[]> {
    const rows = await repo.listActiveRules(this.db());
    return rows.map(toRuleView);
  }

  async createRule(principal: RequestPrincipal, body: CreateRuleBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RuleView>> {
    const res = await this.ruleCommands.createRule(principal, body, ctx);
    return { item: await this.getRule(principal, res.id), replayed: res.replayed };
  }

  async updateRule(principal: RequestPrincipal, id: string, body: UpdateRuleBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RuleView>> {
    const res = await this.ruleCommands.updateRule(principal, id, body, ctx);
    return { item: await this.getRule(principal, res.id), replayed: res.replayed };
  }

  async toggleRule(principal: RequestPrincipal, id: string, body: ToggleRuleBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RuleView>> {
    const res = await this.ruleCommands.toggleRule(principal, id, body, ctx);
    return { item: await this.getRule(principal, res.id), replayed: res.replayed };
  }

  // ---------- 积分账户 / 流水 ----------

  async listAccounts(_principal: RequestPrincipal, query: ListPointsQuery): Promise<ListResult<AccountView>> {
    const { rows, total } = await repo.listAccounts(this.db(), {
      q: query.q,
      departmentId: query.departmentId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toAccountView), total };
  }

  async getAccount(_principal: RequestPrincipal, userId: string): Promise<AccountView> {
    const row = await repo.findAccountByUserId(this.db(), userId);
    if (!row) throw new AppError(ERROR_CODES.INCENTIVE_NOT_FOUND, HTTP_STATUS.notFound, '积分账户不存在');
    return toAccountView(row);
  }

  async getMyAccount(principal: RequestPrincipal): Promise<AccountView | null> {
    const row = await repo.findAccountByUserId(this.db(), principal.userId);
    return row ? toAccountView(row) : null;
  }

  async listLedger(_principal: RequestPrincipal, query: ListLedgerQuery): Promise<ListResult<LedgerView>> {
    const { rows, total } = await repo.listLedger(this.db(), {
      q: query.q,
      userId: query.userId,
      entryType: query.entryType,
      from: query.from,
      to: query.to,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toLedgerView), total };
  }

  async getLedger(_principal: RequestPrincipal, id: string): Promise<LedgerView> {
    const row = await repo.findLedgerById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.INCENTIVE_NOT_FOUND, HTTP_STATUS.notFound, '积分流水不存在');
    return toLedgerView(row);
  }

  async listMyLedger(principal: RequestPrincipal, limit = 20): Promise<LedgerView[]> {
    const rows = await repo.listLedgerByUser(this.db(), principal.userId, limit);
    return rows.map(toLedgerView);
  }

  async awardPoints(principal: RequestPrincipal, body: AwardPointsBody, ctx: RequestCtx = {}): Promise<WriteOutcome<LedgerView>> {
    const res = await this.ruleCommands.award(principal, body, ctx);
    return { item: await this.getLedger(principal, res.id), replayed: res.replayed };
  }

  async adjustPoints(principal: RequestPrincipal, body: AdjustPointsBody, ctx: RequestCtx = {}): Promise<WriteOutcome<LedgerView>> {
    const res = await this.ruleCommands.adjust(principal, body, ctx);
    return { item: await this.getLedger(principal, res.id), replayed: res.replayed };
  }

  // ---------- 兑换商品 ----------

  async listRewards(_principal: RequestPrincipal, query: ListRewardsQuery): Promise<ListResult<RewardView>> {
    const { rows, total } = await rRepo.listRewards(this.db(), {
      q: query.q,
      category: query.category,
      active: query.active === undefined ? undefined : query.active === 'true',
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toRewardView), total };
  }

  async getReward(_principal: RequestPrincipal, id: string): Promise<RewardView> {
    const row = await rRepo.findRewardById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.INCENTIVE_REWARD_NOT_FOUND, HTTP_STATUS.notFound, '兑换商品不存在');
    return toRewardView(row);
  }

  async listActiveRewards(_principal: RequestPrincipal): Promise<RewardView[]> {
    const rows = await rRepo.listActiveRewards(this.db());
    return rows.map(toRewardView);
  }

  async createReward(principal: RequestPrincipal, body: CreateRewardBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RewardView>> {
    const res = await this.rewardCommands.createReward(principal, body, ctx);
    return { item: await this.getReward(principal, res.id), replayed: res.replayed };
  }

  async updateReward(principal: RequestPrincipal, id: string, body: UpdateRewardBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RewardView>> {
    const res = await this.rewardCommands.updateReward(principal, id, body, ctx);
    return { item: await this.getReward(principal, res.id), replayed: res.replayed };
  }

  async toggleReward(principal: RequestPrincipal, id: string, body: ToggleRewardBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RewardView>> {
    const res = await this.rewardCommands.toggleReward(principal, id, body, ctx);
    return { item: await this.getReward(principal, res.id), replayed: res.replayed };
  }

  // ---------- 兑换申请 ----------

  async listRedemptions(principal: RequestPrincipal, query: ListRedemptionsQuery): Promise<ListResult<RedemptionView>> {
    const { rows, total } = await rRepo.listRedemptions(this.db(), {
      q: query.q,
      status: query.status,
      rewardId: query.rewardId,
      userId: query.mine === 'true' ? principal.userId : undefined,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toRedemptionView), total };
  }

  async getRedemption(_principal: RequestPrincipal, id: string): Promise<RedemptionView> {
    const row = await rRepo.findRedemptionById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.INCENTIVE_REDEMPTION_NOT_FOUND, HTTP_STATUS.notFound, '兑换申请不存在');
    return toRedemptionView(row);
  }

  async getRedemptionLedger(_principal: RequestPrincipal, id: string): Promise<LedgerView[]> {
    const rows = await repo.listLedgerByRedemption(this.db(), id);
    return rows.map(toLedgerView);
  }

  async createRedemption(principal: RequestPrincipal, body: CreateRedemptionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RedemptionView>> {
    const res = await this.rewardCommands.createRedemption(principal, body, ctx);
    return { item: await this.getRedemption(principal, res.id), replayed: res.replayed };
  }

  async redemptionAction(principal: RequestPrincipal, id: string, body: RedemptionActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RedemptionView>> {
    const res = await this.redemptionCommands.action(principal, id, body, ctx);
    return { item: await this.getRedemption(principal, res.id), replayed: res.replayed };
  }

  // ---------- 榜单 ----------

  async leaderboard(_principal: RequestPrincipal, query: LeaderboardQuery): Promise<LeaderboardResult> {
    const scope = leaderboardScope(query.scope);
    const period = leaderboardPeriod(query.period);
    const range = resolveLeaderboardPeriod(period, query.periodKey);
    const limit = query.pageSize;
    const offset = (query.page - 1) * query.pageSize;
    const { rows, total } =
      scope === 'department'
        ? await rRepo.leaderboardDepartment(this.db(), range.from, range.to, limit, offset)
        : await rRepo.leaderboardPersonal(this.db(), range.from, range.to, limit, offset);
    return {
      scope,
      scopeLabel: leaderboardScopeLabel(scope),
      period,
      periodLabel: leaderboardPeriodLabel(period),
      periodKey: range.periodKey,
      from: range.from,
      to: range.to,
      items: toLeaderboardEntries(rows, offset),
      total,
    };
  }

  // ---------- 首页概览 ----------

  async dashboardStats(principal: RequestPrincipal): Promise<DashboardStats> {
    const db = this.db();
    const [counts, myEarned] = await Promise.all([repo.dashboardCounts(db), rRepo.myEarnedTotal(db, principal.userId)]);
    return { ...counts, myEarned };
  }

  // ---------- 权限辅助（页面/服务用） ----------

  canWriteIncentive(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.INCENTIVE_WRITE);
  }

  canRedeemIncentive(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.INCENTIVE_REDEEM);
  }

  canManageIncentive(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.INCENTIVE_MANAGE);
  }
}
