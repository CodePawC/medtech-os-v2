/**
 * incentive SSR 页面服务（积分概览 + 积分账户 + 积分流水 + 榜单，从 page-service.ts 拆出）：
 * 预计算页面视图模型；规则/积分表单见 page-service-rules.ts，商品/兑换见 page-service-rewards.ts。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { buildIncentivePagination, buildIncentiveTabs } from './page-model.js';
import { toAccountRowVm, toLeaderboardRowVm, toLedgerRowVm } from './page-model-lists.js';
import {
  buildLeaderboardFilterSelects,
  buildLedgerFilterSelects,
  buildPointFilterSelects,
} from './page-model-forms.js';
import { IncentiveRewardPages } from './page-service-rewards.js';
import { buildLedgerDetailVm } from './page-model-detail.js';
import { pointsLabel } from './view-model.js';
import type {
  LeaderboardPageQuery,
  LedgerListPageQuery,
  PointListPageQuery,
  RedemptionListPageQuery,
} from './schema.js';

export class IncentivePageService extends IncentiveRewardPages {
  // ---------- 积分概览 ----------

  async homePage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const [stats, myAccount, myLedger, board, pendingRedemptions, activeRewards] = await Promise.all([
      this.svc.dashboardStats(principal),
      this.svc.getMyAccount(principal),
      this.svc.listMyLedger(principal, 10),
      this.svc.leaderboard(principal, { scope: 'personal', period: 'month', page: 1, pageSize: 5 }),
      this.svc.listRedemptions(principal, { mine: 'true', page: 1, pageSize: 5 }),
      this.svc.listRewards(principal, { active: 'true', page: 1, pageSize: 6 }),
    ]);
    const canWrite = this.canWriteIncentive(principal);
    const canRedeem = this.canRedeemIncentive(principal);
    const canManage = this.canManageIncentive(principal);
    return {
      tabs: buildIncentiveTabs('home'),
      principalName: principal.displayName,
      canWrite,
      canRedeem,
      canManage,
      myBalanceLabel: myAccount ? pointsLabel(myAccount.balance) : '0',
      myEarnedLabel: pointsLabel(stats.myEarned),
      myTotalEarnedLabel: myAccount ? pointsLabel(myAccount.totalEarned) : '0',
      myTotalSpentLabel: myAccount ? pointsLabel(myAccount.totalSpent) : '0',
      myDepartmentLabel: myAccount && myAccount.departmentName ? myAccount.departmentName : '未分配科室',
      stats: [
        { key: 'balance', label: '我的可用积分', value: myAccount ? `${pointsLabel(myAccount.balance)} 分` : '0 分', href: '/incentive/points/ledger' },
        { key: 'earned', label: '我的累计获得', value: `${pointsLabel(stats.myEarned)} 分`, href: '/incentive/leaderboard' },
        { key: 'rules', label: '启用积分规则', value: `${stats.activeRules} / ${stats.rules} 条`, href: '/incentive/rules' },
        { key: 'rewards', label: '上架兑换商品', value: `${stats.activeRewards} / ${stats.rewards} 件`, href: '/incentive/rewards' },
        { key: 'redemptions', label: '待审核兑换申请', value: `${stats.pendingRedemptions} 条`, href: '/incentive/redemptions' },
        { key: 'accounts', label: '积分账户总数', value: `${stats.accounts} 个`, href: '/incentive/points' },
      ],
      myLedger: myLedger.map(toLedgerRowVm),
      myLedgerCount: myLedger.length,
      myRedemptions: pendingRedemptions.items.map((v) => ({
        id: v.id,
        rewardName: v.rewardName,
        statusLabel: v.statusLabel,
        statusTone: v.status === 'verified' ? 'ok' : v.status === 'rejected' ? 'danger' : 'warn',
        totalPointsLabel: `${pointsLabel(v.totalPoints)} 分`,
        detailHref: `/incentive/redemptions/${v.id}`,
      })),
      myRedemptionCount: pendingRedemptions.total,
      topBoard: board.items.map(toLeaderboardRowVm),
      boardPeriodLabel: board.periodLabel,
      boardPeriodKey: board.periodKey,
      activeRewards: activeRewards.items.slice(0, 6).map((v) => ({
        id: v.id,
        name: v.name,
        categoryLabel: v.categoryLabel,
        pointsCostLabel: `${pointsLabel(v.pointsCost)} 分`,
        stockLabel: `${pointsLabel(v.stock)} 件`,
        detailHref: `/incentive/rewards/${v.id}`,
        inStock: v.stock > 0,
      })),
    };
  }

  // ---------- 积分账户 ----------

  async pointListPage(principal: RequestPrincipal, query: PointListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listAccounts(principal, {
      q: query.q,
      departmentId: query.departmentId,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteIncentive(principal);
    const filter = { departmentId: query.departmentId };
    return {
      tabs: buildIncentiveTabs('points'),
      rows: list.items.map(toAccountRowVm),
      total: list.total,
      filters: { q: query.q ?? '', departmentId: query.departmentId ?? '' },
      selects: buildPointFilterSelects(filter, await this.departmentOptions()),
      pagination: buildIncentivePagination({
        basePath: '/incentive/points',
        params: { q: query.q, departmentId: query.departmentId },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  // ---------- 积分流水 ----------

  async ledgerListPage(principal: RequestPrincipal, query: LedgerListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listLedger(principal, {
      q: query.q,
      userId: query.userId,
      entryType: query.entryType,
      from: query.from,
      to: query.to,
      page: query.page,
      pageSize: query.pageSize,
    });
    const filter = { userId: query.userId, entryType: query.entryType };
    return {
      tabs: buildIncentiveTabs('ledger'),
      rows: list.items.map(toLedgerRowVm),
      total: list.total,
      filters: { q: query.q ?? '', userId: query.userId ?? '', entryType: query.entryType ?? '', from: query.from ?? '', to: query.to ?? '' },
      selects: buildLedgerFilterSelects(filter, await this.userOptions()),
      pagination: buildIncentivePagination({
        basePath: '/incentive/points/ledger',
        params: { q: query.q, userId: query.userId, entryType: query.entryType, from: query.from, to: query.to },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      principalName: principal.displayName,
    };
  }

  async ledgerDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const ledger = await this.svc.getLedger(principal, id);
    return { ...buildLedgerDetailVm(ledger), tabs: buildIncentiveTabs('ledger'), principalName: principal.displayName };
  }

  // ---------- 榜单 ----------

  async leaderboardPage(principal: RequestPrincipal, query: LeaderboardPageQuery): Promise<Record<string, unknown>> {
    const data = await this.svc.leaderboard(principal, {
      scope: query.scope,
      period: query.period,
      periodKey: query.periodKey,
      page: query.page,
      pageSize: query.pageSize,
    });
    const rows = data.items.map(toLeaderboardRowVm);
    return {
      tabs: buildIncentiveTabs('leaderboard'),
      rows,
      total: data.total,
      boardTitle: `${data.scopeLabel} · ${data.periodLabel}`,
      periodKey: data.periodKey,
      periodRangeLabel: `${data.from} 至 ${data.to}（不含）`,
      filters: { scope: data.scope, period: data.period, periodKey: data.periodKey },
      selects: buildLeaderboardFilterSelects({ scope: data.scope, period: data.period }),
      pagination: buildIncentivePagination({
        basePath: '/incentive/leaderboard',
        params: { scope: data.scope, period: data.period, periodKey: data.periodKey },
        page: query.page,
        pageSize: query.pageSize,
        total: data.total,
      }),
      principalName: principal.displayName,
    };
  }
}

export type { RedemptionListPageQuery };
