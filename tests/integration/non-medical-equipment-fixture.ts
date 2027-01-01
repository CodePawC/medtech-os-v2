/**
 * non-medical-equipment 集成测试共享夹具：测试账号、基础档案（科室/供应商/员工/分类）、
 * 请求辅助与直接 SQL 查询（仅验证审计/outbox/履历/幂等落库结果）。
 */
import { expect } from 'vitest';
import { authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import type pg from 'pg';

export interface NmeTestContext {
  readonly h: TestHarness;
  readonly admin: string;
  readonly auditor: string;
  readonly engineer: string;
  readonly viewer: string;
  readonly depId: string;
  readonly depId2: string;
  readonly supId: string;
  readonly staffId: string;
  readonly staffId2: string;
}

export const API_BASE = '/api/v2/non-medical-equipment';

let seq = 0;
export function nextCode(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`.toUpperCase();
}

export async function setupMasterData(
  h: TestHarness,
  tokens: { admin: string; auditor: string; engineer: string; viewer: string },
): Promise<NmeTestContext> {
  const mkDep = async (name: string): Promise<string> => {
    const res = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/departments', headers: authHeaders(tokens.admin), payload: { code: nextCode('NMD'), name } });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: { item: { id: string } } }).data.item.id;
  };
  const depId = await mkDep('非医测试科室A');
  const depId2 = await mkDep('非医测试科室B');
  const sup = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/suppliers', headers: authHeaders(tokens.admin), payload: { code: nextCode('NMS'), name: '非医测试供应商' } });
  expect(sup.statusCode, sup.body).toBe(200);
  const supId = (sup.json() as { data: { item: { id: string } } }).data.item.id;
  const mkStaff = async (name: string): Promise<string> => {
    const res = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/staff', headers: authHeaders(tokens.admin), payload: { employeeNo: nextCode('NME'), name, departmentId: depId } });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: { item: { id: string } } }).data.item.id;
  };
  const staffId = await mkStaff('非医责任人甲');
  const staffId2 = await mkStaff('非医责任人乙');
  return { h, ...tokens, depId, depId2, supId, staffId, staffId2 };
}

export function createEquipmentBody(ctx: NmeTestContext, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    assetCode: nextCode('NME'),
    name: '中央空调主机',
    categoryId: 'nm_hvac',
    departmentId: ctx.depId,
    supplierId: ctx.supId,
    responsibleStaffId: ctx.staffId,
    model: 'HV-200',
    serialNo: 'SN-001',
    manufacturer: '某机电厂家',
    status: 'in_stock',
    location: '门诊楼 B1',
    purchaseAmount: '56000.50',
    purchasedAt: '2025-06-01',
    warrantyUntil: '2027-06-01',
    remark: '首次入库',
    ...overrides,
  };
}

export function updateEquipmentBody(item: { version: number; name: string; categoryId: string; status: string }, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    expectedVersion: item.version,
    name: item.name,
    categoryId: item.categoryId,
    status: item.status,
    model: 'HV-200',
    serialNo: 'SN-001',
    manufacturer: '某机电厂家',
    location: '门诊楼 B1',
    purchaseAmount: '56000.50',
    purchasedAt: '2025-06-01',
    warrantyUntil: '2027-06-01',
    remark: '首次入库',
    ...overrides,
  };
}

export interface EquipmentItem {
  id: string;
  assetCode: string;
  name: string;
  categoryId: string;
  categoryName: string;
  departmentId: string | null;
  departmentName: string | null;
  supplierId: string | null;
  supplierName: string | null;
  responsibleStaffId: string | null;
  responsibleStaffName: string | null;
  model: string;
  serialNo: string;
  manufacturer: string;
  status: string;
  statusLabel: string;
  location: string;
  purchaseAmount: string | null;
  purchasedAt: string | null;
  warrantyUntil: string | null;
  intakeBatchId: string | null;
  intakeBatchNo: string | null;
  remark: string;
  version: number;
}

export interface BatchItem {
  id: string;
  batchNo: string;
  supplierId: string | null;
  supplierName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  intakeDate: string;
  itemCount: number;
  totalAmount: string;
  status: string;
  statusLabel: string;
  remark: string;
  createdBy: string;
  createdByName: string | null;
  version: number;
}

export interface ChangeItem {
  id: string;
  equipmentId: string;
  equipmentAssetCode: string;
  equipmentName: string;
  changeType: string;
  changeTypeLabel: string;
  fromDepartmentId: string | null;
  fromDepartmentName: string | null;
  toDepartmentId: string | null;
  toDepartmentName: string | null;
  fromStaffId: string | null;
  fromStaffName: string | null;
  toStaffId: string | null;
  toStaffName: string | null;
  reason: string;
  status: string;
  statusLabel: string;
  requestedBy: string;
  requestedByName: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionComment: string;
  version: number;
}

export interface InventoryItem {
  id: string;
  title: string;
  departmentId: string | null;
  departmentName: string | null;
  status: string;
  statusLabel: string;
  startedBy: string;
  startedByName: string | null;
  completedBy: string | null;
  completedByName: string | null;
  completedAt: string | null;
  remark: string;
  itemCount: number;
  pendingCount: number;
  matchedCount: number;
  mismatchCount: number;
  missingCount: number;
  surplusCount: number;
  version: number;
}

export interface InventoryDetailItem extends InventoryItem {
  items: Array<{
    id: number;
    inventoryId: string;
    equipmentId: string;
    equipmentAssetCode: string;
    equipmentName: string;
    expectedDepartmentId: string | null;
    expectedDepartmentName: string | null;
    actualLocation: string;
    result: string;
    resultLabel: string;
    checkedBy: string | null;
    checkedByName: string | null;
    checkedAt: string | null;
    remark: string;
  }>;
}

export async function postJson(h: TestHarness, url: string, token: string, payload: unknown, idem?: string) {
  return h.app.inject({ method: 'POST', url, headers: authHeaders(token, idem ? { 'idempotency-key': idem } : {}), payload: payload as Record<string, unknown> });
}

export async function putJson(h: TestHarness, url: string, token: string, payload: unknown, idem?: string) {
  return h.app.inject({ method: 'PUT', url, headers: authHeaders(token, idem ? { 'idempotency-key': idem } : {}), payload: payload as Record<string, unknown> });
}

export async function getJson(h: TestHarness, url: string, token: string) {
  return h.app.inject({ method: 'GET', url, headers: sessionCookie(token) });
}

export async function createEquipment(ctx: NmeTestContext, overrides: Record<string, unknown> = {}, idem?: string): Promise<EquipmentItem> {
  const res = await postJson(ctx.h, API_BASE, ctx.engineer, createEquipmentBody(ctx, overrides), idem);
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { data: { item: EquipmentItem } }).data.item;
}

export async function countRows(pool: pg.Pool, sql: string, params: unknown[] = []): Promise<number> {
  const res = await pool.query<{ c: number }>(sql, params);
  return Number(res.rows[0]?.c ?? 0);
}

/** 从响应体取 data.item（测试辅助，断言失败时给出原始 body）。 */
export function itemOf<T>(res: { statusCode: number; body: string; json: () => unknown }, label = 'item'): T {
  expect(res.statusCode, `${label}: ${res.body}`).toBe(200);
  return (res.json() as { data: { item: T } }).data.item;
}

export { authHeaders, sessionCookie };
