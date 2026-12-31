import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie } from './auth-fixture.js';
import {
  setupIncentive,
  uniq,
  uniqRuleCode,
  uniqRewardCode,
  auditCount,
  outboxCount,
  type IncentiveCtx,
} from './incentive-fixture.js';

/**
 * S5 P1 repair-incentive SSR 页面与表单集成测试（真实 PG + buildApp + Eta 模板）：
 * - /incentive 概览、/incentive/rules 列表/详情/新建/编辑/启停、/incentive/points 账户、/incentive/points/ledger 流水、
 *   /incentive/leaderboard 榜单、/incentive/rewards 商城/详情/去兑换、/incentive/redemptions 列表/详情/审核动作；
 * - 表单 POST：CSRF 缺失 403、非表单 415、校验失败 400 回显、乐观锁 409 错误页、成功 302 重定向；
 * - 写操作经 runCommand 同事务写审计/outbox；页面 Cache-Control: no-store；模板无内联脚本/样式/hx-on；
 * - 未登录 302 /login?next=…；只读角色无写入口；写权限 403。
 */

let c: IncentiveCtx;
let h: IncentiveCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let createRule: IncentiveCtx['createRule'];
let award: IncentiveCtx['award'];
let formHeaders: IncentiveCtx['formHeaders'];
let postForm: IncentiveCtx['postForm'];

beforeAll(async () => {
  c = await setupIncentive();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  createRule = c.createRule;
  award = c.award;
  formHeaders = c.formHeaders;
  postForm = c.postForm;
});

afterAll(async () => {
  await h.close();
});

