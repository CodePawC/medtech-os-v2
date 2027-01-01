/** terminals 集成测试共享夹具：harness + 四个角色会话 + 基础档案（科室/供应商/员工）+ 请求体工厂。 */
import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

export interface DeviceItem {
  id: string;
  assetCode: string;
  name: string;
  categoryId: string;
  categoryName: string;
  departmentId: string | null;
  departmentName: string | null;
  supplierName: string | null;
  responsibleStaffId: string | null;
  responsibleStaffName: string | null;
  deviceType: string;
  deviceTypeLabel: string;
  hostname: string;
  ipAddress: string;
  macAddress: string;
  status: string;
  statusLabel: string;
  purchaseAmount: string | null;
  purchasedAt: string | null;
  warrantyUntil: string | null;
  intakeBatchId: string | null;
  intakeBatchNo: string | null;
  version: number;
}

export interface TerminalsFixture {
  readonly h: TestHarness;
  readonly admin: string;
  readonly auditor: string;
  readonly engineer: string;
  readonly viewer: string;
  readonly depId: string;
  readonly dep2Id: string;
  readonly supId: string;
  readonly staffId: string;
  readonly staff2Id: string;
  assetCode(prefix?: string): string;
  createBody(overrides?: Record<string, unknown>): Record<string, unknown>;
  updateBody(item: DeviceItem, overrides?: Record<string, unknown>): Record<string, unknown>;
  createDevice(token: string, body?: Record<string, unknown>, idem?: string): Promise<{ statusCode: number; headers: Record<string, unknown>; body: string; json(): unknown }>;
  createDeviceOk(token: string, body?: Record<string, unknown>): Promise<DeviceItem>;
  getDevice(id: string): Promise<DeviceItem>;
}

export async function setupTerminalsFixture(): Promise<TerminalsFixture> {
  const h = await createHarness();
  const admin = await login(h.app, 'it_admin');
  const auditor = await login(h.app, 'it_auditor');
  const engineer = await login(h.app, 'it_engineer');
  const viewer = await login(h.app, 'it_viewer');
  const suffix = Date.now().toString(36).toUpperCase();
  const post = async (url: string, payload: Record<string, unknown>): Promise<string> => {
    const res = await h.app.inject({ method: 'POST', url, headers: authHeaders(admin), payload });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: { item: { id: string } } }).data.item.id;
  };
  const depId = await post('/api/v2/master-data/departments', { code: `TMD${suffix}`, name: '终端测试科室' });
  const dep2Id = await post('/api/v2/master-data/departments', { code: `TMD2${suffix}`, name: '终端测试目标科室' });
  const supId = await post('/api/v2/master-data/suppliers', { code: `TMS${suffix}`, name: '终端测试供应商' });
  const staffId = await post('/api/v2/master-data/staff', { employeeNo: `TME${suffix}`, name: '终端责任人', departmentId: depId });
  const staff2Id = await post('/api/v2/master-data/staff', { employeeNo: `TMF${suffix}`, name: '终端新责任人', departmentId: dep2Id });

  let seq = 0;
  const assetCode = (prefix = 'TRM'): string => {
    seq += 1;
    return `${prefix}-${Date.now().toString(36)}-${seq}`.toUpperCase();
  };

  const createBody = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    assetCode: assetCode(),
    name: '影像科工作站',
    categoryId: 'term_desktop',
    departmentId: depId,
    supplierId: supId,
    responsibleStaffId: staffId,
    deviceType: 'desktop',
    hostname: 'WS-001',
    ipAddress: '192.168.1.10',
    macAddress: '00:1a:2b:3c:4d:5e',
    osName: 'Windows 11',
    spec: 'i7/16G/512G',
    model: 'OptiPlex 7010',
    serialNo: 'SN-PC-001',
    manufacturer: 'Dell',
    status: 'in_stock',
    location: '影像科 1 室',
    purchaseAmount: '5200.00',
    purchasedAt: '2025-06-01',
    warrantyUntil: '2028-06-01',
    remark: '首次入库',
    ...overrides,
  });

  const updateBody = (item: DeviceItem, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    expectedVersion: item.version,
    name: item.name,
    categoryId: item.categoryId,
    departmentId: depId,
    supplierId: supId,
    responsibleStaffId: staffId,
    deviceType: item.deviceType,
    hostname: item.hostname,
    ipAddress: item.ipAddress,
    macAddress: item.macAddress,
    osName: 'Windows 11',
    spec: 'i7/16G/512G',
    model: 'OptiPlex 7010',
    serialNo: 'SN-PC-001',
    manufacturer: 'Dell',
    status: item.status,
    location: '影像科 1 室',
    purchaseAmount: '5200.00',
    purchasedAt: '2025-06-01',
    warrantyUntil: '2028-06-01',
    remark: '首次入库',
    comment: '',
    ...overrides,
  });

  const createDevice = (token: string, body: Record<string, unknown> = createBody(), idem?: string) =>
    h.app.inject({
      method: 'POST',
      url: '/api/v2/terminals',
      headers: authHeaders(token, idem ? { 'idempotency-key': idem } : {}),
      payload: body,
    });

  const createDeviceOk = async (token: string, body: Record<string, unknown> = createBody()): Promise<DeviceItem> => {
    const res = await createDevice(token, body);
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: { item: DeviceItem } }).data.item;
  };

  const getDevice = async (id: string): Promise<DeviceItem> => {
    const res = await h.app.inject({ method: 'GET', url: `/api/v2/terminals/${id}`, headers: sessionCookie(viewer) });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: { item: DeviceItem } }).data.item;
  };

  return {
    h,
    admin,
    auditor,
    engineer,
    viewer,
    depId,
    dep2Id,
    supId,
    staffId,
    staff2Id,
    assetCode,
    createBody,
    updateBody,
    createDevice,
    createDeviceOk,
    getDevice,
  };
}
