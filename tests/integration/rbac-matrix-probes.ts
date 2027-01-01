/** RBAC 矩阵集成测试探针：具体路径映射、合法形状载荷、跳过集合、请求头构造（不含破坏性/真实写入）。 */
import { ROLE_PERMISSION_SEED } from '../../server/shared/rbac.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';
import { portalConcretePath, portalPayloadFor } from './portal-matrix-probe.js';
import { incentiveConcretePath, incentivePayloadFor } from './incentive-matrix-probe.js';
import { terminalsConcretePath, terminalsPayloadFor } from './terminals-matrix-probe.js';
import { nonMedicalConcretePath, nonMedicalPayloadFor } from './non-medical-matrix-probe.js';
import { equipmentBatchConcretePath, equipmentBatchPayloadFor } from './equipment-batch-matrix-probe.js';

export const ROLE_USER: Record<string, string> = {
  admin: 'it_admin',
  auditor: 'it_auditor',
  engineer: 'it_engineer',
  viewer: 'it_viewer',
};

export const ROLE_ID: Record<string, string> = {
  admin: 'USR-T-ADMIN',
  auditor: 'USR-T-AUD',
  engineer: 'USR-T-ENG',
  viewer: 'USR-T-VIEW',
};

/** 把矩阵路径参数替换为真实存在的夹具 ID（避免 400/404 干扰鉴权判定）。 */
export function concretePath(path: string, role: string | null): string {
  if (path === '/api/v2/users/:id') return `/api/v2/users/${role ? ROLE_ID[role] : 'USR-0001'}`;
  if (path === '/api/v2/users/:id/roles') return `/api/v2/users/${role ? ROLE_ID[role] : 'USR-0001'}/roles`;
  if (path === '/api/v2/roles/:code/permissions') return '/api/v2/roles/viewer/permissions';
  if (path === '/api/v2/auth/sessions/:id') return '/api/v2/auth/sessions/SES-00000000-0000-0000-0000-000000000000';
  // 医械入库批次（P6）：具体前缀优先于设备台账通用 :id
  const batchPath = equipmentBatchConcretePath(path);
  if (batchPath) return batchPath;
  // 设备台账（S3-a）：具体前缀优先，避免通用 :id 误伤
  if (path.startsWith('/api/v2/equipment/:id') || path.startsWith('/equipment/:id')) {
    return path
      .replace('/api/v2/equipment/:id', '/api/v2/equipment/EQ-00000000000000000000')
      .replace('/equipment/:id', '/equipment/EQ-00000000000000000000');
  }
  // 基础档案（S3-a）
  if (path === '/api/v2/master-data/departments/:id') return '/api/v2/master-data/departments/DEP-00000000000000000000';
  if (path === '/api/v2/master-data/staff/:id') return '/api/v2/master-data/staff/STF-00000000000000000000';
  if (path === '/api/v2/master-data/suppliers/:id') return '/api/v2/master-data/suppliers/SUP-00000000000000000000';
  if (path === '/api/v2/master-data/dictionaries/:category/:code') return '/api/v2/master-data/dictionaries/device_category/imaging';
  if (path === '/api/v2/master-data/asset-categories/:id') return '/api/v2/master-data/asset-categories/imaging';
  if (path.startsWith('/master-data/:tab')) {
    return path
      .replace(':tab', 'departments')
      .replace(':id', 'DEP-00000000000000000000');
  }
  // 通知公告（S3-d）：合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  if (path.startsWith('/api/v2/notices/:id') || path.startsWith('/notices/:id')) {
    return path
      .replace('/api/v2/notices/:id', '/api/v2/notices/NT-00000000000000000000')
      .replace('/notices/:id', '/notices/NT-00000000000000000000');
  }
  // 工单（S3-b）：合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  if (path.startsWith('/api/v2/workorders/:id') || path.startsWith('/workorders/:id')) {
    return path
      .replace('/api/v2/workorders/:id', '/api/v2/workorders/WO-00000000000000000000')
      .replace('/workorders/:id', '/workorders/WO-00000000000000000000');
  }
  // 移动巡检 + 风险待办（S5-a）：合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  if (path.startsWith('/api/v2/inspections/plans/:id') || path.startsWith('/inspections/plans/:id')) {
    return path
      .replace('/api/v2/inspections/plans/:id', '/api/v2/inspections/plans/IP-00000000000000000000')
      .replace('/inspections/plans/:id', '/inspections/plans/IP-00000000000000000000');
  }
  if (path.startsWith('/api/v2/inspections/tasks/:id') || path.startsWith('/inspections/tasks/:id')) {
    return path
      .replace('/api/v2/inspections/tasks/:id', '/api/v2/inspections/tasks/IT-00000000000000000000')
      .replace('/inspections/tasks/:id', '/inspections/tasks/IT-00000000000000000000');
  }
  if (path.startsWith('/api/v2/inspection-risks/:id') || path.startsWith('/inspection-risks/:id')) {
    return path
      .replace('/api/v2/inspection-risks/:id', '/api/v2/inspection-risks/IR-00000000000000000000')
      .replace('/inspection-risks/:id', '/inspection-risks/IR-00000000000000000000');
  }
  // 财务（S5-b）：合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  if (path.startsWith('/api/v2/finance/contracts/:id') || path.startsWith('/finance/contracts/:id')) {
    return path
      .replace('/api/v2/finance/contracts/:id', '/api/v2/finance/contracts/CT-00000000000000000000')
      .replace('/finance/contracts/:id', '/finance/contracts/CT-00000000000000000000');
  }
  if (path.startsWith('/api/v2/finance/invoices/:id') || path.startsWith('/finance/invoices/:id')) {
    return path
      .replace('/api/v2/finance/invoices/:id', '/api/v2/finance/invoices/INV-00000000000000000000')
      .replace('/finance/invoices/:id', '/finance/invoices/INV-00000000000000000000');
  }
  if (path.startsWith('/api/v2/finance/budgets/:id') || path.startsWith('/finance/budgets/:id')) {
    return path
      .replace('/api/v2/finance/budgets/:id', '/api/v2/finance/budgets/BDG-00000000000000000000')
      .replace('/finance/budgets/:id', '/finance/budgets/BDG-00000000000000000000');
  }
  if (path.startsWith('/api/v2/finance/fixed-assets/:id') || path.startsWith('/finance/fixed-assets/:id')) {
    return path
      .replace('/api/v2/finance/fixed-assets/:id', '/api/v2/finance/fixed-assets/FA-00000000000000000000')
      .replace('/finance/fixed-assets/:id', '/finance/fixed-assets/FA-00000000000000000000');
  }
  if (path.startsWith('/api/v2/finance/depreciation/:id')) {
    return path.replace('/api/v2/finance/depreciation/:id', '/api/v2/finance/depreciation/DPR-00000000000000000000');
  }
  // 通用附件（S3-e）：具体前缀优先，避免通用 :id 误伤（鉴权先于业务 404）
  if (path.startsWith('/api/v2/attachments/:id')) {
    return path.replace('/api/v2/attachments/:id', '/api/v2/attachments/ATT-00000000000000000000');
  }
  // 门户与供应商协同（S5 P1 portal）：合法格式但不存在于库中的 ID（鉴权先于业务 404；供应商自助未绑定/无权限也先过鉴权）
  const portalPath = portalConcretePath(path);
  if (portalPath) return portalPath;
  // 报修积分（S5 P1 repair-incentive）：合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  const incentivePath = incentiveConcretePath(path);
  if (incentivePath) return incentivePath;
  // 终端台账（P4 terminal-devices-ledger）：合法格式但不存在于库中的 ID（鉴权先于业务 404/422）
  const terminalsPath = terminalsConcretePath(path);
  if (terminalsPath) return terminalsPath;
  // 非医设备台账（P3）：合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  const nmePath = nonMedicalConcretePath(path);
  if (nmePath) return nmePath;
  // 审批（S2-b）：路径参数使用合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  return path
    .replace(':attachmentId', 'ATT-00000000000000000000')
    .replace(':id', 'APR-00000000000000000000');
}