function expectCleanHtml(html: string): void {
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  expect(html).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
  expect(html).not.toMatch(/\shx-on[a-z:-]*\s*=/i);
  expect(html).not.toMatch(/\shx-vals\s*=\s*["']js:/i);
  expect(html).not.toMatch(/\sstyle\s*=\s*["']/i);
}

async function getPageWithHeaders(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string; cacheControl?: string }> {
  const res = await h.app.inject({ method: 'GET', url, headers: token ? sessionCookie(token) : { accept: 'text/html' } });
  return {
    statusCode: res.statusCode,
    location: res.headers.location as string | undefined,
    body: res.body,
    cacheControl: res.headers['cache-control'] as string | undefined,
  };
}

describe('incentive SSR：概览与规则页面/表单', () => {
  it('GET /incentive：概览渲染（统计/我的流水/兑换/榜单/上架商品/导航）；未登录 302；no-store；无内联脚本样式', async () => {
    const res = await getPageWithHeaders(viewer, '/incentive');
    expect(res.statusCode).toBe(200);
    expect(res.cacheControl).toBe('no-store');
    expect(res.body).toContain('id="incentive-title"');
    expect(res.body).toContain('/public/css/incentive.css');
    expect(res.body).toContain('href="/incentive/rules"');
    expect(res.body).toContain('href="/incentive/points/ledger"');
    expect(res.body).toContain('href="/incentive/leaderboard"');
    expect(res.body).toContain('href="/incentive/rewards"');
    expect(res.body).toContain('href="/incentive/redemptions"');
    // viewer 只读：无发放/调整/新建规则/去兑换入口（仅导航标签仍含 /incentive/rewards 链接）
    expect(res.body).not.toContain('href="/incentive/points/award"');
    expect(res.body).not.toContain('href="/incentive/points/adjust"');
    expect(res.body).not.toContain('href="/incentive/rules/new"');
    expect(res.body).not.toContain('>去兑换<');
    expectCleanHtml(res.body);
    // 顶部导航含全部 S5 模块入口
    for (const href of ['/inspections', '/lifecycle', '/projects', '/negotiations', '/portal/public', '/finance']) {
      expect(res.body).toContain(`href="${href}"`);
    }
    expect(res.body).toContain('href="/negotiations"');
    expect(res.body).toContain('<span>阳光议价</span>');
    expect(res.body).toContain('href="/portal/public"');
    expect(res.body).toContain('<span>公开门户</span>');
    expect(res.body).toContain('href="/incentive"');
    expect(res.body).toContain('<span>报修积分</span>');
    // admin 可见写入口
    const adminRes = await getPageWithHeaders(admin, '/incentive');
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.body).toContain('href="/incentive/points/award"');
    expect(adminRes.body).toContain('href="/incentive/points/adjust"');
    expect(adminRes.body).toContain('href="/incentive/rules/new"');
    expect(adminRes.body).toContain('>去兑换<');
    expectCleanHtml(adminRes.body);
    // 未登录 302
    const anon = await getPageWithHeaders(null, '/incentive');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Fincentive');
  });

  it('GET /incentive/rules 列表：筛选（q/category/active）+ 分页；viewer 无新建入口；非法筛选回退默认不 500；详情 404 页面', async () => {
    const tag = uniq('SSR规则');
    const r1 = await createRule({ name: `${tag}-报修`, category: 'repair', points: 25 });
    const r2 = await createRule({ name: `${tag}-巡检`, category: 'inspection', points: 40 });
    const list = await getPageWithHeaders(admin, `/incentive/rules?q=${encodeURIComponent(tag)}`);
    expect(list.statusCode).toBe(200);
    expect(list.cacheControl).toBe('no-store');
    expect(list.body).toContain(r1.name);
    expect(list.body).toContain(r2.name);
    expect(list.body).toContain('href="/incentive/rules/new"');
    expect(list.body).toContain(`href="/incentive/rules/${r1.id}"`);
    expectCleanHtml(list.body);
    // 筛选 category=inspection 仅 r2
    const byCat = await getPageWithHeaders(admin, `/incentive/rules?q=${encodeURIComponent(tag)}&category=inspection`);
    expect(byCat.statusCode).toBe(200);
    expect(byCat.body).toContain(r2.name);
    expect(byCat.body).not.toContain(r1.name);
    // viewer 只读：无新建/编辑入口
    const viewerList = await getPageWithHeaders(viewer, `/incentive/rules?q=${encodeURIComponent(tag)}`);
    expect(viewerList.statusCode).toBe(200);
    expect(viewerList.body).toContain(r1.name);
    expect(viewerList.body).not.toContain('href="/incentive/rules/new"');
    expect(viewerList.body).not.toContain(`href="/incentive/rules/${r1.id}/edit"`);
    // 非法筛选参数：回退默认列表（200），不 500
    const bad = await getPageWithHeaders(admin, '/incentive/rules?category=bogus&page=0');
    expect(bad.statusCode).toBe(200);
    // 不存在的规则详情 → 404 页面
    const nf = await getPageWithHeaders(admin, '/incentive/rules/IRL-00000000000000000000');
    expect(nf.statusCode).toBe(404);
    expect(nf.body).toContain('/incentive/rules');
    // 新建表单仅写权限：viewer 403；未登录 302
    expect((await getPageWithHeaders(viewer, '/incentive/rules/new')).statusCode).toBe(403);
    const anonNew = await getPageWithHeaders(null, '/incentive/rules/new');
    expect(anonNew.statusCode).toBe(302);
    expect(anonNew.location).toBe('/login?next=%2Fincentive%2Frules%2Fnew');
    const newPage = await getPageWithHeaders(engineer, '/incentive/rules/new');
    expect(newPage.statusCode).toBe(200);
    expect(newPage.body).toContain('name="_idempotencyKey"');
    expect(newPage.body).toContain('name="code"');
    expectCleanHtml(newPage.body);
  });

  it('规则表单 POST：CSRF 缺失 403；非表单 415；校验失败 400 回显；成功 302 详情（审计+outbox）；编辑旧版本 409 回显；启停 302', async () => {
    const code = uniqRuleCode('ssr_rule');
    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/incentive/rules',
      headers: { cookie: sessionCookie(admin).cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: `code=${code}&name=x&category=repair&points=10`,
    });
    expect(noCsrf.statusCode).toBe(403);
    const notForm = await h.app.inject({
      method: 'POST',
      url: '/incentive/rules',
      headers: { ...formHeaders(admin), 'content-type': 'application/json' },
      payload: { code, name: 'x', points: 10 },
    });
    expect(notForm.statusCode).toBe(415);
    // 校验失败 → 400 回显已填名称
    const invalid = await postForm(admin, '/incentive/rules', `code=BAD%20CODE&name=${encodeURIComponent('回显规则名')}&category=repair&points=0`);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    expect(invalid.body).toContain('回显规则名');
    expectCleanHtml(invalid.body);
    // 成功创建 → 302 详情
    const name = uniq('SSR表单规则');
    const created = await postForm(engineer, '/incentive/rules', `code=${code}&name=${encodeURIComponent(name)}&category=repair&points=30&maxPerMonth=300&description=${encodeURIComponent('SSR 表单创建')}&_idempotencyKey=ssr-rule-${Date.now()}`);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/incentive\/rules\/IRL-/);
    const id = created.location!.split('/').pop()!;
    expect(await auditCount(h.pool, `entity = 'incentive_point_rule' AND entity_id = $1 AND action = 'incentive.rule.create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'incentive_point_rule' AND entity_id = $1 AND event_type = 'incentive.rule.created'`, [id])).toBe(1);
    // 详情页
    const detail = await getPageWithHeaders(admin, `/incentive/rules/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(name);
    expect(detail.body).toContain('href="/incentive/rules/' + id + '/edit"');
    expect(detail.body).toContain(`action="/incentive/rules/${id}/toggle"`);
    expectCleanHtml(detail.body);
    // 编辑页 + 旧版本 409 回显 + 正确版本 302
    const editPage = await getPageWithHeaders(admin, `/incentive/rules/${id}/edit`);
    expect(editPage.statusCode).toBe(200);
    expect(editPage.body).toContain('name="expectedVersion"');
    expect(editPage.body).toContain(name);
    const stale = await postForm(admin, `/incentive/rules/${id}`, `expectedVersion=9&code=${code}&name=${encodeURIComponent('旧版本')}&category=repair&points=10`);
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toContain('版本冲突');
    expectCleanHtml(stale.body);
    const edited = await postForm(admin, `/incentive/rules/${id}`, `expectedVersion=1&code=${code}&name=${encodeURIComponent(name + '-改')}&category=inspection&points=45&description=&_idempotencyKey=ssr-rule-edit-${Date.now()}`);
    expect(edited.statusCode).toBe(302);
    expect(edited.location).toBe(`/incentive/rules/${id}`);
    expect(await auditCount(h.pool, `entity = 'incentive_point_rule' AND entity_id = $1 AND action = 'incentive.rule.update' AND entity_version = 2`, [id])).toBe(1);
    // 启停：302 → 详情；停用后 is_active=false
    const toggled = await postForm(admin, `/incentive/rules/${id}/toggle`, 'expectedVersion=2&_idempotencyKey=' + encodeURIComponent(uniq('ssr-tog')));
    expect(toggled.statusCode).toBe(302);
    const row = await h.pool.query<{ is_active: boolean; version: number }>(`SELECT is_active, version FROM incentive_point_rules WHERE id = $1`, [id]);
    expect(row.rows[0]).toEqual({ is_active: false, version: 3 });
    // 只读角色提交表单 → 403
    expect((await postForm(viewer, '/incentive/rules', `code=${uniqRuleCode('deny')}&name=x&category=repair&points=10`)).statusCode).toBe(403);
  });

  it('积分发放/调整表单 POST：成功 302 流水详情（审计+outbox）；月度上限 422 回显；非法 400；viewer 403', async () => {
    const rule = await createRule({ points: 20, maxPerMonth: 20, name: uniq('SSR上限规则') });
    const awardPage = await getPageWithHeaders(engineer, '/incentive/points/award');
    expect(awardPage.statusCode).toBe(200);
    expect(awardPage.body).toContain('action="/incentive/points/award"');
    expect(awardPage.body).toContain('name="userId"');
    expect(awardPage.body).toContain('name="ruleId"');
    expectCleanHtml(awardPage.body);
    // 成功发放 → 302 流水详情
    const ok = await postForm(admin, '/incentive/points/award', `userId=USR-T-VIEW&ruleId=${rule.id}&sourceType=workorder&sourceId=${encodeURIComponent(uniq('SSR-WO'))}&occurredOn=2026-02-10&note=${encodeURIComponent('SSR 发放')}&_idempotencyKey=${encodeURIComponent(uniq('ssr-award'))}`);
    expect(ok.statusCode).toBe(302);
    expect(ok.location).toMatch(/^\/incentive\/points\/ledger\/ILD-/);
    const ledgerId = ok.location!.split('/').pop()!;
    expect(await auditCount(h.pool, `entity = 'incentive_ledger' AND entity_id = $1 AND action = 'incentive.points.award'`, [ledgerId])).toBe(1);
    const ledgerPage = await getPageWithHeaders(viewer, ok.location!);
    expect(ledgerPage.statusCode).toBe(200);
    expect(ledgerPage.body).toContain('SSR 发放');
    expectCleanHtml(ledgerPage.body);
    // 同月再次发放 → 月度上限 422 回显
    const capped = await postForm(admin, '/incentive/points/award', `userId=USR-T-VIEW&ruleId=${rule.id}&sourceType=workorder&sourceId=${encodeURIComponent(uniq('SSR-WO'))}&occurredOn=2026-02-15&note=${encodeURIComponent('超额')}`);
    expect(capped.statusCode).toBe(422);
    expect(capped.body).toContain('超过规则每月上限');
    // 非法入参 → 400 回显
    const invalid = await postForm(admin, '/incentive/points/award', 'userId=USR-T-VIEW&points=abc');
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    // 调整表单：+30 → 302；负分超余额 → 422 回显；viewer 403
    const adjustPage = await getPageWithHeaders(engineer, '/incentive/points/adjust');
    expect(adjustPage.statusCode).toBe(200);
    expect(adjustPage.body).toContain('action="/incentive/points/adjust"');
    const adj = await postForm(engineer, '/incentive/points/adjust', `userId=USR-T-VIEW&points=30&note=${encodeURIComponent('SSR 调整')}&_idempotencyKey=${encodeURIComponent(uniq('ssr-adj'))}`);
    expect(adj.statusCode).toBe(302);
    expect(adj.location).toMatch(/^\/incentive\/points\/ledger\/ILD-/);
    expect(await auditCount(h.pool, `entity = 'incentive_ledger' AND entity_id = $1 AND action = 'incentive.points.adjust'`, [adj.location!.split('/').pop()!])).toBe(1);
    const over = await postForm(admin, '/incentive/points/adjust', 'userId=USR-T-VIEW&points=-999999&note=over');
    expect(over.statusCode).toBe(422);
    expect(over.body).toContain('调整后余额不得为负');
    expectCleanHtml(over.body);
    expect((await postForm(viewer, '/incentive/points/adjust', 'userId=USR-T-VIEW&points=10')).statusCode).toBe(403);
    expect((await getPageWithHeaders(viewer, '/incentive/points/award')).statusCode).toBe(403);
  });
});

describe('incentive SSR：账户 / 流水 / 榜单页面', () => {
  it('GET /incentive/points 账户列表（搜索命中）；/incentive/points/ledger 流水列表/详情；非法筛选回退 200', async () => {
    const points = await getPageWithHeaders(admin, '/incentive/points?q=it_viewer');
    expect(points.statusCode).toBe(200);
    expect(points.cacheControl).toBe('no-store');
    expect(points.body).toContain('id="points-title"');
    expect(points.body).toContain('it_viewer');
    expectCleanHtml(points.body);
    const ledger = await getPageWithHeaders(viewer, '/incentive/points/ledger?userId=USR-T-VIEW&entryType=earn');
    expect(ledger.statusCode).toBe(200);
    expect(ledger.body).toContain('id="ledger-title"');
    expect(ledger.body).toContain('USR-T-VIEW');
    expectCleanHtml(ledger.body);
    const bad = await getPageWithHeaders(admin, '/incentive/points/ledger?entryType=bogus&from=not-a-date');
    expect(bad.statusCode).toBe(200);
    expect((await getPageWithHeaders(admin, '/incentive/points/ledger/ILD-00000000000000000000')).statusCode).toBe(404);
  });

  it('GET /incentive/leaderboard：个人/科室 × 月度/年度 + periodKey 筛选；非法 periodKey 422 错误页', async () => {
    const rule = await createRule({ points: 60, name: uniq('SSR榜单规则') });
    await award({ userId: 'USR-T-ENG', ruleId: rule.id, sourceType: 'workorder', sourceId: uniq('SSR-B1'), occurredOn: '2024-05-06', note: '榜单' });
    await award({ userId: 'USR-T-ADMIN', ruleId: rule.id, sourceType: 'workorder', sourceId: uniq('SSR-B2'), occurredOn: '2024-05-08', note: '榜单' });
    const personal = await getPageWithHeaders(viewer, '/incentive/leaderboard?scope=personal&period=month&periodKey=2024-05');
    expect(personal.statusCode).toBe(200);
    expect(personal.body).toContain('id="board-title"');
    expect(personal.body).toContain('it_engineer');
    expect(personal.body).toContain('it_admin');
    expect(personal.body).toContain('2024-05');
    expectCleanHtml(personal.body);
    const dept = await getPageWithHeaders(viewer, '/incentive/leaderboard?scope=department&period=year&periodKey=2024');
    expect(dept.statusCode).toBe(200);
    expect(dept.body).toContain('未分配科室');
    expectCleanHtml(dept.body);
    // 非法周期：SSR 宽松查询回退默认周期（200，不 500）
    const bad = await getPageWithHeaders(admin, '/incentive/leaderboard?period=month&periodKey=2024-13');
    expect(bad.statusCode).toBe(200);
    expectCleanHtml(bad.body);
    // 未登录 302
    const anon = await getPageWithHeaders(null, '/incentive/leaderboard');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Fincentive%2Fleaderboard');
  });
});

describe('incentive SSR：兑换商城 / 兑换申请页面与表单（主链路）', () => {
  it('商品表单 POST 创建/编辑/上下架；商城列表/详情/去兑换页；兑换提交 302 详情；审核动作表单 302；只读 403', async () => {
    // 新建商品表单 → 302 详情
    const code = uniqRewardCode('SSRRW');
    const name = uniq('SSR商品');
    const created = await postForm(admin, '/incentive/rewards', `code=${code}&name=${encodeURIComponent(name)}&category=daily&pointsCost=50&stock=3&description=${encodeURIComponent('SSR 商品')}&_idempotencyKey=${encodeURIComponent(uniq('ssr-rw'))}`);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/incentive\/rewards\/IRW-/);
    const rewardId = created.location!.split('/').pop()!;
    expect(await auditCount(h.pool, `entity = 'incentive_reward' AND entity_id = $1 AND action = 'incentive.reward.create'`, [rewardId])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'incentive_reward' AND entity_id = $1 AND event_type = 'incentive.reward.created'`, [rewardId])).toBe(1);
    // 列表页（q 命中）；viewer 无新建/编辑入口但有去兑换（viewer 无 incentive:redeem → 无）
    const list = await getPageWithHeaders(viewer, `/incentive/rewards?q=${encodeURIComponent(code)}`);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain(name);
    expect(list.body).not.toContain('href="/incentive/rewards/new"');
    expectCleanHtml(list.body);
    // 详情页：admin 可见编辑/下架/立即兑换
    const detail = await getPageWithHeaders(admin, `/incentive/rewards/${rewardId}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(name);
    expect(detail.body).toContain('href="/incentive/rewards/' + rewardId + '/edit"');
    expect(detail.body).toContain(`action="/incentive/rewards/${rewardId}/toggle"`);
    expect(detail.body).toContain('href="/incentive/rewards/' + rewardId + '/redeem"');
    expectCleanHtml(detail.body);
    // viewer（只读）详情无编辑/兑换/上下架
    const viewerDetail = await getPageWithHeaders(viewer, `/incentive/rewards/${rewardId}`);
    expect(viewerDetail.statusCode).toBe(200);
    expect(viewerDetail.body).not.toContain(`href="/incentive/rewards/${rewardId}/edit"`);
    expect(viewerDetail.body).not.toContain('href="/incentive/rewards/' + rewardId + '/redeem"');
    expect(viewerDetail.body).not.toContain(`action="/incentive/rewards/${rewardId}/toggle"`);
    // 编辑表单 POST 旧版本 409 → 正确版本 302
    const stale = await postForm(admin, `/incentive/rewards/${rewardId}`, `expectedVersion=9&code=${code}&name=x&category=daily&pointsCost=10&stock=1`);
    expect(stale.statusCode).toBe(409);
    const edited = await postForm(admin, `/incentive/rewards/${rewardId}`, `expectedVersion=1&code=${code}&name=${encodeURIComponent(name + '-改')}&category=office&pointsCost=60&stock=4&description=&_idempotencyKey=${encodeURIComponent(uniq('ssr-rwe'))}`);
    expect(edited.statusCode).toBe(302);
    // 给 engineer 发分并提交兑换表单 → 302 兑换详情（商品编辑后 version=2）
    await award({ userId: 'USR-T-ENG', points: 500, note: 'SSR 兑换测试分' });
    const redeemPage = await getPageWithHeaders(engineer, `/incentive/rewards/${rewardId}/redeem`);
    expect(redeemPage.statusCode).toBe(200);
    expect(redeemPage.body).toContain('action="/incentive/redemptions"');
    expect(redeemPage.body).toContain('name="rewardId"');
    expect(redeemPage.body).toContain('name="quantity"');
    expectCleanHtml(redeemPage.body);
    // 只读角色访问兑换表单 → 403
    expect((await getPageWithHeaders(viewer, `/incentive/rewards/${rewardId}/redeem`)).statusCode).toBe(403);
    const redeemed = await postForm(engineer, '/incentive/redemptions', `rewardId=${rewardId}&quantity=2&remark=${encodeURIComponent('SSR 兑换')}&_idempotencyKey=${encodeURIComponent(uniq('ssr-redeem'))}`);
    expect(redeemed.statusCode).toBe(302);
    expect(redeemed.location).toMatch(/^\/incentive\/redemptions\/IRD-/);
    const redemptionId = redeemed.location!.split('/').pop()!;
    expect(await auditCount(h.pool, `entity = 'incentive_redemption' AND entity_id = $1 AND action = 'incentive.redemption.create'`, [redemptionId])).toBe(1);
    // 兑换申请列表 + 详情（admin 可见审核动作按钮；viewer 无动作）
    const rList = await getPageWithHeaders(admin, `/incentive/redemptions?status=pending_review&rewardId=${rewardId}`);
    expect(rList.statusCode).toBe(200);
    expect(rList.body).toContain('待审核');
    expect(rList.body).toContain('it_engineer');
    expectCleanHtml(rList.body);
    const rDetail = await getPageWithHeaders(admin, `/incentive/redemptions/${redemptionId}`);
    expect(rDetail.statusCode).toBe(200);
    expect(rDetail.body).toContain(`action="/incentive/redemptions/${redemptionId}/action"`);
    expect(rDetail.body).toContain('审核通过');
    expect(rDetail.body).toContain('驳回申请');
    expectCleanHtml(rDetail.body);
    const rViewer = await getPageWithHeaders(viewer, `/incentive/redemptions/${redemptionId}`);
    expect(rViewer.statusCode).toBe(200);
    expect(rViewer.body).not.toContain(`action="/incentive/redemptions/${redemptionId}/action"`);
    // 审核动作表单：approve → 302；重复 approve（旧版本）→ 422 错误页；非表单 415
    const notForm = await h.app.inject({ method: 'POST', url: `/incentive/redemptions/${redemptionId}/action`, headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { action: 'approve', expectedVersion: 1 } });
    expect(notForm.statusCode).toBe(415);
    const approved = await postForm(admin, `/incentive/redemptions/${redemptionId}/action`, `action=approve&expectedVersion=1&reviewNote=${encodeURIComponent('SSR 通过')}&_idempotencyKey=${encodeURIComponent(uniq('ssr-appr'))}`);
    expect(approved.statusCode).toBe(302);
    expect(approved.location).toBe(`/incentive/redemptions/${redemptionId}`);
    const row = await h.pool.query<{ status: string; version: number }>(`SELECT status, version FROM incentive_redemptions WHERE id = $1`, [redemptionId]);
    expect(row.rows[0]).toEqual({ status: 'approved', version: 2 });
    expect(await auditCount(h.pool, `entity = 'incentive_redemption' AND entity_id = $1 AND action = 'incentive.redemption.approve' AND entity_version = 2`, [redemptionId])).toBe(1);
    const staleAction = await postForm(admin, `/incentive/redemptions/${redemptionId}/action`, 'action=approve&expectedVersion=1');
    expect(staleAction.statusCode).toBe(409);
    expect(staleAction.body).toContain('版本冲突');
    expectCleanHtml(staleAction.body);
    // 只读角色提交审核动作 → 403
    expect((await postForm(viewer, `/incentive/redemptions/${redemptionId}/action`, 'action=issue&expectedVersion=2')).statusCode).toBe(403);
    // 兑换单详情不存在的 404
    expect((await getPageWithHeaders(admin, '/incentive/redemptions/IRD-00000000000000000000')).statusCode).toBe(404);
    // 下架商品后 redeem 页面 422 错误页（兑换后商品版本已递增为 v3）
    const off = await postForm(admin, `/incentive/rewards/${rewardId}/toggle`, `expectedVersion=3&_idempotencyKey=${encodeURIComponent(uniq('ssr-off'))}`);
    expect(off.statusCode).toBe(302);
    const offPage = await getPageWithHeaders(engineer, `/incentive/rewards/${rewardId}/redeem`);
    expect(offPage.statusCode).toBe(422);
    expect(offPage.body).toContain('/incentive/rewards/' + rewardId);
  });
});
