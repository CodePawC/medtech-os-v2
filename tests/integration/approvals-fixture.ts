import { expect } from 'vitest';
import type { TestHarness } from './auth-fixture.js';
import { authHeaders } from './auth-fixture.js';

/** 审批集成测试共享夹具辅助（载荷工厂 + 注入封装）。 */

export function validCreate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: '影像科 DR 球管增配',
    department: '影像科',
    urgency: 'urgent',
    summary: 'DR 球管老化导致检查排队',
    details: {
      deviceName: 'DR 球管',
      deviceCategory: 'imaging',
      deviceModel: 'X-100',
      quantity: 2,
      unitPrice: '1234.56',
      budgetAmount: '5000.00',
      budgetSource: '2026 年设备更新专项',
      supplierName: '某医疗设备公司',
      supplierPhone: '13800138000',
      procurementMethod: 'competitive',
      comparisonCount: 3,
      comparisonSummary: '三家比价，价格最低者中选',
      justification: '设备老化导致检查排队，需增配以保障临床诊疗需求。',
      expectedBenefit: '日均检查量提升 30%',
      expectedDeliveryAt: '2026-03-01',
      contactName: '张三',
      contactPhone: '13900139000',
    },
    ...overrides,
  };
}

export interface CreatedApproval {
  readonly id: string;
  readonly version: number;
  readonly res: Awaited<ReturnType<TestHarness['app']['inject']>>;
}

export async function createAs(h: TestHarness, token: string, body: Record<string, unknown>, idem?: string): Promise<CreatedApproval> {
  const headers = authHeaders(token, idem ? { 'idempotency-key': idem } : {});
  const res = await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers, payload: body });
  expect(res.statusCode, res.body).toBe(200);
  const json = res.json() as { data: { approval: { id: string; version: number; status: string } } };
  return { id: json.data.approval.id, version: json.data.approval.version, res };
}

export function decide(h: TestHarness, token: string, id: string, body: Record<string, unknown>, idem?: string) {
  return h.app.inject({
    method: 'POST',
    url: `/api/v2/approvals/${id}/decisions`,
    headers: authHeaders(token, idem ? { 'idempotency-key': idem } : {}),
    payload: body,
  });
}

/** 审批聚合三类计数（approval_audit_logs / audit_logs / outbox_events）。 */
export async function countsFor(h: TestHarness, id: string): Promise<{ a: number; g: number; o: number }> {
  const res = await h.pool.query(
    `SELECT (SELECT count(*)::int FROM approval_audit_logs WHERE application_id = $1) AS a,
            (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS g,
            (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`,
    [id],
  );
  return res.rows[0] as { a: number; g: number; o: number };
}
