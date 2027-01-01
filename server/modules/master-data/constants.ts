/**
 * master-data 模块共享常量（错误码登记在 shared/errors.ts）。
 * 五类基础档案：科室 / 人员 / 供应商 / 字典 / 资产分类（0016 由 equipment_categories 改名，ledger_type 区分医疗/非医/终端）；统一命令名参与幂等指纹。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const MASTER_ERROR_CODES = {
  MASTER_RECORD_NOT_FOUND: ERROR_CODES.MASTER_RECORD_NOT_FOUND,
} as const;

export const MASTER_RESOURCES = ['departments', 'staff', 'suppliers', 'dictionaries', 'categories'] as const;
export type MasterResource = (typeof MASTER_RESOURCES)[number];

export const MASTER_RESOURCE_LABELS: Record<MasterResource, string> = {
  departments: '科室',
  staff: '人员',
  suppliers: '供应商',
  dictionaries: '字典',
  categories: '资产分类',
};

/** 资产分类所属台账类型（asset_categories.ledger_type）。 */
export const ASSET_LEDGER_TYPES = ['medical', 'non_medical', 'terminal'] as const;
export type AssetLedgerType = (typeof ASSET_LEDGER_TYPES)[number];

export const ASSET_LEDGER_TYPE_LABELS: Record<AssetLedgerType, string> = {
  medical: '医疗设备',
  non_medical: '非医设备',
  terminal: '终端设备',
};

/** 基础档案命令名（参与幂等指纹 key 哈希前缀）。 */
export const MASTER_COMMANDS = {
  DEPARTMENT_CREATE: 'master.department.create',
  DEPARTMENT_UPDATE: 'master.department.update',
  STAFF_CREATE: 'master.staff.create',
  STAFF_UPDATE: 'master.staff.update',
  SUPPLIER_CREATE: 'master.supplier.create',
  SUPPLIER_UPDATE: 'master.supplier.update',
  DICTIONARY_CREATE: 'master.dictionary.create',
  DICTIONARY_UPDATE: 'master.dictionary.update',
  CATEGORY_CREATE: 'master.category.create',
  CATEGORY_UPDATE: 'master.category.update',
} as const;

export const MASTER_ENTITIES = {
  DEPARTMENT: 'department',
  STAFF: 'staff',
  SUPPLIER: 'supplier',
  DICTIONARY: 'dictionary',
  CATEGORY: 'equipment_category',
} as const;

/** 基础档案主键前缀（业务主键 TEXT）。 */
export const MASTER_ID_PREFIX = {
  DEPARTMENT: 'DEP-',
  STAFF: 'STF-',
  SUPPLIER: 'SUP-',
} as const;
