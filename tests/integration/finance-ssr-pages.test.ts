import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  setupFinance,
  uniq,
  uniqCode,
  type FinanceCtx,
  type ContractItem,
  type InvoiceItem,
  type BudgetItem,
} from './finance-fixture.js';

/**
 * S5-b finance SSR 集成测试（列表/表单/详情/状态/执行/折旧）：发票、预算、固定资产与折旧页面；
 * 合同详情关联发票与各列表筛选回显；非法查询回退默认 200；只读角色无新建/编辑入口；404 页面；无内联脚本/样式。
 * 概览与合同台账见 finance-ssr.test.ts。
 */
let c: FinanceCtx;
let h: FinanceCtx['h'];
let admin: string;
let viewer: string;
let engineer: string;
let call: FinanceCtx['call'];
let createContract: FinanceCtx['createContract'];
let createInvoice: FinanceCtx['createInvoice'];
let createBudget: FinanceCtx['createBudget'];
let createAsset: FinanceCtx['createAsset'];
let postForm: FinanceCtx['postForm'];
let getPage: FinanceCtx['getPage'];

const NO_INLINE = (body: string): void => {
  expect(body).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  expect(body).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
  expect(body).not.toMatch(/\shx-on[a-z:-]*\s*=/i);
  expect(body).not.toMatch(/\shx-vals\s*=\s*["']js:/i);
  expect(body).not.toMatch(/\sstyle\s*=\s*["']/i);
};

beforeAll(async () => {
  c = await setupFinance();
  h = c.h;
  admin = c.admin;
  viewer = c.viewer;
  engineer = c.engineer;
  call = c.call;
  createContract = c.createContract;
  createInvoice = c.createInvoice;
  createBudget = c.createBudget;
  createAsset = c.createAsset;
  postForm = c.postForm;
  getPage = c.getPage;
});

afterAll(async () => {
  await h.close();
});

describe('finance SSR：列表筛选/发票/预算/固定资产表单与详情/状态/执行/折旧', () => {
  it('合同详情展示关联发票与已开票金额；合同/发票/预算/资产/折旧各列表页渲染与筛选回显', async () => {
    const ct = await createContract({ name: uniq('SSR关联合同'), amount: '50000.00' });
    const inv = await createInvoice({ contractId: ct.id, invoiceNo: uniqCode('REL'), amountExclTax: '1000.00', taxRate: '13' });
    const detail = await getPage(admin, `/finance/contracts/${ct.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(inv.invoiceNo);
    expect(detail.body).toContain('1130.00');
    expect(detail.body).toContain(`href="/finance/invoices/${inv.id}"`);
    const invList = await getPage(admin, `/finance/invoices?direction=issued&status=pending_verification&contractId=${ct.id}&q=${encodeURIComponent(inv.invoiceNo)}`);
    expect(invList.statusCode).toBe(200);
    expect(invList.body).toContain('<h1 id="invoices-title">发票管理</h1>');
    expect(invList.body).toContain(inv.invoiceNo);
    expect(invList.body).toMatch(/<option value="issued" selected>/);
    expect(invList.body).toMatch(/<option value="pending_verification" selected>/);
    expect(invList.body).toContain('href="/finance/invoices/new"');
    NO_INLINE(invList.body);
    const budget = await createBudget({ name: uniq('SSR列表预算'), amount: '8000.00', category: 'equipment' });
    const bList = await getPage(admin, `/finance/budgets?q=${encodeURIComponent('SSR列表预算')}&year=2026&category=equipment&status=draft`);
    expect(bList.statusCode).toBe(200);
    expect(bList.body).toContain('<h1 id="budgets-title">预算管理</h1>');
    expect(bList.body).toContain(budget.name);
    expect(bList.body).toContain('href="/finance/budgets/new"');
    expect(bList.body).toMatch(/<option value="equipment" selected>/);
    NO_INLINE(bList.body);
    const asset = await createAsset({ name: uniq('SSR列表资产') });
    const aList = await getPage(admin, `/finance/fixed-assets?q=${encodeURIComponent('SSR列表资产')}&category=medical_equipment&status=in_use`);
    expect(aList.statusCode).toBe(200);
    expect(aList.body).toContain('<h1 id="assets-title">固定资产</h1>');
    expect(aList.body).toContain(asset.name);
    expect(aList.body).toContain('href="/finance/fixed-assets/new"');
    NO_INLINE(aList.body);
    const dList = await getPage(admin, `/finance/depreciation?assetId=${asset.id}&period=2026-01`);
    expect(dList.statusCode).toBe(200);
    expect(dList.body).toContain('<h1 id="dep-title">折旧计提明细</h1>');
    expect(dList.body).toContain('暂无符合条件的折旧计提记录');
    expect(dList.body).toContain('action="/finance/depreciation"');
    NO_INLINE(dList.body);
    // 非法查询回退默认 200
    for (const url of ['/finance/invoices?direction=bogus', '/finance/budgets?year=1999', '/finance/fixed-assets?category=bogus', '/finance/depreciation?period=2026-13']) {
      expect((await getPage(admin, url)).statusCode, url).toBe(200);
    }
    // viewer 只读：列表无新建/编辑入口
    for (const url of ['/finance/invoices', '/finance/budgets', '/finance/fixed-assets', '/finance/depreciation']) {
      const ro = await getPage(viewer, url);
      expect(ro.statusCode, url).toBe(200);
      expect(ro.body).not.toContain('/new"');
      expect(ro.body).not.toContain('/edit"');
    }
  });

  it('发票表单/详情/状态/编辑；预算表单/详情/状态/执行；固定资产表单/详情/编辑/计提；viewer 403 与 404 页面', async () => {
    // ---- 发票 ----
    const invPage = await getPage(admin, '/finance/invoices/new');
    expect(invPage.statusCode).toBe(200);
    expect(invPage.body).toContain('name="invoiceNo"');
    expect(invPage.body).toContain('name="taxRate"');
    expect((await getPage(viewer, '/finance/invoices/new')).statusCode).toBe(403);
    const invNo = uniqCode('SIV');
    const invOk = await postForm(engineer, '/finance/invoices', `direction=received&invoiceNo=${invNo}&title=${encodeURIComponent('SSR发票')}&contractId=&amountExclTax=1000&taxRate=13&taxAmount=&totalAmount=&issueDate=2027-03-10&remark=&_idempotencyKey=ssr-inv-1`);
    expect(invOk.statusCode).toBe(302);
    expect(invOk.location).toMatch(/^\/finance\/invoices\/INV-/);
    const invId = (invOk.location ?? '').slice('/finance/invoices/'.length);
    let invApi = await call<{ item: InvoiceItem }>('GET', `/api/v2/finance/invoices/${invId}`, admin);
    expect(invApi.body.data!.item).toMatchObject({ invoiceNo: invNo, amountExclTax: '1000.00', taxRate: '13.00', taxAmount: '130.00', totalAmount: '1130.00', status: 'pending_verification', version: 1 });
    const invDup = await postForm(admin, '/finance/invoices', `direction=received&invoiceNo=${invNo}&amountExclTax=1&taxRate=13&issueDate=2027-03-10`);
    expect(invDup.statusCode).toBe(409);
    expect(invDup.body).toContain('同方向发票号已存在');
    expect((await postForm(admin, '/finance/invoices', 'direction=received&invoiceNo=&amountExclTax=1&taxRate=13&issueDate=2027-03-10')).statusCode).toBe(400);
    expect((await postForm(admin, '/finance/invoices', 'direction=received&invoiceNo=X1&amountExclTax=100&taxRate=13&taxAmount=10&totalAmount=120&issueDate=2027-03-10')).statusCode).toBe(422);
    const invDetail = await getPage(admin, `/finance/invoices/${invId}`);
    expect(invDetail.statusCode).toBe(200);
    expect(invDetail.body).toContain('编辑发票');
    expect(invDetail.body).toContain(`action="/finance/invoices/${invId}/status"`);
    expect(invDetail.body).toContain('name="action" value="verify"');
    expect(invDetail.body).toContain('name="action" value="reject"');
    NO_INLINE(invDetail.body);
    const invEditPage = await getPage(admin, `/finance/invoices/${invId}/edit`);
    expect(invEditPage.statusCode).toBe(200);
    expect(invEditPage.body).toContain('name="expectedVersion" value="1"');
    const invEdit = await postForm(admin, `/finance/invoices/${invId}`, `expectedVersion=1&direction=issued&invoiceNo=${invNo}&title=${encodeURIComponent('SSR发票-改')}&contractId=&amountExclTax=600&taxRate=13&taxAmount=&totalAmount=&issueDate=2027-03-11&remark=&_idempotencyKey=ssr-inv-edit-1`);
    expect(invEdit.statusCode).toBe(302);
    invApi = await call<{ item: InvoiceItem }>('GET', `/api/v2/finance/invoices/${invId}`, admin);
    expect(invApi.body.data!.item).toMatchObject({ direction: 'issued', title: 'SSR发票-改', amountExclTax: '600.00', taxAmount: '78.00', totalAmount: '678.00', version: 2 });
    expect((await postForm(admin, `/finance/invoices/${invId}`, `expectedVersion=1&direction=issued&invoiceNo=${invNo}&amountExclTax=600&taxRate=13&issueDate=2027-03-11`)).statusCode).toBe(409);
    const invSt = await postForm(engineer, `/finance/invoices/${invId}/status`, 'action=verify&expectedVersion=2&comment=&_idempotencyKey=ssr-inv-st-1');
    expect(invSt.statusCode).toBe(302);
    expect(invSt.location).toBe(`/finance/invoices/${invId}`);
    invApi = await call<{ item: InvoiceItem }>('GET', `/api/v2/finance/invoices/${invId}`, admin);
    expect(invApi.body.data!.item).toMatchObject({ status: 'verified_pending_payment', version: 3 });
    expect((await getPage(admin, `/finance/invoices/${invId}/edit`)).statusCode).toBe(422);
    expect((await postForm(admin, `/finance/invoices/${invId}/status`, 'action=pay&expectedVersion=3')).statusCode).toBe(422);
    expect((await getPage(admin, '/finance/invoices/INV-00000000000000000000')).statusCode).toBe(404);
    // ---- 预算 ----
    expect((await getPage(admin, '/finance/budgets/new')).statusCode).toBe(200);
    expect((await getPage(viewer, '/finance/budgets/new')).statusCode).toBe(403);
    const bCode = uniqCode('SBD');
    const bOk = await postForm(admin, '/finance/budgets', `code=${bCode}&name=${encodeURIComponent('SSR预算')}&year=2026&department=${encodeURIComponent('设备科')}&projectId=&category=equipment&amount=100&remark=&_idempotencyKey=ssr-b-1`);
    expect(bOk.statusCode).toBe(302);
    expect(bOk.location).toMatch(/^\/finance\/budgets\/BDG-/);
    const bId = (bOk.location ?? '').slice('/finance/budgets/'.length);
    expect((await postForm(admin, '/finance/budgets', `code=${bCode}&name=x&year=2026&category=equipment&amount=1`)).statusCode).toBe(409);
    expect((await postForm(admin, '/finance/budgets', 'code=&name=&year=1999&category=bogus&amount=x')).statusCode).toBe(400);
    const bDetail = await getPage(admin, `/finance/budgets/${bId}`);
    expect(bDetail.statusCode).toBe(200);
    expect(bDetail.body).toContain('编辑预算');
    expect(bDetail.body).toContain(`action="/finance/budgets/${bId}/status"`);
    expect(bDetail.body).toContain('name="action" value="approve"');
    expect(bDetail.body).not.toContain(`action="/finance/budgets/${bId}/executions"`);
    const bEdit = await postForm(engineer, `/finance/budgets/${bId}`, `expectedVersion=1&code=${bCode}&name=${encodeURIComponent('SSR预算-改')}&year=2026&department=&projectId=&category=equipment&amount=100&remark=&_idempotencyKey=ssr-b-edit-1`);
    expect(bEdit.statusCode).toBe(302);
    expect((await postForm(admin, `/finance/budgets/${bId}/status`, 'action=approve&expectedVersion=2&comment=&_idempotencyKey=ssr-b-appr-1')).statusCode).toBe(302);
    const bDetail2 = await getPage(admin, `/finance/budgets/${bId}`);
    expect(bDetail2.body).toContain(`action="/finance/budgets/${bId}/executions"`);
    expect(bDetail2.body).toContain('name="amount"');
    expect((await postForm(admin, `/finance/budgets/${bId}/executions`, 'amount=0&expectedVersion=3')).statusCode).toBe(400);
    const exec1 = await postForm(engineer, `/finance/budgets/${bId}/executions`, 'amount=50&expectedVersion=3&note=&_idempotencyKey=ssr-b-ex-1');
    expect(exec1.statusCode).toBe(302);
    const exec2 = await postForm(admin, `/finance/budgets/${bId}/executions`, 'amount=75.50&expectedVersion=4&note=&_idempotencyKey=ssr-b-ex-2');
    expect(exec2.statusCode).toBe(302);
    const bApi = await call<{ item: BudgetItem }>('GET', `/api/v2/finance/budgets/${bId}`, admin);
    expect(bApi.body.data!.item).toMatchObject({ status: 'executing', executedAmount: '125.50', remainingAmount: '-25.50', executionPercent: 126, overspend: true, version: 5 });
    const bOver = await getPage(admin, `/finance/budgets/${bId}`);
    expect(bOver.body).toContain('超支 25.50');
    expect(bOver.body).toContain('126%');
    expect((await postForm(admin, `/finance/budgets/${bId}/status`, 'action=close&expectedVersion=5&comment=&_idempotencyKey=ssr-b-close-1')).statusCode).toBe(302);
    const bClosed = await getPage(admin, `/finance/budgets/${bId}`);
    expect(bClosed.body).toContain('预算已关闭，资料与执行金额只读');
    expect(bClosed.body).not.toContain('编辑预算');
    expect((await getPage(admin, `/finance/budgets/${bId}/edit`)).statusCode).toBe(422);
    expect((await getPage(admin, '/finance/budgets/BDG-00000000000000000000')).statusCode).toBe(404);
    // ---- 固定资产 ----
    expect((await getPage(admin, '/finance/fixed-assets/new')).statusCode).toBe(200);
    expect((await getPage(viewer, '/finance/fixed-assets/new')).statusCode).toBe(403);
    const cardNo = uniqCode('SFA');
    const aOk = await postForm(engineer, '/finance/fixed-assets', `cardNo=${cardNo}&name=${encodeURIComponent('SSR资产')}&category=medical_equipment&originalValue=120000&residualRate=5&usefulLifeYears=10&depreciationMethod=straight_line&startDate=2026-01-01&usingDepartment=${encodeURIComponent('影像科')}&responsiblePerson=${encodeURIComponent('王工')}&equipmentId=&status=in_use&remark=&_idempotencyKey=ssr-a-1`);
    expect(aOk.statusCode).toBe(302);
    expect(aOk.location).toMatch(/^\/finance\/fixed-assets\/FA-/);
    const aId = (aOk.location ?? '').slice('/finance/fixed-assets/'.length);
    expect((await postForm(admin, '/finance/fixed-assets', `cardNo=${cardNo}&name=x&startDate=2026-01-01`)).statusCode).toBe(409);
    expect((await postForm(admin, '/finance/fixed-assets', 'cardNo=&name=&originalValue=x&startDate=bad')).statusCode).toBe(400);
    const aDetail = await getPage(admin, `/finance/fixed-assets/${aId}`);
    expect(aDetail.statusCode).toBe(200);
    expect(aDetail.body).toContain('SSR资产');
    expect(aDetail.body).toContain('编辑卡片');
    expect(aDetail.body).toContain('月度折旧计提');
    expect(aDetail.body).toContain('action="/finance/depreciation"');
    NO_INLINE(aDetail.body);
    const aEdit = await postForm(admin, `/finance/fixed-assets/${aId}`, `expectedVersion=1&cardNo=${cardNo}&name=${encodeURIComponent('SSR资产-改')}&category=medical_equipment&originalValue=120000&residualRate=5&usefulLifeYears=10&depreciationMethod=straight_line&startDate=2026-01-01&usingDepartment=&responsiblePerson=&equipmentId=&status=in_use&remark=&_idempotencyKey=ssr-a-edit-1`);
    expect(aEdit.statusCode).toBe(302);
    const acc = await postForm(engineer, '/finance/depreciation', `assetId=${aId}&period=2026-01&note=${encodeURIComponent('首月')}&_idempotencyKey=ssr-dpr-1`);
    expect(acc.statusCode).toBe(302);
    expect(acc.location).toMatch(new RegExp(`^/finance/fixed-assets/${aId}\\?accrued=DPR-`));
    const aDetail2 = await getPage(admin, `/finance/fixed-assets/${aId}`);
    expect(aDetail2.body).toContain('950.00');
    expect(aDetail2.body).toContain('2026-01');
    expect(aDetail2.body).toContain('119050.00');
    const dprList = await getPage(admin, `/finance/depreciation?assetId=${aId}`);
    expect(dprList.body).toContain('2026-01');
    expect(dprList.body).toContain('950.00');
    expect((await postForm(admin, '/finance/depreciation', `assetId=${aId}&period=2026-01`)).statusCode).toBe(409);
    expect((await postForm(admin, '/finance/depreciation', `assetId=${aId}&period=2025-12`)).statusCode).toBe(422);
    expect((await postForm(admin, '/finance/depreciation', 'assetId=&period=bad')).statusCode).toBe(400);
    expect((await postForm(admin, '/finance/depreciation', `assetId=${aId}&period=2026-02`)).statusCode).toBe(302);
    expect((await postForm(admin, `/finance/fixed-assets/${aId}`, `expectedVersion=2&cardNo=${cardNo}&name=${encodeURIComponent('SSR资产-改')}&startDate=2026-01-01&originalValue=120000`)).statusCode).toBe(409);
    const aDispose = await postForm(admin, `/finance/fixed-assets/${aId}`, `expectedVersion=4&cardNo=${cardNo}&name=${encodeURIComponent('SSR资产-改')}&category=medical_equipment&originalValue=120000&residualRate=5&usefulLifeYears=10&depreciationMethod=straight_line&startDate=2026-01-01&usingDepartment=&responsiblePerson=&equipmentId=&status=disposed&remark=&_idempotencyKey=ssr-a-disp-1`);
    expect(aDispose.statusCode).toBe(302);
    const aDisposed = await getPage(admin, `/finance/fixed-assets/${aId}`);
    expect(aDisposed.body).toContain('资产已处置，卡片与折旧记录只读');
    expect(aDisposed.body).not.toContain('编辑卡片');
    expect(aDisposed.body).not.toContain('action="/finance/depreciation"');
    expect((await getPage(admin, `/finance/fixed-assets/${aId}/edit`)).statusCode).toBe(422);
    expect((await getPage(admin, '/finance/fixed-assets/FA-00000000000000000000')).statusCode).toBe(404);
  });
});
