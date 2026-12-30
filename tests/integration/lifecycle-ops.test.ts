/**
 * S5-a lifecycle API 集成测试（二）：报废申请/处置单、借用/应急调配。
 * 真实 PG app 角色 + buildApp + 会话；报废处置生成 SD- 处置单 + 双 outbox；借用延期 → overdue、流转日志、取消；每步同事务写 audit + outbox。
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupLifecycle,
  uniq,
  type LifecycleCtx,
  type ScrapItem,
  type LoanItem,
  type LoanEventItem,
} from './lifecycle-fixture.js';

let c: LifecycleCtx;
let h: LifecycleCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let call: LifecycleCtx['call'];
let createScrap: LifecycleCtx['createScrap'];
let createLoan: LifecycleCtx['createLoan'];

beforeAll(async () => {
  c = await setupLifecycle();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createScrap = c.createScrap;
  createLoan = c.createLoan;
});

afterAll(async () => {
  await h.close();
});

describe('lifecycle API：报废申请与处置单', () => {
  it('主链路：创建 draft → 编辑 → 提交（可带审批单号）→ 批准 → 处置（生成 SD- 处置单 + 双 outbox）；终态再操作 422', async () => {
    const s = await createScrap({ reason: ' 球管老化 ', salvageValue: 500, suggestedMethod: 'sale', appraisalNote: '评估' });
    expect(s).toMatchObject({
      equipmentId: c.equipmentId, approvalId: null, reason: '球管老化', appraisalNote: '评估', salvageValue: '500.00', suggestedMethod: 'sale', suggestedMethodLabel: '残值出售',
      status: 'draft', statusLabel: '草稿', decidedAt: null, decidedBy: null, decidedByName: '', decisionNote: '', disposal: null, version: 1,
    });
    expect(s.id).toMatch(/^SR-[a-f0-9]{20}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND action = 'lifecycle.scrap_create'`, [s.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND event_type = 'lifecycle.scrap_request.created'`, [s.id])).toBe(1);

    const upd = await call<{ item: ScrapItem }>('PUT', `/api/v2/lifecycle/scrap/${s.id}`, engineer, {
      expectedVersion: 1, equipmentId: c.equipmentId, reason: '球管老化无法修复', appraisalNote: '评估-改', salvageValue: 800, suggestedMethod: 'donate',
    });
    expect(upd.statusCode, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ reason: '球管老化无法修复', salvageValue: '800.00', suggestedMethod: 'donate', suggestedMethodLabel: '捐赠', status: 'draft', version: 2 });

    // 提交（draft → pending；带 0006 审批单号）
    const approvalId = 'APR-ABCDEF123456';
    const sub = await call<{ item: ScrapItem }>('POST', `/api/v2/lifecycle/scrap/${s.id}/submit`, engineer, { expectedVersion: 2, approvalId });
    expect(sub.statusCode, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.data!.item).toMatchObject({ status: 'pending', statusLabel: '待审批', approvalId, version: 3 });
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND event_type = 'lifecycle.scrap_request.submitted' AND entity_version = 3`, [s.id])).toBe(1);

    // 非 draft 不可编辑 → 422
    const editPending = await call('PUT', `/api/v2/lifecycle/scrap/${s.id}`, engineer, { expectedVersion: 3, equipmentId: c.equipmentId, reason: 'x' });
    expect(editPending.statusCode).toBe(422);
    expect(editPending.body.error!.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);

    // 批准（pending → approved；记录 decidedBy/decidedAt/decisionNote）
    const app = await call<{ item: ScrapItem }>('POST', `/api/v2/lifecycle/scrap/${s.id}/approve`, engineer, { expectedVersion: 3, note: ' 同意报废 ' });
    expect(app.statusCode, JSON.stringify(app.body)).toBe(200);
    expect(app.body.data!.item).toMatchObject({ status: 'approved', statusLabel: '已批准', decidedBy: c.engineerUserId, decidedByName: 'it_engineer', decisionNote: '同意报废', version: 4 });
    expect(app.body.data!.item.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND action = 'lifecycle.scrap_approve' AND entity_version = 4`, [s.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND event_type = 'lifecycle.scrap_request.approved'`, [s.id])).toBe(1);

    // 已批准不可再审批/驳回 → 422
    for (const kind of ['approve', 'reject'] as const) {
      const bad = await call('POST', `/api/v2/lifecycle/scrap/${s.id}/${kind}`, engineer, { expectedVersion: 4 });
      expect(bad.statusCode, kind).toBe(422);
      expect(bad.body.error!.code, kind).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }

    // 处置（approved → disposed；同事务生成 SD- 处置单 + 两条 outbox）
    const beforeDispOutbox = await outboxCount(h.pool, `event_type = 'lifecycle.scrap_disposal.created'`, []);
    const disp = await call<{ item: ScrapItem }>('POST', `/api/v2/lifecycle/scrap/${s.id}/dispose`, engineer, {
      expectedVersion: 4, disposedOn: '2026-03-15', disposalMethod: 'sale', salvageIncome: 660.5, handledByName: '处置公司', remark: '残值出售',
    });
    expect(disp.statusCode, JSON.stringify(disp.body)).toBe(200);
    const disposed = disp.body.data!.item;
    expect(disposed).toMatchObject({ status: 'disposed', statusLabel: '已处置', version: 5 });
    expect(disposed.disposal).toMatchObject({
      scrapRequestId: s.id, disposedOn: '2026-03-15', disposalMethod: 'sale', disposalMethodLabel: '残值出售', salvageIncome: '660.50',
      handledBy: c.engineerUserId, handledByName: '处置公司', remark: '残值出售', version: 1,
    });
    expect(disposed.disposal!.id).toMatch(/^SD-[a-f0-9]{20}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND action = 'lifecycle.scrap_dispose' AND entity_version = 5`, [s.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND event_type = 'lifecycle.scrap_request.disposed'`, [s.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_disposal' AND entity_id = $1 AND event_type = 'lifecycle.scrap_disposal.created' AND entity_version = 1`, [disposed.disposal!.id])).toBe(1);
    expect(await outboxCount(h.pool, `event_type = 'lifecycle.scrap_disposal.created'`, [])).toBe(beforeDispOutbox + 1);

    // 详情带处置单；终态再处置/提交 → 422
    const detail = await call<{ item: ScrapItem }>('GET', `/api/v2/lifecycle/scrap/${s.id}`, viewer);
    expect(detail.body.data!.item.disposal).toMatchObject({ id: disposed.disposal!.id, salvageIncome: '660.50' });
    const again = await call('POST', `/api/v2/lifecycle/scrap/${s.id}/dispose`, engineer, { expectedVersion: 5, disposedOn: '2026-03-16' });
    expect(again.statusCode).toBe(422);
    expect(again.body.error!.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    const resubmit = await call('POST', `/api/v2/lifecycle/scrap/${s.id}/submit`, engineer, { expectedVersion: 5 });
    expect(resubmit.statusCode).toBe(422);
  });

  it('驳回链路：pending → rejected 终态（不可再提交/批准）；错误：旧版本 409、404、审批单号格式 400、FK 422、列表筛选', async () => {
    const s = await createScrap();
    const sub = await call<{ item: ScrapItem }>('POST', `/api/v2/lifecycle/scrap/${s.id}/submit`, engineer, { expectedVersion: 1 });
    expect(sub.statusCode).toBe(200);
    const rej = await call<{ item: ScrapItem }>('POST', `/api/v2/lifecycle/scrap/${s.id}/reject`, engineer, { expectedVersion: 2, note: '依据不足' });
    expect(rej.statusCode, JSON.stringify(rej.body)).toBe(200);
    expect(rej.body.data!.item).toMatchObject({ status: 'rejected', statusLabel: '已驳回', decisionNote: '依据不足', version: 3 });
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND event_type = 'lifecycle.scrap_request.rejected'`, [s.id])).toBe(1);
    const rejApprove = await call('POST', `/api/v2/lifecycle/scrap/${s.id}/approve`, engineer, { expectedVersion: 3 });
    expect(rejApprove.statusCode).toBe(422);
    const stale = await call('POST', `/api/v2/lifecycle/scrap/${s.id}/reject`, engineer, { expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error!.code).toBe(ERROR_CODES.VERSION_CONFLICT);

    const nf = await call('GET', '/api/v2/lifecycle/scrap/SR-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND);
    const nfSub = await call('POST', '/api/v2/lifecycle/scrap/SR-00000000000000000000/submit', admin, { expectedVersion: 1 });
    expect(nfSub.statusCode).toBe(404);
    const badApproval = await call('POST', '/api/v2/lifecycle/scrap', admin, { equipmentId: c.equipmentId, reason: 'x', approvalId: 'BAD-1' });
    expect(badApproval.statusCode).toBe(400);
    const badEq = await call('POST', '/api/v2/lifecycle/scrap', admin, { equipmentId: 'EQ-NOT-EXIST-000001', reason: 'x' });
    expect(badEq.statusCode).toBe(422);
    expect(badEq.body.error!.details).toMatchObject({ field: 'equipmentId' });

    const reason = uniq('筛选报废');
    const s2 = await createScrap({ reason });
    const list = await call<{ items: ScrapItem[] }>('GET', `/api/v2/lifecycle/scrap?q=${encodeURIComponent(reason)}&status=draft&equipmentId=${c.equipmentId}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([s2.id]);
  });
});

describe('lifecycle API：借用/应急调配', () => {
  it('主链路：创建 pending → 批准 → 借出 → 延期（→ overdue）→ 归还；流转日志 6 条', async () => {
    const l = await createLoan({ borrowerName: ' 张三 ', reason: '急诊应急', loanedOn: '2026-03-01', dueOn: '2026-03-10', approvalId: 'APR-LOAN00000001' });
    expect(l).toMatchObject({
      equipmentId: c.equipmentId, equipmentName: '生命周期夹具 DR 主机', fromDepartmentId: c.departmentId, fromDepartmentName: '生命周期测试科室',
      toDepartmentId: c.department2Id, toDepartmentName: '生命周期借入科室', borrowerName: '张三', borrowerPhone: '13800000000', reason: '急诊应急',
      loanedOn: '2026-03-01', dueOn: '2026-03-10', returnedOn: null, status: 'pending', statusLabel: '待审批', overdue: false, approvalId: 'APR-LOAN00000001',
      extensionCount: 0, createdBy: c.adminUserId, version: 1,
    });
    expect(l.id).toMatch(/^LN-[a-f0-9]{20}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_loan' AND entity_id = $1 AND action = 'lifecycle.loan_create'`, [l.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_loan' AND entity_id = $1 AND event_type = 'lifecycle.loan.created'`, [l.id])).toBe(1);

    const app = await call<{ item: LoanItem }>('POST', `/api/v2/lifecycle/loans/${l.id}/approve`, engineer, { expectedVersion: 1, note: '同意' });
    expect(app.statusCode, JSON.stringify(app.body)).toBe(200);
    expect(app.body.data!.item).toMatchObject({ status: 'approved', statusLabel: '已批准', version: 2 });
    const loaned = await call<{ item: LoanItem }>('POST', `/api/v2/lifecycle/loans/${l.id}/loan`, engineer, { expectedVersion: 2, loanedOn: '2026-03-02', note: '已借出' });
    expect(loaned.statusCode, JSON.stringify(loaned.body)).toBe(200);
    expect(loaned.body.data!.item).toMatchObject({ status: 'loaned', statusLabel: '借用中', loanedOn: '2026-03-02', version: 3 });
    // 延期：新到期日 2026-03-20（晚于当前 03-10）→ overdue，extensionCount=1，approvalId 更新，到期日延后
    const ext = await call<{ item: LoanItem }>('POST', `/api/v2/lifecycle/loans/${l.id}/extend`, engineer, { expectedVersion: 3, dueOn: '2026-03-20', approvalId: 'APR-EXTEND000001', note: '延期审批通过' });
    expect(ext.statusCode, JSON.stringify(ext.body)).toBe(200);
    expect(ext.body.data!.item).toMatchObject({ status: 'overdue', statusLabel: '已逾期', dueOn: '2026-03-20', approvalId: 'APR-EXTEND000001', extensionCount: 1, version: 4 });
    // 延期到期日早于当前 → 422 VALIDATION_ERROR field=dueOn
    const badExt = await call('POST', `/api/v2/lifecycle/loans/${l.id}/extend`, engineer, { expectedVersion: 4, dueOn: '2026-03-15' });
    expect(badExt.statusCode).toBe(422);
    expect(badExt.body.error!.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(badExt.body.error!.details).toMatchObject({ field: 'dueOn' });
    // 归还（overdue → returned）
    const ret = await call<{ item: LoanItem }>('POST', `/api/v2/lifecycle/loans/${l.id}/return`, engineer, { expectedVersion: 4, returnedOn: '2026-03-18', note: '完好归还' });
    expect(ret.statusCode, JSON.stringify(ret.body)).toBe(200);
    expect(ret.body.data!.item).toMatchObject({ status: 'returned', statusLabel: '已归还', returnedOn: '2026-03-18', version: 5 });
    expect(await auditCount(h.pool, `entity = 'lifecycle_loan' AND entity_id = $1 AND action = 'lifecycle.loan_return' AND entity_version = 5`, [l.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_loan' AND entity_id = $1 AND event_type = 'lifecycle.loan.returned' AND entity_version = 5`, [l.id])).toBe(1);

    // 终态再操作 → 422
    for (const [kind, body] of [['approve', { expectedVersion: 5 }], ['loan', { expectedVersion: 5, loanedOn: '2026-03-19' }], ['return', { expectedVersion: 5, returnedOn: '2026-03-19' }], ['cancel', { expectedVersion: 5 }]] as const) {
      const bad = await call('POST', `/api/v2/lifecycle/loans/${l.id}/${kind}`, engineer, body);
      expect(bad.statusCode, kind).toBe(422);
      expect(bad.body.error!.code, kind).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }

    // 流转日志：create/approve/loan/extend/return 5 条（按时间正序；version 递增）
    const ev = await call<{ items: LoanEventItem[] }>('GET', `/api/v2/lifecycle/loans/${l.id}/events`, viewer);
    expect(ev.statusCode).toBe(200);
    expect(ev.body.data!.items.map((e) => [e.loanVersion, e.action, e.fromStatus, e.toStatus])).toEqual([
      [1, 'create', null, 'pending'],
      [2, 'approve', 'pending', 'approved'],
      [3, 'loan', 'approved', 'loaned'],
      [4, 'extend', 'loaned', 'overdue'],
      [5, 'return', 'overdue', 'returned'],
    ]);
    expect(ev.body.data!.items[1]).toMatchObject({ actionLabel: '批准借用', fromStatusLabel: '待审批', toStatusLabel: '已批准', operatorName: 'it_engineer', comment: '同意' });
    expect(ev.body.data!.items[0]!.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    // 日志也走 outbox 每步一条
    expect(await outboxCount(h.pool, `entity = 'lifecycle_loan' AND entity_id = $1`, [l.id])).toBe(5);
  });

  it('取消链路：pending → cancelled（终态不可批准/借出）；approved → cancelled；校验/错误/筛选', async () => {
    const l1 = await createLoan();
    const cancel = await call<{ item: LoanItem }>('POST', `/api/v2/lifecycle/loans/${l1.id}/cancel`, engineer, { expectedVersion: 1, note: '不需要了' });
    expect(cancel.statusCode, JSON.stringify(cancel.body)).toBe(200);
    expect(cancel.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', version: 2 });
    expect(await outboxCount(h.pool, `entity = 'lifecycle_loan' AND entity_id = $1 AND event_type = 'lifecycle.loan.cancelled'`, [l1.id])).toBe(1);
    for (const [kind, body] of [['approve', { expectedVersion: 2 }], ['loan', { expectedVersion: 2, loanedOn: '2026-03-02' }], ['cancel', { expectedVersion: 2 }]] as const) {
      const bad = await call('POST', `/api/v2/lifecycle/loans/${l1.id}/${kind}`, engineer, body);
      expect(bad.statusCode, kind).toBe(422);
    }

    const l2 = await createLoan();
    const app2 = await call('POST', `/api/v2/lifecycle/loans/${l2.id}/approve`, engineer, { expectedVersion: 1 });
    expect(app2.statusCode).toBe(200);
    const cancel2 = await call<{ item: LoanItem }>('POST', `/api/v2/lifecycle/loans/${l2.id}/cancel`, engineer, { expectedVersion: 2 });
    expect(cancel2.statusCode).toBe(200);
    expect(cancel2.body.data!.item).toMatchObject({ status: 'cancelled', version: 3 });

    // 旧版本 409
    const stale = await call('POST', `/api/v2/lifecycle/loans/${l2.id}/approve`, engineer, { expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error!.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 错误：到期日早于借出日 400；未知字段 400；404；FK 422
    const badDates = await call('POST', '/api/v2/lifecycle/loans', admin, { equipmentId: c.equipmentId, borrowerName: '张三', reason: 'x', loanedOn: '2026-04-02', dueOn: '2026-04-01' });
    expect(badDates.statusCode).toBe(400);
    const extra = await call('POST', '/api/v2/lifecycle/loans', admin, { equipmentId: c.equipmentId, borrowerName: '张三', reason: 'x', dueOn: '2026-04-01', extra: 1 });
    expect(extra.statusCode).toBe(400);
    const nf = await call('GET', '/api/v2/lifecycle/loans/LN-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND);
    const nfEv = await call('GET', '/api/v2/lifecycle/loans/LN-00000000000000000000/events', admin);
    expect(nfEv.statusCode).toBe(404);
    const badDep = await call('POST', '/api/v2/lifecycle/loans', admin, { equipmentId: c.equipmentId, fromDepartmentId: 'DEP-NOT-EXIST-000001', borrowerName: '张三', reason: 'x', dueOn: '2026-04-01' });
    expect(badDep.statusCode).toBe(422);
    expect(badDep.body.error!.details).toMatchObject({ field: 'departmentId' });
    const badBorrower = await call('POST', '/api/v2/lifecycle/loans', admin, { equipmentId: c.equipmentId, borrowerName: '', reason: 'x', dueOn: '2026-04-01' });
    expect(badBorrower.statusCode).toBe(400);

    const reason = uniq('筛选借用');
    const l3 = await createLoan({ reason });
    const list = await call<{ items: LoanItem[] }>('GET', `/api/v2/lifecycle/loans?q=${encodeURIComponent(reason)}&status=pending&equipmentId=${c.equipmentId}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([l3.id]);
  });
});