export function payloadFor(method: string, path: string, role: string | null): unknown {
  if (method !== 'POST' && method !== 'PUT') return undefined;
  if (path === '/api/v2/auth/login') return { username: ROLE_USER[role ?? 'viewer'], password: 'Test#Passw0rd!2026' };
  if (path === '/api/v2/auth/change-password') return { currentPassword: 'Wrong#Passw0rd!2026', newPassword: 'Other#Passw0rd!2026' };
  if (path === '/api/v2/users/:id/roles') return { roles: [role ?? 'viewer'] };
  if (path === '/api/v2/roles/:code/permissions') return { permissions: [...ROLE_PERMISSION_SEED.viewer] };
  // 设备台账（S3-a）：合法但不存在的业务载荷（鉴权先于业务 404/400；不产生写入）
  if (path === '/api/v2/equipment') {
    return {
      assetCode: `PROBE-${role ?? 'anon'}`,
      name: '权限矩阵探针设备',
      categoryId: 'imaging',
      status: 'in_stock',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/equipment/:id') {
    return { expectedVersion: 1, name: '权限矩阵探针设备', status: 'in_stock', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  // 医械入库批次（P6）：合法形状探针载荷；ID 不存在 → 404/422，不写库
  const batchPayload = equipmentBatchPayloadFor(path, role);
  if (batchPayload) return batchPayload;
  // 基础档案（S3-a）：API 与 SSR 表单均给合法形状的探针载荷
  if (path === '/api/v2/master-data/departments' || path === '/master-data/:tab') {
    return { code: `MD-${role ?? 'anon'}`, name: '权限矩阵探针科室', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/staff') {
    return { employeeNo: `E-${role ?? 'anon'}`, name: '权限矩阵探针人员', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/suppliers') {
    return { code: `S-${role ?? 'anon'}`, name: '权限矩阵探针供应商', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/dictionaries') {
    return { category: 'probe', code: `c_${role ?? 'anon'}`, label: '探针字典项', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/asset-categories') {
    return { id: `probe_${role ?? 'anon'}`, name: '探针分类', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/departments/:id' || path === '/api/v2/master-data/staff/:id' || path === '/api/v2/master-data/suppliers/:id' || path === '/api/v2/master-data/asset-categories/:id' || path === '/api/v2/master-data/dictionaries/:category/:code' || path === '/master-data/:tab/:id') {
    return { expectedVersion: 1, name: '探针更新', isActive: true, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/master-data/:tab/:id/deactivate') {
    return { expectedVersion: 1, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  // 审批（S2-b）：合法但不存在的业务载荷 → service 返回 404/400（<500），不产生数据写入
  if (path === '/api/v2/approvals' || path === '/approvals') {
    return {
      title: '权限矩阵探针申请',
      department: '影像科',
      urgency: 'normal',
      summary: '',
      deviceName: '探针设备',
      deviceCategory: 'imaging',
      deviceModel: '',
      quantity: 1,
      unitPrice: '100.00',
      budgetAmount: '100.00',
      budgetSource: '测试预算',
      supplierName: '探针供应商',
      supplierPhone: '',
      procurementMethod: 'competitive',
      comparisonCount: 1,
      comparisonSummary: '',
      justification: '',
      expectedBenefit: '',
      expectedDeliveryAt: '',
      contactName: '',
      contactPhone: '',
      submit: false,
      intent: 'draft',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/approvals/:id' || path === '/approvals/:id') {
    return {
      expectedVersion: 1,
      title: '权限矩阵探针申请',
      department: '影像科',
      urgency: 'normal',
      summary: '',
      deviceName: '探针设备',
      deviceCategory: 'imaging',
      deviceModel: '',
      quantity: 1,
      unitPrice: '100.00',
      budgetAmount: '100.00',
      budgetSource: '测试预算',
      supplierName: '探针供应商',
      supplierPhone: '',
      procurementMethod: 'competitive',
      comparisonCount: 1,
      comparisonSummary: '',
      justification: '',
      expectedBenefit: '',
      expectedDeliveryAt: '',
      contactName: '',
      contactPhone: '',
      intent: 'draft',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/approvals/:id/decisions' || path === '/approvals/:id/decisions') {
    return { action: 'approve', comment: '同意', expectedVersion: 1, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/approvals/:id/submit' || path === '/api/v2/approvals/:id/archive' || path === '/approvals/:id/submit' || path === '/approvals/:id/archive') {
    return { expectedVersion: 1, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/approvals/:id/attachments') {
    return { category: 'site_photo', fileName: 'probe.png', contentType: 'image/png', sizeBytes: 1024, objectKey: `probe/${role ?? 'anon'}.png` };
  }
  // 工单（S3-b）：合法形状探针载荷；不存在 ID + 合法字段，不产生写入
  if (path === '/api/v2/workorders' || path === '/workorders') {
    return {
      equipmentId: 'EQ-00000000000000000000',
      department: '影像科',
      contactPhone: '13800000000',
      title: '权限矩阵探针报修',
      description: '权限矩阵探针报修描述',
      priority: 'normal',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/workorders/:id' || path === '/workorders/:id') {
    return {
      expectedVersion: 1,
      equipmentId: 'EQ-00000000000000000000',
      department: '影像科',
      contactPhone: '13800000000',
      title: '权限矩阵探针报修',
      description: '权限矩阵探针报修描述',
      priority: 'normal',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/workorders/:id/dispatch' || path === '/workorders/:id/dispatch') {
    return { expectedVersion: 1, assignedTo: 'USR-T-ENG', dispatchNote: '探针派工', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/workorders/:id/accept' || path === '/api/v2/workorders/:id/arrive' || path === '/api/v2/workorders/:id/close' || path === '/workorders/:id/accept' || path === '/workorders/:id/arrive' || path === '/workorders/:id/close') {
    return { expectedVersion: 1, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/workorders/:id/complete' || path === '/workorders/:id/complete') {
    return { expectedVersion: 1, completionNote: '探针完工', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/workorders/:id/clinical-accept' || path === '/workorders/:id/clinical-accept') {
    return { expectedVersion: 1, clinicalNote: '探针验收', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/workorders/:id/cancel' || path === '/workorders/:id/cancel') {
    return { expectedVersion: 1, cancelReason: '探针取消', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  // 移动巡检 + 风险待办（S5-a）：合法形状探针载荷（不存在 ID + 合法字段 → 404/422，<500，不写库）
  if (path === '/api/v2/inspections/plans' || path === '/inspections/plans') {
    return { name: '权限矩阵探针巡检计划', equipmentId: 'EQ-00000000000000000000', frequency: 'monthly', items: [{ label: '探针巡检项', requiredItem: true }], _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/inspections/plans/:id' || path === '/inspections/plans/:id') {
    return { expectedVersion: 1, name: '权限矩阵探针巡检计划', equipmentId: 'EQ-00000000000000000000', frequency: 'monthly', items: [{ label: '探针巡检项', requiredItem: true }], _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/inspections/plans/:id/status' || path === '/inspections/plans/:id/status') {
    return { expectedVersion: 1, status: 'inactive', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/inspections/tasks' || path === '/inspections/tasks') {
    return { equipmentId: 'EQ-00000000000000000000', assigneeId: 'USR-T-ENG', title: '权限矩阵探针巡检任务', dueAt: '2026-12-31T18:00:00+08:00', items: [{ label: '探针巡检项', requiredItem: true }], _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/inspections/tasks/:id/start' || path === '/inspections/tasks/:id/start' || path === '/api/v2/inspections/tasks/:id/cancel' || path === '/inspections/tasks/:id/cancel') {
    return { expectedVersion: 1, cancelReason: '探针取消', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/inspections/tasks/:id/complete' || path === '/inspections/tasks/:id/complete') {
    return { expectedVersion: 1, summary: '探针完成', items: [{ seq: 1, result: 'ok', note: '' }], _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/inspection-risks' || path === '/inspection-risks') {
    return { equipmentId: 'EQ-00000000000000000000', title: '权限矩阵探针风险', description: '探针风险描述', severity: 'medium', assigneeId: 'USR-T-ENG', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/inspection-risks/:id/start' || path === '/inspection-risks/:id/start' || path === '/api/v2/inspection-risks/:id/verify' || path === '/inspection-risks/:id/verify' || path === '/api/v2/inspection-risks/:id/close' || path === '/inspection-risks/:id/close') {
    return { expectedVersion: 1, note: '探针处理说明', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/inspection-risks/:id/rectify' || path === '/inspection-risks/:id/rectify') {
    return { expectedVersion: 1, rectificationNote: '探针整改说明', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  // ---- 财务（S5-b）：合法形状探针载荷（不存在 ID + 合法字段 → 404/422，<500，不写库） ----
  if (path === '/api/v2/finance/contracts' || path === '/finance/contracts') {
    return { code: `CTP${role ?? 'anon'}`, name: '权限矩阵探针合同', contractType: 'equipment_procurement', counterparty: '探针相对方', amount: '1000.00', startDate: '2027-01-01', endDate: '2027-12-31', status: 'active', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/contracts/:id' || path === '/finance/contracts/:id') {
    return { expectedVersion: 1, code: `CTP${role ?? 'anon'}`, name: '权限矩阵探针合同', contractType: 'equipment_procurement', counterparty: '探针相对方', amount: '1000.00', startDate: '2027-01-01', endDate: '2027-12-31', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/contracts/:id/status' || path === '/finance/contracts/:id/status') {
    return { action: 'archive', expectedVersion: 1, comment: '探针', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/contracts/:id/changes' || path === '/finance/contracts/:id/changes') {
    return { changeType: 'amount', changeDate: '2027-03-01', amountDelta: '100.00', reason: '探针变更', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/invoices' || path === '/finance/invoices') {
    return { direction: 'issued', invoiceNo: `INV-PROBE-${role ?? 'anon'}`, title: '探针发票', amountExclTax: '100.00', taxRate: '13', issueDate: '2027-01-10', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/invoices/:id' || path === '/finance/invoices/:id') {
    return { expectedVersion: 1, direction: 'issued', invoiceNo: `INV-PROBE-${role ?? 'anon'}`, title: '探针发票', amountExclTax: '100.00', taxRate: '13', issueDate: '2027-01-10', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/invoices/:id/status' || path === '/finance/invoices/:id/status') {
    return { action: 'verify', expectedVersion: 1, comment: '探针', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/budgets' || path === '/finance/budgets') {
    return { code: `BDGP${role ?? 'anon'}`, name: '权限矩阵探针预算', year: 2027, category: 'equipment', amount: '1000.00', status: 'draft', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/budgets/:id' || path === '/finance/budgets/:id') {
    return { expectedVersion: 1, code: `BDGP${role ?? 'anon'}`, name: '权限矩阵探针预算', year: 2027, category: 'equipment', amount: '1000.00', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/budgets/:id/status' || path === '/finance/budgets/:id/status') {
    return { action: 'approve', expectedVersion: 1, comment: '探针', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/budgets/:id/executions' || path === '/finance/budgets/:id/executions') {
    return { amount: '100.00', expectedVersion: 1, note: '探针执行', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/fixed-assets' || path === '/finance/fixed-assets') {
    return { cardNo: `FAP-${role ?? 'anon'}`, name: '权限矩阵探针资产', category: 'medical_equipment', originalValue: '10000.00', residualRate: '5', usefulLifeYears: 5, depreciationMethod: 'straight_line', startDate: '2027-01-01', status: 'in_use', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/fixed-assets/:id' || path === '/finance/fixed-assets/:id') {
    return { expectedVersion: 1, cardNo: `FAP-${role ?? 'anon'}`, name: '权限矩阵探针资产', category: 'medical_equipment', originalValue: '10000.00', residualRate: '5', usefulLifeYears: 5, depreciationMethod: 'straight_line', startDate: '2027-01-01', status: 'in_use', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/finance/depreciation' || path === '/finance/depreciation') {
    return { assetId: 'FA-00000000000000000000', period: '2027-01', note: '探针计提', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  // 通用附件（S3-e）：不支持的 MIME 探针 → 415（<500），不写库、不依赖存储配置
  if (path === '/api/v2/attachments') {
    return { filename: 'probe.txt', contentType: 'text/plain', sizeBytes: 16, ownerType: 'general' };
  }
  // 门户与供应商协同（S5 P1 portal）：合法形状探针载荷（鉴权先于业务 400/404；不写库）
  const portalPayload = portalPayloadFor(path, role);
  if (portalPayload) return portalPayload;
  // 报修积分（S5 P1 repair-incentive）：合法形状探针载荷（鉴权先于业务 400/404；不写库）
  const incentivePayload = incentivePayloadFor(path, role);
  if (incentivePayload) return incentivePayload;
  // 终端台账（P4 terminal-devices-ledger）：合法形状探针载荷（不存在 ID / 非法外键 → 404/422，<500，不写库）
  const terminalsPayload = terminalsPayloadFor(method, path, role);
  if (terminalsPayload) return terminalsPayload;
  // 非医设备台账（P3）：合法形状探针载荷（鉴权先于业务 400/404/422；不写库）
  const nmePayload = nonMedicalPayloadFor(path, role);
  if (nmePayload) return nmePayload;
  return {};
}

/** 破坏性/改变登录态或表单类路由：矩阵 allow 循环跳过，由 auth 集成测试逐项验证。 */
export const SKIP_ALLOW = new Set([
  'POST /api/v2/auth/logout',
  'POST /api/v2/auth/change-password',
  'POST /api/v2/auth/rotate',
  'DELETE /api/v2/auth/sessions/:id',
  'POST /logout',
  'POST /login',
  'POST /change-password',
]);

export function headersFor(method: string, path: string, token: string | null): Record<string, string> {
  const base: Record<string, string> = {};
  if (token) base.cookie = `${SESSION_COOKIE}=${token}`;
  if (method !== 'GET') {
    if (path === '/login' || path === '/change-password' || (path.startsWith('/equipment/intake-batches') && !path.startsWith('/api/'))) {
      base['content-type'] = 'application/x-www-form-urlencoded';
    }
    base['x-requested-with'] = 'XMLHttpRequest';
    base.origin = 'http://localhost:80';
  }
  return base;
}

