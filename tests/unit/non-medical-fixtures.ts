/**
 * non-medical-equipment 单测共享夹具：行数据、视图选项与固定时间。不访问 DB / 网络。
 */
import type { EquipmentHistoryRow, EquipmentRow } from '../../server/modules/non-medical-equipment/repository.js';
import type { BatchRow } from '../../server/modules/non-medical-equipment/repository-batches.js';
import type { ChangeRow, InventoryItemRow, InventoryRow } from '../../server/modules/non-medical-equipment/repository-ledger.js';
import type { NmeOptionsInput } from '../../server/modules/non-medical-equipment/page-model.js';
export const NOW = new Date('2026-01-02T03:04:05Z');
export const PURCHASED = new Date('2025-06-01T00:00:00Z');
export const DEP = 'DEP-ABCDEF123456';
export const DEP2 = 'DEP-ZYXWVU987654';
export const SUP = 'SUP-ABCDEF123456';
export const STF = 'STF-ABCDEF123456';
export const BATCH = 'NEB-ABCDEF123456';
export const EQ = 'NME-ABCDEF123456';

export const EQ_ROW: EquipmentRow = {
  id: EQ,
  asset_code: 'NME-HVAC-001',
  name: '中央空调主机',
  category_id: 'nm_hvac',
  category_name: '空调通风',
  department_id: DEP,
  department_name: '后勤保障科',
  supplier_id: SUP,
  supplier_name: '某机电设备公司',
  responsible_staff_id: STF,
  responsible_staff_name: '王五',
  model: 'HV-200',
  serial_no: 'SN-001',
  manufacturer: '某厂家',
  status: 'in_use',
  location: '门诊楼 B1',
  purchase_amount: '56000.50',
  purchased_at: PURCHASED,
  warranty_until: new Date('2027-06-01T00:00:00Z'),
  intake_batch_id: BATCH,
  intake_batch_no: 'NEB-2027-001',
  remark: '首批入库',
  version: 3,
  created_at: NOW,
  updated_at: NOW,
};

export const HISTORY_ROW: EquipmentHistoryRow = {
  id: '1',
  non_medical_equipment_id: EQ,
  equipment_version: 1,
  action: 'create',
  from_status: null,
  to_status: 'in_stock',
  operator_id: 'USR-T-ENG',
  operator_name: 'it_engineer',
  comment: '入库',
  decided_at: NOW,
  created_at: NOW,
  updated_at: NOW,
};

export const BATCH_ROW: BatchRow = {
  id: BATCH,
  batch_no: 'NEB-2027-001',
  supplier_id: SUP,
  supplier_name: '某机电设备公司',
  department_id: DEP,
  department_name: '后勤保障科',
  intake_date: '2027-01-05',
  item_count: 2,
  total_amount: '108000.00',
  status: 'draft',
  remark: '验收批次',
  created_by: 'USR-T-ENG',
  created_by_name: 'it_engineer',
  version: 1,
  created_at: NOW,
  updated_at: NOW,
};

export const CHANGE_ROW: ChangeRow = {
  id: 'NEC-ABCDEF123456',
  equipment_id: EQ,
  equipment_asset_code: 'NME-HVAC-001',
  equipment_name: '中央空调主机',
  change_type: 'transfer',
  from_department_id: DEP,
  from_department_name: '后勤保障科',
  to_department_id: DEP2,
  to_department_name: '设备科',
  from_staff_id: STF,
  from_staff_name: '王五',
  to_staff_id: null,
  to_staff_name: null,
  reason: '科室调整',
  status: 'pending',
  requested_by: 'USR-T-ENG',
  requested_by_name: 'it_engineer',
  decided_by: null,
  decided_by_name: null,
  decided_at: null,
  decision_comment: '',
  version: 1,
  created_at: NOW,
  updated_at: NOW,
};

export const INV_ROW: InventoryRow = {
  id: 'NEI-ABCDEF123456',
  title: '2027 一季度非医设备盘点',
  department_id: DEP,
  department_name: '后勤保障科',
  status: 'in_progress',
  started_by: 'USR-T-ENG',
  started_by_name: 'it_engineer',
  completed_by: null,
  completed_by_name: null,
  completed_at: null,
  remark: '',
  item_count: '3',
  pending_count: '1',
  matched_count: '1',
  mismatch_count: '1',
  missing_count: '0',
  surplus_count: '0',
  version: 2,
  created_at: NOW,
  updated_at: NOW,
};

export const ITEM_ROW: InventoryItemRow = {
  id: '7',
  inventory_id: 'NEI-ABCDEF123456',
  equipment_id: EQ,
  equipment_asset_code: 'NME-HVAC-001',
  equipment_name: '中央空调主机',
  expected_department_id: DEP,
  expected_department_name: '后勤保障科',
  actual_location: '门诊楼 B1',
  result: 'mismatch',
  checked_by: 'USR-T-ENG',
  checked_by_name: 'it_engineer',
  checked_at: NOW,
  remark: '位置已变',
};

export const OPTIONS: NmeOptionsInput = {
  categories: [{ id: 'nm_hvac', name: '空调通风' }],
  departments: [{ id: DEP, name: '后勤保障科' }],
  suppliers: [{ id: SUP, name: '某机电设备公司' }],
  staff: [{ id: STF, name: '王五' }],
  equipment: [{ id: EQ, name: 'NME-HVAC-001 · 中央空调主机' }],
  batches: [{ id: BATCH, name: 'NEB-2027-001 · draft' }],
};
