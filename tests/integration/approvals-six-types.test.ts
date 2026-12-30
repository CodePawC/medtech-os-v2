import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { createAs, decide } from './approvals-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { NEW_TYPES, bodyOf, type T } from '../helpers/approvals-six-it-fixtures.js';

/**
 * S3-c 审批 6 类集成测试（一）：5 个新类型主路径（创建→更新草稿→提交→三级审批→归档）、明细/子表落库、时间线/审计/outbox、守卫 422 与 API schema 400。
 * 权限/幂等/并发/列表筛选/脱敏/SSR 表单详情决策打印见 approvals-six-types-routes.test.ts。
 */

let h: TestHarness;
let admin: string;
let engineer: string;

beforeAll(async () => {
  h = await createHarness();
  admin = await login(h.app, 'it_admin');
  engineer = await login(h.app, 'it_engineer');
});

afterAll(async () => {
  await h.close();
});


describe('S3-c 集成：5 个新类型 创建 → 更新草稿 → 提交 → 三级审批 → 归档', () => {
  it.each(NEW_TYPES)('%s 主路径：明细/子表落库 + 版本 1→7 + 时间线/审计/outbox 同事务', async (type) => {
    // 1) 创建草稿 v1
    const created = await createAs(h, engineer, bodyOf(type), `it-six-create-${type}-${Date.now()}`);
    expect(created.version).toBe(1);
    const id = created.id;
    const row0 = await h.pool.query('SELECT type, status, version FROM approval_applications WHERE id = $1', [id]);
    expect(row0.rows[0]).toEqual({ type, status: 'draft', version: 1 });

    // 2) 更新草稿 v2（带 expectedVersion；同时改明细）
    const patchDetails = type === 'loan_extension' ? { extensionReason: '重症患者救治过渡期延长，科室呼吸机检修尚未完成，申请延期使用至月底。' } : {};
    const updBody = bodyOf(type, { title: `S3-c ${type} 已编辑草稿`, details: patchDetails });
    delete updBody.submit;
    const upd = await h.app.inject({
      method: 'PUT', url: `/api/v2/approvals/${id}`, headers: authHeaders(engineer),
      payload: { expectedVersion: 1, ...updBody },
    });
    expect(upd.statusCode, upd.body).toBe(200);
    const updView = (upd.json() as { data: { approval: { version: number; status: string; title: string } } }).data.approval;
    expect(updView).toMatchObject({ version: 2, status: 'draft', title: `S3-c ${type} 已编辑草稿` });

    // 3) 提交 v2 → v3（pending_dept）
    const sub = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 2 } });
    expect(sub.statusCode, sub.body).toBe(200);
    expect((sub.json() as { data: { approval: { status: string; version: number; currentNode: string } } }).data.approval).toMatchObject({ status: 'pending_dept', version: 3, currentNode: 'dept' });

    // 4) 科室 → 工程 → 委员会（admin 三级同意；委员会阶段 engineer 越权 403 STATE_FORBIDDEN_ROLE）
    const d1 = await decide(h, admin, id, { action: 'approve', comment: '科室情况属实，同意。', expectedVersion: 3 }, `it-six-${type}-d1-${Date.now()}`);
    expect(d1.statusCode, d1.body).toBe(200);
    expect((d1.json() as { data: { approval: { status: string; version: number; currentNode: string } } }).data.approval).toMatchObject({ status: 'pending_engineering', version: 4, currentNode: 'engineering' });
    const d2 = await decide(h, admin, id, { action: 'approve', comment: '工程评估通过。', expectedVersion: 4 }, `it-six-${type}-d2-${Date.now()}`);
    expect(d2.statusCode, d2.body).toBe(200);
    expect((d2.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'pending_committee', version: 5 });
    const engFinal = await decide(h, engineer, id, { action: 'approve', comment: '越权终审', expectedVersion: 5 }, `it-six-${type}-ef-${Date.now()}`);
    expect(engFinal.statusCode).toBe(403);
    expect(engFinal.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STATE_FORBIDDEN_ROLE } });
    const d3 = await decide(h, admin, id, { action: 'approve', comment: '委员会终审同意。', expectedVersion: 5 }, `it-six-${type}-d3-${Date.now()}`);
    expect(d3.statusCode, d3.body).toBe(200);
    expect((d3.json() as { data: { approval: { status: string; version: number; decidedAt: string | null } } }).data.approval).toMatchObject({ status: 'approved', version: 6 });

    // 5) engineer 归档 403；admin 归档 v6 → v7 archived
    const engArch = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/archive`, headers: authHeaders(engineer), payload: { expectedVersion: 6 } });
    expect(engArch.statusCode).toBe(403);
    expect(engArch.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'approval:archive' } } });
    const arch = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/archive`, headers: authHeaders(admin), payload: { expectedVersion: 6 } });
    expect(arch.statusCode, arch.body).toBe(200);
    expect((arch.json() as { data: { approval: { status: string; version: number; archivedAt: string | null } } }).data.approval).toMatchObject({ status: 'archived', version: 7 });

    // 6) 时间线/版本/审计/outbox
    const detail = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(admin) });
    expect(detail.statusCode, detail.body).toBe(200);
    const view = (detail.json() as { data: { approval: { type: string; status: string; version: number; timeline: Array<{ action: string; toStatus: string }>; groups: Array<{ fields: Array<{ label: string; value: string }> }>; print: { title: string } } } }).data.approval;
    expect(view).toMatchObject({ type, status: 'archived', version: 7 });
    expect(view.timeline.map((t) => t.action)).toEqual(['create', 'update', 'submit', 'approve', 'approve', 'approve', 'archive']);
    expect(view.timeline.map((t) => t.toStatus)).toEqual(['draft', 'draft', 'pending_dept', 'pending_engineering', 'pending_committee', 'approved', 'archived']);
    const auditRows = await h.pool.query(`SELECT application_version, action FROM approval_audit_logs WHERE application_id = $1 ORDER BY application_version`, [id]);
    expect(auditRows.rows.map((r) => r.application_version)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(auditRows.rows.map((r) => r.action)).toEqual(['create', 'update', 'submit', 'approve', 'approve', 'approve', 'archive']);
    const globalAudits = await h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'approval_application' AND entity_id = $1 ORDER BY id`, [id]);
    expect(globalAudits.rows.map((r) => r.action)).toEqual(['approvals.create', 'approvals.update', 'approvals.submit', 'approvals.approve', 'approvals.approve', 'approvals.approve', 'approvals.archive']);
    const outbox = await h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'approval_application' AND entity_id = $1 ORDER BY id`, [id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['approval.created', 'approval.updated', 'approval.submitted', 'approval.node_approved', 'approval.node_approved', 'approval.approved', 'approval.archived']);

    // 7) 关系型明细落库（金额 NUMERIC(14,2) → 字符串两位小数）
    if (type === 'part_replacement') {
      const d = await h.pool.query('SELECT part_name, part_estimated_cost FROM approval_part_replacement_details WHERE application_id = $1', [id]);
      expect(d.rows[0]).toEqual({ part_name: '主控数字板', part_estimated_cost: '50000.00' });
      const q = await h.pool.query('SELECT seq, supplier, price, is_recommended FROM approval_part_replacement_quotations WHERE application_id = $1 ORDER BY seq', [id]);
      expect(q.rows).toEqual([
        { seq: 1, supplier: '某医疗科技公司', price: '48000.00', is_recommended: true },
        { seq: 2, supplier: '某设备维修公司', price: '45000.00', is_recommended: false },
      ]);
    } else if (type === 'scrap_disposal') {
      const d = await h.pool.query('SELECT scrap_category, salvage_value_estimate, suggested_disposal_way FROM approval_scrap_disposal_details WHERE application_id = $1', [id]);
      expect(d.rows[0]).toEqual({ scrap_category: 'beyond_repair', salvage_value_estimate: '500.00', suggested_disposal_way: 'recycle_parts' });
    } else if (type === 'loan_extension') {
      const d = await h.pool.query('SELECT requested_due_date, extension_reason FROM approval_loan_extension_details WHERE application_id = $1', [id]);
      expect(d.rows[0].requested_due_date).toBeInstanceOf(Date);
      const reqDue = d.rows[0].requested_due_date as Date;
      const ymd = `${reqDue.getFullYear()}-${String(reqDue.getMonth() + 1).padStart(2, '0')}-${String(reqDue.getDate()).padStart(2, '0')}`;
      expect(ymd).toBe('2026-05-15');
      expect(String(d.rows[0].extension_reason)).toContain('月底');
    } else if (type === 'overdue_filing') {
      const d = await h.pool.query('SELECT refurbish_cost, stability_test_report_no FROM approval_overdue_filing_details WHERE application_id = $1', [id]);
      expect(d.rows[0]).toEqual({ refurbish_cost: '12000.00', stability_test_report_no: 'SD-MD-STAB-2026-0819' });
      const p = await h.pool.query('SELECT seq, part_name FROM approval_overdue_filing_parts WHERE application_id = $1 ORDER BY seq', [id]);
      expect(p.rows).toEqual([{ seq: 1, part_name: '高压滤波电容组' }, { seq: 2, part_name: '主控电源板' }]);
    } else {
      const d = await h.pool.query('SELECT target_equipment_name, estimated_budget, vendor_phone FROM approval_return_factory_repair_details WHERE application_id = $1', [id]);
      expect(d.rows[0]).toEqual({ target_equipment_name: '德国狼牌输尿管硬镜', estimated_budget: '14200.00', vendor_phone: '13800138000' });
    }
  });
});

