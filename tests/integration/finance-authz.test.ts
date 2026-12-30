import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { setupFinance, uniq, uniqCode, type FinanceCtx, type ContractItem } from './finance-fixture.js';

/**
 * S5-b finance API 幂等与权限集成测试（真实 PG + buildApp + 会话）：
 * Idempotency-Key 同 key 同载荷重放（Idempotency-Replayed 头，不重复写入）、同 key 不同载荷 409；
 * auditor/viewer 只读 403、engineer 可写、匿名 401、非法载荷/非白名单字段 400。
 * 主链路（合同/发票/预算）见 finance.test.ts，固定资产/折旧见 finance-asset-depreciation.test.ts。
 */
let c: FinanceCtx;
let h: FinanceCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FinanceCtx['call'];
let createContract: FinanceCtx['createContract'];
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
  createBudget = c.createBudget;
});

afterAll(async () => {
  await h.close();
});

describe('finance API：幂等与权限', () => {
  it('Idempotency-Key：同 key 同载荷重放（Idempotency-Replayed: true，不重复写入）；同 key 不同载荷 409', async () => {
    const key = `it-fin-idem-${Date.now()}`;
    const payload = { code: uniqCode('ID'), name: uniq('幂等合同'), counterparty: '幂等相对方', amount: '88.00' };
    const r1 = await call<{ item: ContractItem }>('POST', '/api/v2/finance/contracts', admin, payload, { 'idempotency-key': key });
    expect(r1.statusCode).toBe(200);
    expect(r1.headers['idempotency-replayed']).toBe('false');
    const r2 = await call<{ item: ContractItem }>('POST', '/api/v2/finance/contracts', admin, payload, { 'idempotency-key': key });
    expect(r2.statusCode).toBe(200);
    expect(r2.headers['idempotency-replayed']).toBe('true');
    expect(r2.body.data!.item.id).toBe(r1.body.data!.item.id);
    expect(await auditCount(h.pool, `entity = 'finance_contract' AND entity_id = $1 AND action = 'finance.contract.create'`, [r1.body.data!.item.id])).toBe(1);
    const diff = await call('POST', '/api/v2/finance/contracts', admin, { ...payload, name: '不同载荷' }, { 'idempotency-key': key });
    expect(diff.statusCode).toBe(409);
    // 更新/状态/执行/计提也返回 Idempotency-Replayed
    const b = await createBudget({ amount: '100.00' });
    const s = await call('POST', `/api/v2/finance/budgets/${b.id}/status`, admin, { action: 'approve', expectedVersion: 1 }, { 'idempotency-key': `it-fin-appr-${Date.now()}` });
    expect(s.statusCode).toBe(200);
    expect(s.headers['idempotency-replayed']).toBe('false');
  });

  it('权限：auditor/viewer 只读（写 403 FORBIDDEN）；engineer 可写；未登录 401；非法载荷 400', async () => {
    const ct = await createContract();
    for (const token of [auditor, viewer]) {
      expect((await call('GET', '/api/v2/finance/contracts', token)).statusCode).toBe(200);
      expect((await call('GET', `/api/v2/finance/contracts/${ct.id}`, token)).statusCode).toBe(200);
      expect((await call('GET', '/api/v2/finance/invoices', token)).statusCode).toBe(200);
      expect((await call('GET', '/api/v2/finance/budgets', token)).statusCode).toBe(200);
      expect((await call('GET', '/api/v2/finance/fixed-assets', token)).statusCode).toBe(200);
      expect((await call('GET', '/api/v2/finance/depreciation', token)).statusCode).toBe(200);
      const denied = await call('POST', '/api/v2/finance/contracts', token, { code: uniqCode('NO'), name: '只读', counterparty: 'x' });
      expect(denied.statusCode).toBe(403);
      expect(denied.body.error?.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(denied.body.error?.details?.requiredPermission).toBe('finance:write');
      expect((await call('PUT', `/api/v2/finance/contracts/${ct.id}`, token, { expectedVersion: 1, code: ct.code, name: 'x', counterparty: 'y' })).statusCode).toBe(403);
      expect((await call('POST', `/api/v2/finance/depreciation`, token, { assetId: 'FA-00000000000000000000', period: '2026-01' })).statusCode).toBe(403);
    }
    // 匿名 401
    const anon = await call('GET', '/api/v2/finance/contracts', null);
    expect(anon.statusCode).toBe(401);
    expect(anon.body.error?.code).toBe(ERROR_CODES.AUTH_SESSION_INVALID);
    // engineer 可写（合同变更）
    const ch = await call('POST', `/api/v2/finance/contracts/${ct.id}/changes`, engineer, { changeType: 'scope', changeDate: '2026-03-01', amountDelta: '0', reason: '工程师登记' });
    expect(ch.statusCode).toBe(200);
    // 非法载荷（缺少必填）→ 400
    const bad = await call('POST', '/api/v2/finance/contracts', admin, { code: 'X' });
    expect(bad.statusCode).toBe(400);
    // 非白名单字段（strict）→ 400
    const extra = await call('POST', '/api/v2/finance/contracts', admin, { code: uniqCode('EX'), name: '额外字段', counterparty: 'x', hack: 1 });
    expect(extra.statusCode).toBe(400);
  });
});
