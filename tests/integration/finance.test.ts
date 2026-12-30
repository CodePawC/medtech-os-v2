import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFinance,
  uniq,
  uniqCode,
  type FinanceCtx,
  type ContractItem,
  type ContractChangeItem,
  type InvoiceItem,
  type BudgetItem,
} from './finance-fixture.js';

/**
 * S5-b finance API 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 合同：创建/详情/列表筛选分页/编辑乐观锁/状态机/变更记录（金额联动、负金额 422、归档只读）；
 * 2) 发票：价税自动计算与一致性校验、同方向发票号唯一、关联合同校验、状态机与仅待核验可编辑；
 * 3) 预算：编号唯一、状态机、执行登记累加与超支预警（执行率 125.50/100 → 126%）、关闭只读；
 * 4) 固定资产：卡片编号唯一、设备存在性、净值 = 原值 - 累计折旧、处置只读；
 * 5) 折旧：月度计提（直线法）、重复期间 409、早于启用月 422、已提足 422、处置 422、列表/详情；
 * 6) 幂等键重放（Idempotency-Replayed 头）与权限（auditor/viewer 只读 403、未登录 401）。
 * SSR 页面见 finance-ssr.test.ts；权限矩阵见 rbac-matrix-finance.test.ts。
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
});

afterAll(async () => {
  await h.close();
});

describe('finance API：合同台账主链路（创建/详情/列表/编辑/状态机/变更）', () => {
  it('创建合同：CT- 编号、version=1、同事务审计+outbox；详情/列表/筛选/分页一致；重复编号 409；日期倒置 400', async () => {
    const code = uniqCode('CT');
    const name = uniq('影像设备采购合同');
    const beforeAudit = await auditCount(h.pool, `entity = 'finance_contract' AND action = 'finance.contract.create'`, []);
    const beforeOutbox = await outboxCount(h.pool, `entity = 'finance_contract' AND event_type = 'finance.contract.created'`, []);
    // 到期预警依赖“今天”（Asia/Shanghai）：用相对日期保证用例不随真实日期漂移（原固定 2026-12-31 在 2026-12-31 当天变 danger）
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const plusDays = (n: number): string => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const endDate = plusDays(10);
    const created = await createContract({ code, name, contractType: 'equipment_procurement', counterparty: '西门子医疗', amount: '1200000.50', startDate: '2026-01-01', endDate, description: '设备采购说明' });
    expect(created.id).toMatch(/^CT-[A-Za-z0-9_-]{6,64}$/);
    expect(created).toMatchObject({ code, name, contractType: 'equipment_procurement', contractTypeLabel: '设备采购', counterparty: '西门子医疗', amount: '1200000.50', startDate: '2026-01-01', endDate, projectId: null, status: 'active', statusLabel: '履行中', description: '设备采购说明', createdBy: 'USR-T-ADMIN', createdByName: 'it_admin', version: 1, changeCount: 0, invoiceCount: 0, invoicedTotal: '0.00' });
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(created.expiryLevel).toBe('warn');
    expect(created.expiryLabel).toBe('即将到期');
    expect(await auditCount(h.pool, `entity = 'finance_contract' AND entity_id = $1 AND action = 'finance.contract.create' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_contract' AND entity_id = $1 AND event_type = 'finance.contract.created' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'finance_contract' AND action = 'finance.contract.create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'finance_contract' AND event_type = 'finance.contract.created'`, [])).toBe(beforeOutbox + 1);
    // 详情
    const detail = await call<{ item: ContractItem; changes: ContractChangeItem[]; invoices: InvoiceItem[] }>('GET', `/api/v2/finance/contracts/${created.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: created.id, code, name, version: 1 });
    expect(detail.body.data!.changes).toEqual([]);
    expect(detail.body.data!.invoices).toEqual([]);
    // 列表筛选（q 命中编号/名称/相对方）+ 分页 meta
    const list = await call<{ items: ContractItem[] }>('GET', `/api/v2/finance/contracts?q=${encodeURIComponent(code)}&contractType=equipment_procurement&status=active&page=1&pageSize=10`, auditor);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([created.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    const listBad = await call('GET', '/api/v2/finance/contracts?contractType=bogus', admin);
    expect(listBad.statusCode).toBe(400);
    // 重复编号 409
    const dup = await call('POST', '/api/v2/finance/contracts', admin, { code, name: '重复编号', counterparty: 'x' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    // 日期倒置 400
    const bad = await call('POST', '/api/v2/finance/contracts', admin, { code: uniqCode('CT'), name: '日期倒置', counterparty: 'x', startDate: '2026-05-01', endDate: '2026-04-01' });
    expect(bad.statusCode).toBe(400);
    // 关联项目不存在 422
    const missing = await call('POST', '/api/v2/finance/contracts', admin, { code: uniqCode('CT'), name: '项目不存在', counterparty: 'x', projectId: 'PRJ-00000000000000000000' });
    expect(missing.statusCode).toBe(422);
    expect(missing.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    // 非法金额格式 400
    const badMoney = await call('POST', '/api/v2/finance/contracts', admin, { code: uniqCode('CT'), name: '金额非法', counterparty: 'x', amount: '12.345' });
    expect(badMoney.statusCode).toBe(400);
  });

  it('编辑合同：expectedVersion 乐观锁（旧版本 409 VERSION_CONFLICT）；编号唯一冲突 409；不存在 404；非法 ID 400', async () => {
    const c1 = await createContract({ name: uniq('待编辑合同'), amount: '100.00' });
    const c2 = await createContract();
    const upd = await call<{ item: ContractItem }>('PUT', `/api/v2/finance/contracts/${c1.id}`, engineer, { expectedVersion: 1, code: c1.code, name: '编辑后名称', contractType: 'maintenance_service', counterparty: '新相对方', amount: '250000.75', startDate: '2026-02-01', endDate: '2026-10-01', description: '更新说明' });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ id: c1.id, name: '编辑后名称', contractType: 'maintenance_service', contractTypeLabel: '维保服务', amount: '250000.75', status: 'active', version: 2 });
    expect(await auditCount(h.pool, `entity = 'finance_contract' AND entity_id = $1 AND action = 'finance.contract.update' AND entity_version = 2`, [c1.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_contract' AND entity_id = $1 AND event_type = 'finance.contract.updated' AND entity_version = 2`, [c1.id])).toBe(1);
    // 旧版本 → 409
    const stale = await call('PUT', `/api/v2/finance/contracts/${c1.id}`, admin, { expectedVersion: 1, code: c1.code, name: '旧版本', counterparty: 'x' });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 编号冲突
    const dupCode = await call('PUT', `/api/v2/finance/contracts/${c1.id}`, admin, { expectedVersion: 2, code: c2.code, name: '冲突编号', counterparty: 'x' });
    expect(dupCode.statusCode).toBe(409);
    expect(dupCode.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    // 不存在 / 非法 ID → 404 / 400
    const nf = await call('GET', '/api/v2/finance/contracts/CT-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.FINANCE_CONTRACT_NOT_FOUND);
    const nfUpd = await call('PUT', '/api/v2/finance/contracts/CT-00000000000000000000', admin, { expectedVersion: 1, code: 'CT-404', name: '不存在', counterparty: 'x' });
    expect(nfUpd.statusCode).toBe(404);
    expect(nfUpd.body.error?.code).toBe(ERROR_CODES.FINANCE_CONTRACT_NOT_FOUND);
    expect((await call('GET', '/api/v2/finance/contracts/NOPE', admin)).statusCode).toBe(400);
  });

  it('合同状态机：active →partially_invoiced→ fully_invoiced →archive→ archived →reopen→ active；非法转换 422；归档只读 422', async () => {
    const ct = await createContract({ name: uniq('状态机合同') });
    // active 不可 reopen
    const badReopen = await call('POST', `/api/v2/finance/contracts/${ct.id}/status`, admin, { action: 'reopen', expectedVersion: 1 });
    expect(badReopen.statusCode).toBe(422);
    expect(badReopen.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // 旧版本 409
    const stale = await call('POST', `/api/v2/finance/contracts/${ct.id}/status`, admin, { action: 'mark_partially_invoiced', expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // mark_partially_invoiced
    const s1 = await call<{ item: ContractItem }>('POST', `/api/v2/finance/contracts/${ct.id}/status`, engineer, { action: 'mark_partially_invoiced', expectedVersion: 1, comment: '部分开票' });
    expect(s1.statusCode).toBe(200);
    expect(s1.body.data!.item).toMatchObject({ status: 'partially_invoiced', statusLabel: '部分开票', version: 2 });
    expect(await auditCount(h.pool, `entity = 'finance_contract' AND entity_id = $1 AND action = 'finance.contract.status' AND entity_version = 2`, [ct.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_contract' AND entity_id = $1 AND event_type = 'finance.contract.status_changed' AND entity_version = 2`, [ct.id])).toBe(1);
    // mark_expiring → mark_fully_invoiced → archive
    const s2 = await call<{ item: ContractItem }>('POST', `/api/v2/finance/contracts/${ct.id}/status`, admin, { action: 'mark_expiring', expectedVersion: 2 });
    expect(s2.body.data!.item).toMatchObject({ status: 'expiring_soon', version: 3 });
    const s3 = await call<{ item: ContractItem }>('POST', `/api/v2/finance/contracts/${ct.id}/status`, admin, { action: 'mark_fully_invoiced', expectedVersion: 3 });
    expect(s3.body.data!.item).toMatchObject({ status: 'fully_invoiced', statusLabel: '已全额开票', version: 4 });
    const s4 = await call<{ item: ContractItem }>('POST', `/api/v2/finance/contracts/${ct.id}/status`, admin, { action: 'archive', expectedVersion: 4 });
    expect(s4.body.data!.item).toMatchObject({ status: 'archived', statusLabel: '已归档', version: 5 });
    // 归档后：不可编辑、不可新增变更、不可重复 archive/mark_* → 422
    const editArchived = await call('PUT', `/api/v2/finance/contracts/${ct.id}`, admin, { expectedVersion: 5, code: ct.code, name: '归档后编辑', counterparty: 'x' });
    expect(editArchived.statusCode).toBe(422);
    expect(editArchived.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    const changeArchived = await call('POST', `/api/v2/finance/contracts/${ct.id}/changes`, admin, { changeType: 'other', changeDate: '2026-03-01', amountDelta: '0', reason: '归档后变更' });
    expect(changeArchived.statusCode).toBe(422);
    for (const action of ['mark_partially_invoiced', 'mark_fully_invoiced', 'mark_expiring', 'archive']) {
      const r = await call('POST', `/api/v2/finance/contracts/${ct.id}/status`, admin, { action, expectedVersion: 5 });
      expect(r.statusCode, action).toBe(422);
    }
    // reopen → active
    const reopen = await call<{ item: ContractItem }>('POST', `/api/v2/finance/contracts/${ct.id}/status`, admin, { action: 'reopen', expectedVersion: 5 });
    expect(reopen.statusCode).toBe(200);
    expect(reopen.body.data!.item).toMatchObject({ status: 'active', version: 6 });
    // 不存在合同状态动作 404
    const nf = await call('POST', '/api/v2/finance/contracts/CT-00000000000000000000/status', admin, { action: 'archive', expectedVersion: 1 });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.FINANCE_CONTRACT_NOT_FOUND);
  });

  it('合同变更：CC- 记录、amount 变更联动合同金额并递增版本；非 amount 不变金额；变更后金额为负 422；详情含变更与关联发票', async () => {
    const ct = await createContract({ name: uniq('变更合同'), amount: '10000.00' });
    const ch1 = await call<{ item: ContractChangeItem }>('POST', `/api/v2/finance/contracts/${ct.id}/changes`, engineer, { changeType: 'amount', changeDate: '2026-03-01', amountDelta: '2500.50', reason: '增加设备附件' });
    expect(ch1.statusCode).toBe(200);
    expect(ch1.body.data!.item.id).toMatch(/^CC-[A-Za-z0-9_-]{6,64}$/);
    expect(ch1.body.data!.item).toMatchObject({ contractId: ct.id, changeType: 'amount', changeTypeLabel: '金额变更', changeDate: '2026-03-01', amountDelta: '2500.50', reason: '增加设备附件', createdBy: 'USR-T-ENG', version: 1 });
    expect(await auditCount(h.pool, `entity = 'finance_contract_change' AND entity_id = $1 AND action = 'finance.contract.change.create' AND entity_version = 1`, [ch1.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_contract_change' AND entity_id = $1 AND event_type = 'finance.contract.change_created' AND entity_version = 1`, [ch1.body.data!.item.id])).toBe(1);
    let detail = await call<{ item: ContractItem; changes: ContractChangeItem[]; invoices: InvoiceItem[] }>('GET', `/api/v2/finance/contracts/${ct.id}`, admin);
    expect(detail.body.data!.item).toMatchObject({ amount: '12500.50', version: 2, changeCount: 1 });
    expect(detail.body.data!.changes).toHaveLength(1);
    // 非 amount 不变金额
    const ch2 = await call<{ item: ContractChangeItem }>('POST', `/api/v2/finance/contracts/${ct.id}/changes`, admin, { changeType: 'term', changeDate: '2026-04-01', amountDelta: '500.00', reason: '期限变更' });
    expect(ch2.statusCode).toBe(200);
    detail = await call('GET', `/api/v2/finance/contracts/${ct.id}`, admin) as typeof detail;
    expect(detail.body.data!.item).toMatchObject({ amount: '12500.50', version: 2, changeCount: 2 });
    // 变更后金额为负 422
    const neg = await call('POST', `/api/v2/finance/contracts/${ct.id}/changes`, admin, { changeType: 'amount', changeDate: '2026-05-01', amountDelta: '-999999.00', reason: '减额过多' });
    expect(neg.statusCode).toBe(422);
    expect(neg.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(neg.body.error?.message).toContain('变更后合同金额不得为负');
    // 关联发票出现在合同详情
    const inv = await createInvoice({ contractId: ct.id, amountExclTax: '1000.00', taxRate: '13', invoiceNo: uniqCode('INV') });
    detail = await call('GET', `/api/v2/finance/contracts/${ct.id}`, admin) as typeof detail;
    expect(detail.body.data!.invoices.map((i) => i.id)).toEqual([inv.id]);
    expect(detail.body.data!.item.invoiceCount).toBe(1);
    // 变更记录非法金额格式 400；不存在合同 404
    expect((await call('POST', `/api/v2/finance/contracts/${ct.id}/changes`, admin, { changeType: 'amount', changeDate: '2026-05-01', amountDelta: 'abc', reason: 'x' })).statusCode).toBe(400);
    const nf = await call('POST', '/api/v2/finance/contracts/CT-00000000000000000000/changes', admin, { changeType: 'other', changeDate: '2026-05-01', amountDelta: '0', reason: 'x' });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.FINANCE_CONTRACT_NOT_FOUND);
  });
});

describe('finance API：发票（价税计算/唯一/状态机/编辑限制）', () => {
  it('登记发票：INV- 编号、默认价税计算（税额=不含税×税率，合计=不含税+税额）、同方向发票号唯一 409、关联合同校验 422、价税不一致 422', async () => {
    const invNo = uniqCode('INV');
    const beforeAudit = await auditCount(h.pool, `entity = 'finance_invoice' AND action = 'finance.invoice.create'`, []);
    const created = await createInvoice({ direction: 'received', invoiceNo: invNo, title: '设备款发票', amountExclTax: '1000.00', taxRate: '13', issueDate: '2026-03-10' });
    expect(created.id).toMatch(/^INV-[A-Za-z0-9_-]{6,64}$/);
    expect(created).toMatchObject({ direction: 'received', directionLabel: '接收发票（进项）', invoiceNo: invNo, title: '设备款发票', contractId: null, amountExclTax: '1000.00', taxRate: '13.00', taxAmount: '130.00', totalAmount: '1130.00', issueDate: '2026-03-10', status: 'pending_verification', statusLabel: '待核验', verifiedBy: null, remark: '', createdBy: 'USR-T-ADMIN', version: 1 });
    expect(await auditCount(h.pool, `entity = 'finance_invoice' AND entity_id = $1 AND action = 'finance.invoice.create' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'finance_invoice' AND action = 'finance.invoice.create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'finance_invoice' AND entity_id = $1 AND event_type = 'finance.invoice.created'`, [created.id])).toBe(1);
    // 同方向同号 409
    const dup = await call('POST', '/api/v2/finance/invoices', admin, { direction: 'received', invoiceNo: invNo, amountExclTax: '1.00', issueDate: '2026-03-11' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    expect(dup.body.error?.message).toContain('同方向发票号已存在');
    // 不同方向同号允许
    const issued = await createInvoice({ direction: 'issued', invoiceNo: invNo, amountExclTax: '100.00', taxRate: '6', issueDate: '2026-03-11' });
    expect(issued).toMatchObject({ direction: 'issued', invoiceNo: invNo, taxAmount: '6.00', totalAmount: '106.00' });
    // 关联合同不存在 422
    const badContract = await call('POST', '/api/v2/finance/invoices', admin, { invoiceNo: uniqCode('INV'), amountExclTax: '100.00', contractId: 'CT-00000000000000000000', issueDate: '2026-03-11' });
    expect(badContract.statusCode).toBe(422);
    expect(badContract.body.error?.message).toContain('关联合同不存在');
    // 价税不一致 422
    const mismatch = await call('POST', '/api/v2/finance/invoices', admin, { invoiceNo: uniqCode('INV'), amountExclTax: '100.00', taxRate: '13', taxAmount: '10.00', totalAmount: '120.00', issueDate: '2026-03-11' });
    expect(mismatch.statusCode).toBe(422);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(mismatch.body.error?.message).toContain('价税合计');
    // 显式税额/合计一致通过
    const explicit = await createInvoice({ invoiceNo: uniqCode('INV'), amountExclTax: '200.00', taxRate: '13', taxAmount: '26.00', totalAmount: '226.00' });
    expect(explicit).toMatchObject({ taxAmount: '26.00', totalAmount: '226.00' });
    // 税率 > 100 → 400；非法日期 → 400
    expect((await call('POST', '/api/v2/finance/invoices', admin, { invoiceNo: uniqCode('INV'), amountExclTax: '1.00', taxRate: '101', issueDate: '2026-03-11' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/finance/invoices', admin, { invoiceNo: uniqCode('INV'), amountExclTax: '1.00', issueDate: '2026-02-30' })).statusCode).toBe(400);
  });

  it('发票状态机：pending_verification →verify→ verified_pending_payment →write_off→ writing_off →pay→ paid_archived；reject →reopen；仅待核验可编辑（422）', async () => {
    const inv = await createInvoice({ invoiceNo: uniqCode('INV'), amountExclTax: '500.00', taxRate: '13' });
    // 待核验可编辑（乐观锁）
    const upd = await call<{ item: InvoiceItem }>('PUT', `/api/v2/finance/invoices/${inv.id}`, engineer, { expectedVersion: 1, direction: 'issued', invoiceNo: inv.invoiceNo, title: '编辑后标题', amountExclTax: '600.00', taxRate: '13', issueDate: '2026-03-12', remark: '已修改' });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ title: '编辑后标题', amountExclTax: '600.00', taxAmount: '78.00', totalAmount: '678.00', status: 'pending_verification', version: 2 });
    // 旧版本 409
    const stale = await call('POST', `/api/v2/finance/invoices/${inv.id}/status`, admin, { action: 'verify', expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 非法动作（pending 不可 pay）422
    const badPay = await call('POST', `/api/v2/finance/invoices/${inv.id}/status`, admin, { action: 'pay', expectedVersion: 2 });
    expect(badPay.statusCode).toBe(422);
    expect(badPay.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // verify
    const s1 = await call<{ item: InvoiceItem }>('POST', `/api/v2/finance/invoices/${inv.id}/status`, engineer, { action: 'verify', expectedVersion: 2, comment: '核验通过' });
    expect(s1.statusCode).toBe(200);
    expect(s1.body.data!.item).toMatchObject({ status: 'verified_pending_payment', statusLabel: '已核验待付款', verifiedBy: 'USR-T-ENG', verifiedByName: 'it_engineer', version: 3 });
    expect(s1.body.data!.item.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'finance_invoice' AND entity_id = $1 AND action = 'finance.invoice.status' AND entity_version = 3`, [inv.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_invoice' AND entity_id = $1 AND event_type = 'finance.invoice.status_changed' AND entity_version = 3`, [inv.id])).toBe(1);
    // 非待核验不可编辑 422
    const editVerified = await call('PUT', `/api/v2/finance/invoices/${inv.id}`, admin, { expectedVersion: 3, direction: 'issued', invoiceNo: inv.invoiceNo, amountExclTax: '700.00', taxRate: '13', issueDate: '2026-03-12' });
    expect(editVerified.statusCode).toBe(422);
    expect(editVerified.body.error?.message).toContain('仅待核验发票可编辑');
    // write_off → pay
    const s2 = await call<{ item: InvoiceItem }>('POST', `/api/v2/finance/invoices/${inv.id}/status`, admin, { action: 'write_off', expectedVersion: 3 });
    expect(s2.body.data!.item).toMatchObject({ status: 'writing_off', statusLabel: '财务核销中', version: 4 });
    const s3 = await call<{ item: InvoiceItem }>('POST', `/api/v2/finance/invoices/${inv.id}/status`, admin, { action: 'pay', expectedVersion: 4 });
    expect(s3.body.data!.item).toMatchObject({ status: 'paid_archived', statusLabel: '已支付归档', version: 5 });
    for (const action of ['verify', 'reject', 'write_off', 'pay', 'reopen']) {
      const r = await call('POST', `/api/v2/finance/invoices/${inv.id}/status`, admin, { action, expectedVersion: 5 });
      expect(r.statusCode, action).toBe(422);
    }
    // reject → reopen 清空核验信息
    const inv2 = await createInvoice({ invoiceNo: uniqCode('INV'), amountExclTax: '100.00' });
    const rej = await call<{ item: InvoiceItem }>('POST', `/api/v2/finance/invoices/${inv2.id}/status`, admin, { action: 'reject', expectedVersion: 1, comment: '抬头错误' });
    expect(rej.body.data!.item).toMatchObject({ status: 'rejected', statusLabel: '已驳回', version: 2 });
    const reopened = await call<{ item: InvoiceItem }>('POST', `/api/v2/finance/invoices/${inv2.id}/status`, admin, { action: 'reopen', expectedVersion: 2 });
    expect(reopened.body.data!.item).toMatchObject({ status: 'pending_verification', verifiedBy: null, version: 3 });
    // 编辑时发票号冲突 409；不存在 404
    const inv3 = await createInvoice({ invoiceNo: uniqCode('INV'), amountExclTax: '100.00' });
    const dupEdit = await call('PUT', `/api/v2/finance/invoices/${inv3.id}`, admin, { expectedVersion: 1, direction: 'issued', invoiceNo: inv2.invoiceNo, amountExclTax: '100.00', issueDate: '2026-03-12' });
    expect(dupEdit.statusCode).toBe(409);
    expect((await call('GET', '/api/v2/finance/invoices/INV-00000000000000000000', admin)).body.error?.code).toBe(ERROR_CODES.FINANCE_INVOICE_NOT_FOUND);
    expect((await call('POST', '/api/v2/finance/invoices/INV-00000000000000000000/status', admin, { action: 'verify', expectedVersion: 1 })).statusCode).toBe(404);
  });

  it('发票列表：筛选（direction/status/contractId/q）与分页 meta', async () => {
    const ct = await createContract();
    const inv = await createInvoice({ invoiceNo: uniqCode('INV'), contractId: ct.id, amountExclTax: '50.00' });
    const list = await call<{ items: InvoiceItem[] }>('GET', `/api/v2/finance/invoices?contractId=${ct.id}&direction=issued&status=pending_verification&q=${encodeURIComponent(inv.invoiceNo)}&page=1&pageSize=5`, admin);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([inv.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 5, total: 1 });
    expect(list.body.data!.items[0]).toMatchObject({ contractId: ct.id, contractCode: ct.code, contractName: ct.name });
    expect((await call('GET', '/api/v2/finance/invoices?direction=bogus', admin)).statusCode).toBe(400);
  });
});

describe('finance API：预算（状态机/执行/超支预警）', () => {
  it('预算：BDG- 编号、编号唯一 409、状态机 draft→approve→executing→close、执行登记累加并超支预警、关闭只读 422', async () => {
    const code = uniqCode('BDG');
    const budget = await createBudget({ code, name: uniq('设备购置预算'), year: 2026, department: '设备科', category: 'equipment', amount: '100.00', remark: '年度预算' });
    expect(budget.id).toMatch(/^BDG-[A-Za-z0-9_-]{6,64}$/);
    expect(budget).toMatchObject({ code, name: budget.name, year: 2026, department: '设备科', category: 'equipment', categoryLabel: '设备购置', amount: '100.00', executedAmount: '0.00', remainingAmount: '100.00', executionPercent: 0, overspend: false, overspendAmount: '0.00', overspendLabel: '', status: 'draft', statusLabel: '编制中', version: 1 });
    expect(await auditCount(h.pool, `entity = 'finance_budget' AND entity_id = $1 AND action = 'finance.budget.create' AND entity_version = 1`, [budget.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_budget' AND entity_id = $1 AND event_type = 'finance.budget.created'`, [budget.id])).toBe(1);
    // 重复编号 409
    const dup = await call('POST', '/api/v2/finance/budgets', admin, { code, name: '重复', year: 2026 });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.message).toContain('预算编号已存在');
    // draft 不可登记执行 / start_execution → 422
    const execDraft = await call('POST', `/api/v2/finance/budgets/${budget.id}/executions`, admin, { amount: '10.00', expectedVersion: 1 });
    expect(execDraft.statusCode).toBe(422);
    expect((await call('POST', `/api/v2/finance/budgets/${budget.id}/status`, admin, { action: 'start_execution', expectedVersion: 1 })).statusCode).toBe(422);
    // 编辑（draft 可编辑）乐观锁
    const upd = await call<{ item: BudgetItem }>('PUT', `/api/v2/finance/budgets/${budget.id}`, engineer, { expectedVersion: 1, code, name: '编辑后预算', year: 2026, department: '设备科', category: 'equipment', amount: '100.00', remark: '更新' });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ name: '编辑后预算', version: 2 });
    // approve
    const approved = await call<{ item: BudgetItem }>('POST', `/api/v2/finance/budgets/${budget.id}/status`, admin, { action: 'approve', expectedVersion: 2, comment: '批准' });
    expect(approved.body.data!.item).toMatchObject({ status: 'approved', statusLabel: '已批准', version: 3 });
    // 执行金额 0 → 400（schema refine）
    expect((await call('POST', `/api/v2/finance/budgets/${budget.id}/executions`, admin, { amount: '0', expectedVersion: 3 })).statusCode).toBe(400);
    // 首次执行：approved 自动 → executing，执行率 50%
    const e1 = await call<{ item: BudgetItem }>('POST', `/api/v2/finance/budgets/${budget.id}/executions`, engineer, { amount: '50.00', expectedVersion: 3, note: '首笔支出' });
    expect(e1.statusCode).toBe(200);
    expect(e1.body.data!.item).toMatchObject({ status: 'executing', statusLabel: '执行中', executedAmount: '50.00', remainingAmount: '50.00', executionPercent: 50, overspend: false, version: 4 });
    expect(await auditCount(h.pool, `entity = 'finance_budget' AND entity_id = $1 AND action = 'finance.budget.execution' AND entity_version = 4`, [budget.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_budget' AND entity_id = $1 AND event_type = 'finance.budget.execution_recorded' AND entity_version = 4`, [budget.id])).toBe(1);
    // 再次执行 75.50 → 累计 125.50，超支 25.50，执行率 126%（整数四舍五入）
    const e2 = await call<{ item: BudgetItem }>('POST', `/api/v2/finance/budgets/${budget.id}/executions`, admin, { amount: '75.50', expectedVersion: 4, note: '超支支出' });
    expect(e2.statusCode).toBe(200);
    expect(e2.body.data!.item).toMatchObject({ status: 'executing', executedAmount: '125.50', remainingAmount: '-25.50', executionPercent: 126, overspend: true, overspendAmount: '25.50', overspendLabel: '超支 25.50', version: 5 });
    // 旧版本 409
    const stale = await call('POST', `/api/v2/finance/budgets/${budget.id}/executions`, admin, { amount: '1.00', expectedVersion: 4 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // close → 关闭后只读（编辑/登记执行 422）
    const closed = await call<{ item: BudgetItem }>('POST', `/api/v2/finance/budgets/${budget.id}/status`, admin, { action: 'close', expectedVersion: 5, comment: '年度关闭' });
    expect(closed.body.data!.item).toMatchObject({ status: 'closed', statusLabel: '已关闭', version: 6 });
    const editClosed = await call('PUT', `/api/v2/finance/budgets/${budget.id}`, admin, { expectedVersion: 6, code, name: '关闭后编辑', year: 2026, amount: '100.00' });
    expect(editClosed.statusCode).toBe(422);
    expect(editClosed.body.error?.message).toContain('已关闭预算为只读');
    const execClosed = await call('POST', `/api/v2/finance/budgets/${budget.id}/executions`, admin, { amount: '1.00', expectedVersion: 6 });
    expect(execClosed.statusCode).toBe(422);
    // 列表筛选（year/category/status/q）+ 分页
    const list = await call<{ items: BudgetItem[] }>('GET', `/api/v2/finance/budgets?q=${encodeURIComponent(code)}&year=2026&category=equipment&status=closed&page=1&pageSize=10`, auditor);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([budget.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    expect((await call('GET', '/api/v2/finance/budgets?year=1999', admin)).statusCode).toBe(400);
    // 不存在 / 关联项目不存在
    expect((await call('GET', '/api/v2/finance/budgets/BDG-00000000000000000000', admin)).body.error?.code).toBe(ERROR_CODES.FINANCE_BUDGET_NOT_FOUND);
    const badProject = await call('POST', '/api/v2/finance/budgets', admin, { code: uniqCode('BDG'), name: '项目不存在', year: 2026, projectId: 'PRJ-00000000000000000000' });
    expect(badProject.statusCode).toBe(422);
    expect(badProject.body.error?.message).toContain('关联项目不存在');
    // 批准后可直接 close（approved → closed）
    const b2 = await createBudget({ amount: '200.00' });
    await call('POST', `/api/v2/finance/budgets/${b2.id}/status`, admin, { action: 'approve', expectedVersion: 1 });
    const closeDirect = await call<{ item: BudgetItem }>('POST', `/api/v2/finance/budgets/${b2.id}/status`, admin, { action: 'close', expectedVersion: 2 });
    expect(closeDirect.statusCode).toBe(200);
    expect(closeDirect.body.data!.item).toMatchObject({ status: 'closed', version: 3 });
  });

});