describe('S3-c 集成：守卫 422 与 API schema 400', () => {
  const guardCases: Array<[T, Record<string, unknown>, string]> = [
    ['part_replacement', { faultSymptoms: '太短' }, '故障现象 < 5 字'],
    ['part_replacement', { technicalAssessment: '太短' }, '技术鉴定 < 10 字'],
    ['part_replacement', { partEstimatedCost: '12.345' }, '金额三位小数'],
    ['scrap_disposal', { technicalEvaluation: '太短' }, '技术鉴定 < 10 字'],
    ['loan_extension', { requestedDueDate: '2026-04-01', originalDueDate: '2026-05-01' }, '延期日期早于原定'],
    ['overdue_filing', { stabilityTestAgency: '' }, '缺检验机构'],
    ['overdue_filing', { stabilityTestReportNo: '' }, '缺报告号'],
    ['overdue_filing', { extendedValidUntil: '' }, '缺特许准用截止日期'],
    ['return_factory_repair', { clinicalRiskAnalysis: '短' }, '风险分析 < 5 字'],
    ['return_factory_repair', { clinicalNecessityReason: '太短' }, '临床必要性 < 10 字'],
  ];

  it.each(guardCases)('%s 非法明细创建被拒 400 VALIDATION_ERROR（%s）', async (type, patch) => {
    const res = await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers: authHeaders(engineer), payload: bodyOf(type, { details: patch }) });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR } });
  });

  it('守卫 422 STATE_GUARD_FAILED：草稿可保存，但提交被拒且草稿仍为 draft v1（金额为 0 / 超期缺三要素）', async () => {
    const cases: Array<[T, Record<string, unknown>]> = [
      ['part_replacement', { partEstimatedCost: '0.00' }],
      ['overdue_filing', { refurbishCost: '0.00', technicalAssessment: '太短' }],
      ['return_factory_repair', { estimatedBudget: '0.00' }],
    ];
    for (const [type, patch] of cases) {
      const created = await createAs(h, engineer, bodyOf(type, { details: patch, submit: false }));
      const sub = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${created.id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 1 } });
      expect(sub.statusCode, `${type}: ${sub.body}`).toBe(422);
      expect(sub.json(), type).toMatchObject({ success: false, error: { code: ERROR_CODES.STATE_GUARD_FAILED } });
      const row = await h.pool.query('SELECT status, version FROM approval_applications WHERE id = $1', [created.id]);
      expect(row.rows[0], type).toEqual({ status: 'draft', version: 1 });
    }
  });
});
