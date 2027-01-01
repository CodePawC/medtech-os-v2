/**
 * master-data 视图模型（纯函数，无 SQL）：行 → API 视图、时间格式化、字段文案。
 * 模板只展示预计算值（蓝图 §3.6）。
 */
import type {
  CategoryRow,
  DepartmentRow,
  DictionaryRow,
  StaffRow,
  SupplierRow,
} from './repository.js';
import type {
  CategoryView,
  DepartmentView,
  DictionaryView,
  StaffView,
  SupplierView,
} from './schema.js';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 时间格式化为 Asia/Shanghai 的 YYYY-MM-DD HH:mm（无夏令时，固定 +08:00）。 */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())} ${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}`;
}

export function isActiveLabel(isActive: boolean): string {
  return isActive ? '启用' : '已停用';
}

export function toDepartmentView(r: DepartmentRow): DepartmentView {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    contactName: r.contact_name,
    contactPhone: r.contact_phone,
    description: r.description,
    sortOrder: r.sort_order,
    isActive: r.is_active,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toStaffView(r: StaffRow): StaffView {
  return {
    id: r.id,
    employeeNo: r.employee_no,
    name: r.name,
    departmentId: r.department_id,
    departmentName: r.department_name ?? null,
    title: r.title,
    phone: r.phone,
    email: r.email,
    isActive: r.is_active,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toSupplierView(r: SupplierRow): SupplierView {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    contactName: r.contact_name,
    contactPhone: r.contact_phone,
    email: r.email,
    address: r.address,
    isActive: r.is_active,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toDictionaryView(r: DictionaryRow): DictionaryView {
  return {
    category: r.category,
    code: r.code,
    label: r.label,
    sortOrder: r.sort_order,
    isActive: r.is_active,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toCategoryView(r: CategoryRow): CategoryView {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    sortOrder: r.sort_order,
    ledgerType: r.ledger_type as CategoryView['ledgerType'],
    isActive: r.is_active,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}
