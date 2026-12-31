import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie } from './auth-fixture.js';
import {
  setupFinance,
  uniq,
  uniqCode,
  type FinanceCtx,
  type ContractItem,
} from './finance-fixture.js';

/**
 * S5-b finance SSR 集成测试（真实 PG + buildApp + Eta 模板）：
 * /finance 概览、合同/发票/预算/固定资产/折旧列表、新建/编辑/详情页、表单 POST（CSRF 403、415、400 回显、409 版本冲突）、
 * 状态动作/变更/执行登记/折旧计提表单；权限（engineer 可写、auditor/viewer 只读无写入口、未登录 302）；
 * 无内联脚本/样式；finance.css 与基础导航「财务」入口。
 */
let c: FinanceCtx;
let h: FinanceCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FinanceCtx['call'];
let createContract: FinanceCtx['createContract'];
let createInvoice: FinanceCtx['createInvoice'];
let createBudget: FinanceCtx['createBudget'];
let formHeaders: FinanceCtx['formHeaders'];
let postForm: FinanceCtx['postForm'];
let getPage: FinanceCtx['getPage'];

const NO_INLINE = (body: string): void => {
  expect(body).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  expect(body).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
  expect(body).not.toMatch(/\shx-on[a-z:-]*\s*=/i);
  expect(body).not.toMatch(/\shx-vals\s*=\s*["']js:/i);
  expect(body).not.toMatch(/\sstyle\s*=\s*["']/i);
};

const FORM_BASE = (body: string): boolean =>
  body.includes('/public/css/finance.css') && body.includes('href="/finance"') && body.includes('aria-label="财务模块导航"');

beforeAll(async () => {
  c = await setupFinance();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createContract = c.createContract;
  createInvoice = c.createInvoice;
  createBudget = c.createBudget;
  formHeaders = c.formHeaders;
  postForm = c.postForm;
  getPage = c.getPage;
});

afterAll(async () => {
  await h.close();
});

describe('finance SSR：财务概览与合同台账（列表/新建/详情/编辑/表单/状态机/变更）', () => {
  it('GET /finance：统计/到期预警/待处理发票/超支预算；admin 有新建入口，auditor/viewer 无；未登录 302；无内联脚本/样式', async () => {
    const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const expiring = await createContract({ name: uniq('即将到期合同'), endDate: soon });
    const overdue = await createContract({ name: uniq('已到期合同'), endDate: '2020-01-01' });
    const inv = await createInvoice({ invoiceNo: uniqCode('HOME'), amountExclTax: '100.00', taxRate: '13' });
    const budget = await createBudget({ name: uniq('超支预算'), amount: '100.00' });
    await call('POST', `/api/v2/finance/budgets/${budget.id}/status`, admin, { action: 'approve', expectedVersion: 1 });
    await call('POST', `/api/v2/finance/budgets/${budget.id}/executions`, admin, { amount: '125.50', expectedVersion: 2 });
    const res = await getPage(admin, '/finance');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="finance-title">财务概览</h1>');
    expect(res.body).toContain('合同 <strong>');
    expect(res.body).toContain('href="/finance/contracts"');
    expect(res.body).toContain('href="/finance/invoices"');
    expect(res.body).toContain('href="/finance/budgets"');
    expect(res.body).toContain('href="/finance/fixed-assets"');
    expect(res.body).toContain('href="/finance/depreciation"');
    expect(res.body).toContain(expiring.name);
    expect(res.body).toContain('即将到期');
    expect(res.body).toContain(overdue.name);
    expect(res.body).toContain('已到期');
    expect(res.body).toContain(inv.invoiceNo);
    expect(res.body).toContain(budget.name);
    expect(res.body).toContain('超支 25.50');
    expect(res.body).toContain('href="/finance/contracts/new"');
    expect(res.body).toContain('href="/finance/invoices/new"');
    expect(res.body).toContain('href="/finance/budgets/new"');
    expect(res.body).toContain('href="/finance/fixed-assets/new"');
    expect(FORM_BASE(res.body)).toBe(true);
    // 顶部导航含全部 S5 模块入口（公开门户 + 阳光议价等）
    for (const href of ['/inspections', '/lifecycle', '/projects', '/negotiations', '/portal/public', '/incentive']) {
      expect(res.body).toContain(`href="${href}"`);
    }
    expect(res.body).toContain('href="/negotiations"');
    expect(res.body).toContain('<span>阳光议价</span>');
    expect(res.body).toContain('href="/portal/public"');
    expect(res.body).toContain('<span>公开门户</span>');
    expect(res.body).toContain('href="/incentive"');
    expect(res.body).toContain('<span>报修积分</span>');
    NO_INLINE(res.body);
    // auditor / viewer：只读，无新建入口
    for (const token of [auditor, viewer]) {
      const ro = await getPage(token, '/finance');
      expect(ro.statusCode).toBe(200);
      expect(ro.body).toContain('财务概览');
      expect(ro.body).not.toContain('href="/finance/contracts/new"');
      expect(ro.body).not.toContain('href="/finance/invoices/new"');
      expect(ro.body).not.toContain('href="/finance/budgets/new"');
      expect(ro.body).not.toContain('href="/finance/fixed-assets/new"');
    }
    // engineer 可写
    expect((await getPage(engineer, '/finance')).body).toContain('href="/finance/contracts/new"');
    // 未登录 302 /login?next=
    const anon = await getPage(null, '/finance');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Ffinance');
  });

  it('GET /finance/contracts：列表筛选/分页/预警徽标/新建入口；非法查询 200 回退默认；auditor/viewer 无新建/编辑入口', async () => {
    const ct = await createContract({ name: uniq('SSR列表合同'), contractType: 'maintenance_service', endDate: '2099-12-31' });
    const res = await getPage(admin, `/finance/contracts?q=${encodeURIComponent('SSR列表')}&contractType=maintenance_service&status=active&page=1&pageSize=10`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="contracts-title">合同台账</h1>');
    expect(res.body).toContain('href="/finance/contracts/new"');
    expect(res.body).toContain(ct.name);
    expect(res.body).toContain(`href="/finance/contracts/${ct.id}"`);
    expect(res.body).toContain(`href="/finance/contracts/${ct.id}/edit"`);
    expect(res.body).toMatch(/<option value="maintenance_service" selected>/);
    expect(FORM_BASE(res.body)).toBe(true);
    NO_INLINE(res.body);
    // 非法查询回退默认（200）
    expect((await getPage(admin, '/finance/contracts?page=0&status=bogus')).statusCode).toBe(200);
    for (const token of [auditor, viewer]) {
      const ro = await getPage(token, '/finance/contracts');
      expect(ro.statusCode).toBe(200);
      expect(ro.body).not.toContain('href="/finance/contracts/new"');
      expect(ro.body).not.toContain('/edit"');
    }
    const anon = await getPage(null, '/finance/contracts');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Ffinance%2Fcontracts');
  });

  it('GET /finance/contracts/new + POST /finance/contracts：CSRF 缺失 403、非表单 415、校验 400 回显、成功 302、重复编号 409 回显、viewer 403', async () => {
    const page = await getPage(admin, '/finance/contracts/new');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('新建合同');
    expect(page.body).toContain('name="code"');
    expect(page.body).toContain('name="counterparty"');
    expect(page.body).toContain('name="_idempotencyKey"');
    NO_INLINE(page.body);
    expect((await getPage(engineer, '/finance/contracts/new')).statusCode).toBe(200);
    expect((await getPage(viewer, '/finance/contracts/new')).statusCode).toBe(403);
    expect((await getPage(auditor, '/finance/contracts/new')).statusCode).toBe(403);
    // 缺少 Origin / X-Requested-With → CSRF 403
    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/finance/contracts',
      headers: { cookie: String(sessionCookie(admin).cookie ?? ''), 'content-type': 'application/x-www-form-urlencoded' },
      payload: `code=${uniqCode('NC')}&name=x&contractType=equipment_procurement&counterparty=y&amount=0`,
    });
    expect(noCsrf.statusCode).toBe(403);
    // 非表单 Content-Type → 415
    const notForm = await h.app.inject({ method: 'POST', url: '/finance/contracts', headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { code: 'x' } });
    expect(notForm.statusCode).toBe(415);
    expect(notForm.body).toBe('仅支持表单提交');
    // 校验失败（空名称）→ 400 回显
    const invalid = await postForm(admin, '/finance/contracts', `code=${uniqCode('BAD')}&name=&contractType=equipment_procurement&counterparty=x&amount=0`);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    expect(invalid.body).toContain('name="code"');
    // 日期倒置 → 400
    const badDate = await postForm(admin, '/finance/contracts', `code=${uniqCode('BD')}&name=${encodeURIComponent('日期倒置')}&contractType=equipment_procurement&counterparty=x&amount=0&startDate=2027-05-01&endDate=2027-04-01`);
    expect(badDate.statusCode).toBe(400);
    // 成功创建（engineer）→ 302 /finance/contracts/CT-…
    const code = uniqCode('SC');
    const name = uniq('SSR表单合同');
    const ok = await postForm(engineer, '/finance/contracts', `code=${code}&name=${encodeURIComponent(name)}&contractType=equipment_procurement&counterparty=${encodeURIComponent('西门子医疗')}&amount=120000.50&startDate=2027-01-01&endDate=2027-12-31&projectId=&description=${encodeURIComponent('SSR 合同说明')}&_idempotencyKey=ssr-it-ct-${Date.now()}`);
    expect(ok.statusCode).toBe(302);
    const loc = ok.location ?? '';
    expect(loc).toMatch(/^\/finance\/contracts\/CT-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/finance/contracts/'.length);
    const detail = await call<{ item: ContractItem }>('GET', `/api/v2/finance/contracts/${id}`, admin);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ code, name, contractType: 'equipment_procurement', counterparty: '西门子医疗', amount: '120000.50', startDate: '2027-01-01', endDate: '2027-12-31', status: 'active', description: 'SSR 合同说明', createdBy: 'USR-T-ENG', version: 1 });
    // 重复编号 → 409 回显
    const dup = await postForm(admin, '/finance/contracts', `code=${code}&name=${encodeURIComponent('重复编号')}&contractType=equipment_procurement&counterparty=x&amount=0`);
    expect(dup.statusCode).toBe(409);
    expect(dup.body).toContain('合同编号已存在');
    // viewer POST → 403
    expect((await postForm(viewer, '/finance/contracts', `code=${uniqCode('V')}&name=x&contractType=equipment_procurement&counterparty=x&amount=0`)).statusCode).toBe(403);
  });

  it('合同详情/编辑/状态/变更表单：归档只读提示与无编辑入口、状态动作 302、非法转换 422、旧版本 409、变更金额联动、不存在 404', async () => {
    const ct = await createContract({ name: uniq('SSR详情合同'), amount: '10000.00' });
    const detail = await getPage(admin, `/finance/contracts/${ct.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(ct.name);
    expect(detail.body).toContain('编辑合同');
    expect(detail.body).toContain(`href="/finance/contracts/${ct.id}/edit"`);
    expect(detail.body).toContain(`action="/finance/contracts/${ct.id}/status"`);
    expect(detail.body).toContain('name="action" value="mark_partially_invoiced"');
    expect(detail.body).toContain('name="action" value="archive"');
    expect(detail.body).not.toContain('name="action" value="reopen"');
    expect(detail.body).toContain(`action="/finance/contracts/${ct.id}/changes"`);
    expect(detail.body).toContain('name="changeType"');
    expect(detail.body).toContain('暂无变更记录');
    expect(detail.body).toContain('暂无关联发票');
    NO_INLINE(detail.body);
    // 编辑页
    const edit = await getPage(admin, `/finance/contracts/${ct.id}/edit`);
    expect(edit.statusCode).toBe(200);
    expect(edit.body).toContain('编辑合同');
    expect(edit.body).toContain('name="expectedVersion" value="1"');
    NO_INLINE(edit.body);
    // viewer/auditor 详情只读（无编辑/动作/变更表单），编辑页 403
    for (const token of [viewer, auditor]) {
      expect((await getPage(token, `/finance/contracts/${ct.id}/edit`)).statusCode).toBe(403);
      const ro = await getPage(token, `/finance/contracts/${ct.id}`);
      expect(ro.statusCode).toBe(200);
      expect(ro.body).not.toContain('编辑合同');
      expect(ro.body).not.toContain(`action="/finance/contracts/${ct.id}/status"`);
      expect(ro.body).not.toContain(`action="/finance/contracts/${ct.id}/changes"`);
      expect(ro.body).toContain(ct.name);
    }
    // SSR 状态动作 → 302 详情
    const st = await postForm(admin, `/finance/contracts/${ct.id}/status`, 'action=mark_partially_invoiced&expectedVersion=1&comment=&_idempotencyKey=ssr-ct-st-1');
    expect(st.statusCode).toBe(302);
    expect(st.location).toBe(`/finance/contracts/${ct.id}`);
    let api = await call<{ item: ContractItem }>('GET', `/api/v2/finance/contracts/${ct.id}`, admin);
    expect(api.body.data!.item).toMatchObject({ status: 'partially_invoiced', version: 2 });
    // 非法动作 → 422 错误页；旧版本 → 409；非表单 415；无效表单 400
    const badAct = await postForm(admin, `/finance/contracts/${ct.id}/status`, 'action=reopen&expectedVersion=2');
    expect(badAct.statusCode).toBe(422);
    expect(badAct.body).toContain('状态变更失败');
    const staleAct = await postForm(admin, `/finance/contracts/${ct.id}/status`, 'action=archive&expectedVersion=1');
    expect(staleAct.statusCode).toBe(409);
    const notForm = await h.app.inject({ method: 'POST', url: `/finance/contracts/${ct.id}/status`, headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { action: 'archive', expectedVersion: 2 } });
    expect(notForm.statusCode).toBe(415);
    expect((await postForm(admin, `/finance/contracts/${ct.id}/status`, 'action=bogus&expectedVersion=2')).statusCode).toBe(400);
    // SSR 新增变更（amount +2500.50）→ 302；合同金额 12500.50、version 3
    const ch = await postForm(engineer, `/finance/contracts/${ct.id}/changes`, `changeType=amount&changeDate=2027-03-01&amountDelta=2500.50&reason=${encodeURIComponent('增加附件')}&_idempotencyKey=ssr-ct-ch-1`);
    expect(ch.statusCode).toBe(302);
    expect(ch.location).toBe(`/finance/contracts/${ct.id}`);
    api = await call<{ item: ContractItem; changes: { reason: string }[] }>('GET', `/api/v2/finance/contracts/${ct.id}`, admin);
    expect(api.body.data!.item).toMatchObject({ amount: '12500.50', version: 3, changeCount: 1 });
    expect((api.body.data as unknown as { changes: { reason: string }[] }).changes[0]).toMatchObject({ reason: '增加附件' });
    // 变更后为负 → 422；校验失败 400
    expect((await postForm(admin, `/finance/contracts/${ct.id}/changes`, 'changeType=amount&changeDate=2027-03-02&amountDelta=-999999.00&reason=x')).statusCode).toBe(422);
    expect((await postForm(admin, `/finance/contracts/${ct.id}/changes`, 'changeType=amount&changeDate=2027-03-02&amountDelta=abc&reason=')).statusCode).toBe(400);
    // SSR 编辑（expectedVersion=3）→ 302；旧版本 409 回显；缺少 expectedVersion 400
    const editRes = await postForm(admin, `/finance/contracts/${ct.id}`, `expectedVersion=3&code=${ct.code}&name=${encodeURIComponent('SSR详情合同-改')}&contractType=equipment_procurement&counterparty=${encodeURIComponent('新相对方')}&amount=13000&startDate=2027-01-01&endDate=2027-12-31&projectId=&description=&_idempotencyKey=ssr-ct-edit-1`);
    expect(editRes.statusCode).toBe(302);
    expect(editRes.location).toBe(`/finance/contracts/${ct.id}`);
    api = await call<{ item: ContractItem }>('GET', `/api/v2/finance/contracts/${ct.id}`, admin);
    expect(api.body.data!.item).toMatchObject({ name: 'SSR详情合同-改', counterparty: '新相对方', amount: '13000.00', version: 4 });
    const staleEdit = await postForm(admin, `/finance/contracts/${ct.id}`, `expectedVersion=3&code=${ct.code}&name=${encodeURIComponent('旧版本')}&contractType=equipment_procurement&counterparty=x&amount=0`);
    expect(staleEdit.statusCode).toBe(409);
    expect(staleEdit.body).toContain('版本冲突');
    expect((await postForm(admin, `/finance/contracts/${ct.id}`, `code=${ct.code}&name=${encodeURIComponent('缺版本')}&contractType=equipment_procurement&counterparty=x&amount=0`)).statusCode).toBe(400);
    // 归档 → 详情只读提示、无编辑/状态/变更表单；编辑页 422
    const arch = await postForm(admin, `/finance/contracts/${ct.id}/status`, 'action=archive&expectedVersion=4&comment=&_idempotencyKey=ssr-ct-arch-1');
    expect(arch.statusCode).toBe(302);
    const archivedPage = await getPage(admin, `/finance/contracts/${ct.id}`);
    expect(archivedPage.statusCode).toBe(200);
    expect(archivedPage.body).toContain('合同已归档，资料只读');
    expect(archivedPage.body).not.toContain('编辑合同');
    expect(archivedPage.body).not.toContain('name="action" value="archive"');
    expect(archivedPage.body).not.toContain('name="action" value="mark_partially_invoiced"');
    expect(archivedPage.body).toContain('name="action" value="reopen"');
    expect(archivedPage.body).not.toContain(`action="/finance/contracts/${ct.id}/changes"`);
    expect((await getPage(admin, `/finance/contracts/${ct.id}/edit`)).statusCode).toBe(422);
    // 不存在/非法 ID → 404 页面
    const missing = await getPage(admin, '/finance/contracts/CT-00000000000000000000');
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toContain('合同不存在');
    expect((await getPage(admin, '/finance/contracts/NOPE')).statusCode).toBe(404);
    expect((await getPage(admin, '/finance/contracts/CT-00000000000000000000/edit')).statusCode).toBe(404);
  });
});
