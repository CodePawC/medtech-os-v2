/**
 * S3-c 6 类审批路由权限矩阵集成测试（从 rbac-matrix.test.ts 拆出以守 400 行软上限）。
 * engineer 可创建/提交 6 类（含隐藏 type 的 SSR 表单）；viewer 可读/打印 6 类但创建/决策/归档 403；engineer 归档 403；auditor 只读列表/详情/打印 200。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

const TYPES = ['procurement_increase', 'part_replacement', 'scrap_disposal', 'loan_extension', 'overdue_filing', 'return_factory_repair'] as const;

const BASE_DETAILS: Record<(typeof TYPES)[number], Record<string, unknown>> = {
  procurement_increase: { deviceName: '探针设备', deviceCategory: 'imaging', deviceModel: '', quantity: 1, unitPrice: '100.00', budgetAmount: '100.00', budgetSource: '测试预算', supplierName: '探针供应商', supplierPhone: '', procurementMethod: 'competitive', comparisonCount: 1, comparisonSummary: '', justification: '权限矩阵探针采购论证说明足够长', expectedBenefit: '', expectedDeliveryAt: '', contactName: '', contactPhone: '' },
  part_replacement: { equipmentName: '探针 DR', equipmentModel: '', equipmentSn: '', equipmentLocation: '', equipmentPurchasePrice: '', equipmentPurchaseDate: '', equipmentCumulativeMaintenanceCost: '', partName: '主控板', partModel: '', partEstimatedCost: '50000.00', faultSymptoms: '设备频繁报错死机无法启动运行', technicalAssessment: '经检测主控板芯片烧毁不可板级自修需更换', downtimeImpact: '', scenePhoto: '', quotations: [] },
  scrap_disposal: { equipmentName: '探针 DR', equipmentModel: '', equipmentSn: '', equipmentLocation: '', equipmentPurchasePrice: '', equipmentPurchaseDate: '', equipmentCumulativeMaintenanceCost: '', scrapCategory: 'beyond_repair', technicalEvaluation: '使用年限较长主要元器件老化严重无修复价值', salvageValueEstimate: '500.00', safetyHazardNotice: '', suggestedDisposalWay: 'recycle_parts', scenePhoto: '' },
  loan_extension: { equipmentName: '探针呼吸机', equipmentModel: '', equipmentSn: '', equipmentLocation: '', loanId: 'LOAN-MATRIX-0001', originalDueDate: '2026-05-01', requestedDueDate: '2026-05-15', extensionReason: '重症患者救治过渡期科室呼吸机检修未完成申请延期', scenePhoto: '' },
  overdue_filing: { equipmentName: '探针 DR', equipmentModel: '', equipmentSn: '', equipmentLocation: '', equipmentPurchasePrice: '', equipmentPurchaseDate: '', equipmentCumulativeMaintenanceCost: '', overdueYears: 3, originalLifespanYears: 10, refurbishDate: '2026-04-01', refurbishProvider: '医学工程中心特种翻新技术部', refurbishSummary: '', partsReplaced: ['高压滤波电容组'], refurbishCost: '12000.00', stabilityTestDate: '2026-04-10', stabilityTestAgency: '山东省医疗器械产品质量检验中心', stabilityTestReportNo: 'SD-MD-STAB-2026-0819', continuousRunHours: 72, electricalSafetyStandard: 'GB 9706.1-2020', extendedValidUntil: '2027-05-31', monitoringFrequency: 'MONTHLY', filingNo: 'EXT-MATRIX-0001', technicalAssessment: '经第三方连续稳定性试验与电气安全检验合格具备继续服役条件', scenePhoto: '' },
  return_factory_repair: { targetEquipmentId: 'EQ-00000000000000000000', targetEquipmentName: '探针输尿管硬镜', targetModel: '', targetCount: 1, targetVendor: '德国狼牌医疗 (Richard Wolf GmbH) 技术服务中心', vendorContact: '', vendorPhone: '', estimatedBudget: '14200.00', estimatedCost: '', originalPrice: '', warrantyMonths: 12, draftedBy: '', draftedRole: '', borrowingHistorySummary: '', clinicalNecessityReason: '设备为泌尿外科手术关键器械故障导致手术排程受阻返厂大修必要', clinicalRiskAnalysis: '延误大修将影响泌尿外科急诊手术开展并带来医疗安全隐患', aiRecommendationReport: '', ofFilingNo: '', ofOriginalLifespanYears: '', ofOverdueYears: '', ofRefurbishDate: '', ofRefurbishSummary: '', ofStabilityTestAgency: '', ofStabilityTestReportNo: '', ofContinuousRunHours: '', ofDriftRate: '', ofGb9706Result: '', ofValidUntil: '', ofLeadEngineer: '', ofMonitoringFrequency: '', ofApprovalDocNo: '', scenePhoto: '' },
};

describe('S3-c 6 类审批路由权限矩阵（API + SSR 详情/打印/表单提交）', () => {
  it('engineer 可创建/提交 6 类（含隐藏 type 的 SSR 表单）；viewer 可读/打印 6 类但创建/决策/归档 403；engineer 归档 403；auditor 只读列表/详情/打印 200', async () => {
    const engineer = await login(h.app, 'it_engineer');
    const viewer = await login(h.app, 'it_viewer');
    const auditor = await login(h.app, 'it_auditor');
    const createdIds: string[] = [];
    for (const type of TYPES) {
      // engineer API 创建（6 类均 200）
      const created = await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers: authHeaders(engineer), payload: { type, title: `矩阵 ${type}`, department: '影像科', urgency: 'normal', summary: '', details: BASE_DETAILS[type], submit: false } });
      expect(created.statusCode, `${type}: ${created.body}`).toBe(200);
      const id = (created.json() as { data: { approval: { id: string } } }).data.approval.id;
      createdIds.push(id);
      // viewer / auditor：读列表、详情、打印均 200；viewer 决策/归档 403，auditor 创建 403
      for (const tok of [viewer, auditor]) {
        expect((await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(tok) })).statusCode, `${type} detail`).toBe(200);
        expect((await h.app.inject({ method: 'GET', url: `/approvals/${id}`, headers: sessionCookie(tok) })).statusCode, `${type} ssr detail`).toBe(200);
        expect((await h.app.inject({ method: 'GET', url: `/approvals/${id}/print`, headers: sessionCookie(tok) })).statusCode, `${type} print`).toBe(200);
      }
      expect((await h.app.inject({ method: 'GET', url: `/api/v2/approvals?type=${type}`, headers: sessionCookie(viewer) })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'GET', url: `/approvals?type=${type}`, headers: sessionCookie(viewer) })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'GET', url: `/approvals/new?type=${type}`, headers: sessionCookie(viewer) })).statusCode).toBe(403);
      expect((await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers: authHeaders(viewer), payload: { type, title: '越权', department: '影像科', urgency: 'normal', summary: '', details: BASE_DETAILS[type], submit: false } })).statusCode).toBe(403);
      expect((await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers: authHeaders(auditor), payload: { type, title: '越权', department: '影像科', urgency: 'normal', summary: '', details: BASE_DETAILS[type], submit: false } })).statusCode).toBe(403);
      expect((await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/decisions`, headers: authHeaders(viewer), payload: { action: 'approve', comment: 'x', expectedVersion: 1 } })).statusCode).toBe(403);
      expect((await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/archive`, headers: authHeaders(engineer), payload: { expectedVersion: 1 } })).statusCode).toBe(403);
    }
    // SSR 创建：engineer 以扁平表单（含隐藏 type）分别提交 6 类均 302
    for (const type of TYPES) {
      const flat: Record<string, string> = { type, title: `矩阵 SSR ${type}`, department: '影像科', urgency: 'normal', summary: '', intent: 'draft', _idempotencyKey: `matrix-ssr-${type}-${Date.now()}` };
      for (const [k, v] of Object.entries(BASE_DETAILS[type])) {
        if (k === 'quotations' || k === 'partsReplaced') continue;
        flat[k] = v === null || v === undefined ? '' : String(v);
      }
      if (type === 'overdue_filing') flat.partsReplacedText = '高压滤波电容组';
      const res = await h.app.inject({ method: 'POST', url: '/approvals', headers: { cookie: `session=${engineer}`, origin: 'http://localhost:80', 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(flat).toString() });
      expect(res.statusCode, `${type} SSR: ${res.body.slice(0, 200)}`).toBe(302);
    }
    // 清理本用例创建的审批数据（避免影响其它断言）
    const ids = createdIds;
    await h.pool.query('DELETE FROM approval_part_replacement_quotations WHERE application_id = ANY($1::text[])', [ids]);
    await h.pool.query('DELETE FROM approval_overdue_filing_parts WHERE application_id = ANY($1::text[])', [ids]);
    await h.pool.query('DELETE FROM approval_audit_logs WHERE application_id = ANY($1::text[])', [ids]);
    await h.pool.query('DELETE FROM audit_logs WHERE entity_id = ANY($1::text[])', [ids]);
    await h.pool.query('DELETE FROM outbox_events WHERE entity_id = ANY($1::text[])', [ids]);
    for (const t of ['approval_part_replacement_details', 'approval_scrap_disposal_details', 'approval_loan_extension_details', 'approval_overdue_filing_details', 'approval_return_factory_repair_details', 'approval_procurement_increase_details']) {
      await h.pool.query(`DELETE FROM ${t} WHERE application_id = ANY($1::text[])`, [ids]);
    }
    await h.pool.query('DELETE FROM approval_applications WHERE id = ANY($1::text[])', [ids]);
    await h.pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'approvals.%'`);
  });
});
