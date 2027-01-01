/**
 * master-data SSR 编排（页面视图模型预计算 + 表单保存/停用入口）：复用 MasterService 的读与命令写，
 * 模板只做展示循环（for/each）。从 service.ts 拆出以保持单文件 ≤400 行。
 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import { MASTER_RESOURCE_LABELS, type MasterResource } from './constants.js';
import * as repo from './repository.js';
import type { MasterService, MasterWriteOutcome, RequestCtx } from './service.js';
import {
  buildPagination,
  buildTabs,
  categoryForm,
  categoryRow,
  departmentForm,
  departmentRow,
  dictionaryForm,
  dictionaryRow,
  staffForm,
  staffRow,
  supplierForm,
  supplierRow,
  type DeptOption,
  type FormVm,
  type RowVm,
} from './page-model.js';
import {
  toCategoryView,
  toDepartmentView,
  toDictionaryView,
  toStaffView,
  toSupplierView,
} from './view-model.js';
import type {
  CategoryForm,
  CategoryView,
  DepartmentForm,
  DepartmentView,
  DictionaryForm,
  DictionaryView,
  ListMasterQuery,
  MasterPageQuery,
  StaffForm,
  StaffView,
  SupplierForm,
  SupplierView,
} from './schema.js';

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

function notFound(): AppError {
  return new AppError(ERROR_CODES.MASTER_RECORD_NOT_FOUND, HTTP_STATUS.notFound, '基础档案记录不存在');
}

export class MasterPageService {
  private readonly svc: MasterService;

  constructor(svc: MasterService) {
    this.svc = svc;
  }

  private async deptOptions(): Promise<DeptOption[]> {
    const { rows } = await repo.listDepartments(this.svc.db(), { isActive: true, limit: 100, offset: 0 });
    return rows.map((r) => ({ id: r.id, name: r.name }));
  }

  private async editFormFor(tab: MasterResource, edit: string | undefined): Promise<FormVm> {
    const key = newSsrKey();
    if (!edit) return this.createFormFor(tab, key);
    const db = this.svc.db();
    if (tab === 'departments') {
      const row = await repo.findDepartmentById(db, edit);
      return row ? departmentForm('edit', toDepartmentView(row), key) : departmentForm('create', null, key);
    }
    if (tab === 'staff') {
      const row = await repo.findStaffById(db, edit);
      return row ? staffForm('edit', toStaffView(row), await this.deptOptions(), key) : staffForm('create', null, await this.deptOptions(), key);
    }
    if (tab === 'suppliers') {
      const row = await repo.findSupplierById(db, edit);
      return row ? supplierForm('edit', toSupplierView(row), key) : supplierForm('create', null, key);
    }
    if (tab === 'dictionaries') {
      const idx = edit.indexOf(':');
      const row = idx > 0 ? await repo.findDictionary(db, edit.slice(0, idx), edit.slice(idx + 1)) : undefined;
      return row ? dictionaryForm('edit', toDictionaryView(row), key) : dictionaryForm('create', null, key);
    }
    const row = await repo.findCategoryById(db, edit);
    return row ? categoryForm('edit', toCategoryView(row), key) : categoryForm('create', null, key);
  }

  private async createFormFor(tab: MasterResource, key: string): Promise<FormVm> {
    if (tab === 'departments') return departmentForm('create', null, key);
    if (tab === 'staff') return staffForm('create', null, await this.deptOptions(), key);
    if (tab === 'suppliers') return supplierForm('create', null, key);
    if (tab === 'dictionaries') return dictionaryForm('create', null, key);
    return categoryForm('create', null, key);
  }

  private async listRowsFor(tab: MasterResource, query: MasterPageQuery): Promise<{ rows: RowVm[]; total: number }> {
    const listQuery: ListMasterQuery = { q: query.q, page: query.page, pageSize: query.pageSize };
    if (tab === 'departments') {
      const { items, total } = await this.svc.listDepartments(listQuery);
      return { rows: items.map(departmentRow), total };
    }
    if (tab === 'staff') {
      const { items, total } = await this.svc.listStaff(listQuery);
      return { rows: items.map(staffRow), total };
    }
    if (tab === 'suppliers') {
      const { items, total } = await this.svc.listSuppliers(listQuery);
      return { rows: items.map(supplierRow), total };
    }
    if (tab === 'dictionaries') {
      const { items, total } = await this.svc.listDictionaries(listQuery);
      return { rows: items.map(dictionaryRow), total };
    }
    const { items, total } = await this.svc.listCategories(listQuery);
    return { rows: items.map(categoryRow), total };
  }

  async masterPage(principal: RequestPrincipal, query: MasterPageQuery): Promise<Record<string, unknown>> {
    const tab = query.tab;
    const [{ rows, total }, form] = await Promise.all([this.listRowsFor(tab, query), this.editFormFor(tab, query.edit)]);
    return {
      tab,
      tabLabel: MASTER_RESOURCE_LABELS[tab],
      tabs: buildTabs(tab),
      rows,
      total,
      filters: { tab, q: query.q ?? '' },
      pagination: buildPagination({ tab, q: query.q, page: query.page, pageSize: query.pageSize, total }),
      form,
      canWrite: hasPermission(principal, PERMISSIONS.MASTER_WRITE),
      principalName: principal.displayName,
    };
  }

  async createFormPage(tab: MasterResource): Promise<Record<string, unknown>> {
    return { tab, tabLabel: MASTER_RESOURCE_LABELS[tab], tabs: buildTabs(tab), form: await this.createFormFor(tab, newSsrKey()) };
  }

  // ---------- SSR 表单保存（与 API 共用命令；创建/更新/停用） ----------

  async saveDepartmentForm(principal: RequestPrincipal, form: DepartmentForm, editId: string | undefined, ctx: RequestCtx): Promise<MasterWriteOutcome<DepartmentView>> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    if (editId !== undefined) {
      if (form.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.svc.updateDepartment(principal, editId, {
        expectedVersion: form.expectedVersion,
        name: form.name,
        contactName: form.contactName,
        contactPhone: form.contactPhone,
        description: form.description,
        sortOrder: form.sortOrder,
        isActive: form.isActive,
      }, c);
    }
    return this.svc.createDepartment(principal, {
      code: form.code,
      name: form.name,
      contactName: form.contactName,
      contactPhone: form.contactPhone,
      description: form.description,
      sortOrder: form.sortOrder,
    }, c);
  }

  async saveStaffForm(principal: RequestPrincipal, form: StaffForm, editId: string | undefined, ctx: RequestCtx): Promise<MasterWriteOutcome<StaffView>> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const departmentId = form.departmentId === '' ? null : form.departmentId;
    if (editId !== undefined) {
      if (form.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.svc.updateStaff(principal, editId, {
        expectedVersion: form.expectedVersion,
        name: form.name,
        departmentId,
        title: form.title,
        phone: form.phone,
        email: form.email,
        isActive: form.isActive,
      }, c);
    }
    return this.svc.createStaff(principal, {
      employeeNo: form.employeeNo,
      name: form.name,
      departmentId,
      title: form.title,
      phone: form.phone,
      email: form.email,
    }, c);
  }

  async saveSupplierForm(principal: RequestPrincipal, form: SupplierForm, editId: string | undefined, ctx: RequestCtx): Promise<MasterWriteOutcome<SupplierView>> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    if (editId !== undefined) {
      if (form.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.svc.updateSupplier(principal, editId, {
        expectedVersion: form.expectedVersion,
        name: form.name,
        contactName: form.contactName,
        contactPhone: form.contactPhone,
        email: form.email,
        address: form.address,
        isActive: form.isActive,
      }, c);
    }
    return this.svc.createSupplier(principal, {
      code: form.code,
      name: form.name,
      contactName: form.contactName,
      contactPhone: form.contactPhone,
      email: form.email,
      address: form.address,
    }, c);
  }

  async saveDictionaryForm(principal: RequestPrincipal, form: DictionaryForm, editKey: string | undefined, ctx: RequestCtx): Promise<MasterWriteOutcome<DictionaryView>> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    if (editKey !== undefined) {
      const idx = editKey.indexOf(':');
      if (idx <= 0) throw badRequest('字典键格式不正确');
      if (form.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.svc.updateDictionary(principal, editKey.slice(0, idx), editKey.slice(idx + 1), {
        expectedVersion: form.expectedVersion,
        label: form.label,
        sortOrder: form.sortOrder,
        isActive: form.isActive,
      }, c);
    }
    return this.svc.createDictionary(principal, {
      category: form.category,
      code: form.code,
      label: form.label,
      sortOrder: form.sortOrder,
    }, c);
  }

  async saveCategoryForm(principal: RequestPrincipal, form: CategoryForm, editId: string | undefined, ctx: RequestCtx): Promise<MasterWriteOutcome<CategoryView>> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    if (editId !== undefined) {
      if (form.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.svc.updateCategory(principal, editId, {
        expectedVersion: form.expectedVersion,
        name: form.name,
        description: form.description,
        sortOrder: form.sortOrder,
        ledgerType: form.ledgerType,
        isActive: form.isActive,
      }, c);
    }
    return this.svc.createCategory(principal, {
      id: form.id,
      name: form.name,
      description: form.description,
      sortOrder: form.sortOrder,
      ledgerType: form.ledgerType,
    }, c);
  }

  // ---------- SSR 停用（不物理删除） ----------

  private deactivateCtx(form: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx): RequestCtx {
    return { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  }

  async deactivateDepartment(principal: RequestPrincipal, id: string, form: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx): Promise<MasterWriteOutcome<DepartmentView>> {
    const row = await repo.findDepartmentById(this.svc.db(), id);
    if (!row) throw notFound();
    if (!row.is_active) return { item: toDepartmentView(row), replayed: false };
    return this.svc.updateDepartment(principal, id, {
      expectedVersion: form.expectedVersion,
      name: row.name,
      contactName: row.contact_name,
      contactPhone: row.contact_phone,
      description: row.description,
      sortOrder: row.sort_order,
      isActive: false,
    }, this.deactivateCtx(form, ctx));
  }

  async deactivateStaff(principal: RequestPrincipal, id: string, form: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx): Promise<MasterWriteOutcome<StaffView>> {
    const row = await repo.findStaffById(this.svc.db(), id);
    if (!row) throw notFound();
    if (!row.is_active) return { item: toStaffView(row), replayed: false };
    return this.svc.updateStaff(principal, id, {
      expectedVersion: form.expectedVersion,
      name: row.name,
      departmentId: row.department_id,
      title: row.title,
      phone: row.phone,
      email: row.email,
      isActive: false,
    }, this.deactivateCtx(form, ctx));
  }

  async deactivateSupplier(principal: RequestPrincipal, id: string, form: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx): Promise<MasterWriteOutcome<SupplierView>> {
    const row = await repo.findSupplierById(this.svc.db(), id);
    if (!row) throw notFound();
    if (!row.is_active) return { item: toSupplierView(row), replayed: false };
    return this.svc.updateSupplier(principal, id, {
      expectedVersion: form.expectedVersion,
      name: row.name,
      contactName: row.contact_name,
      contactPhone: row.contact_phone,
      email: row.email,
      address: row.address,
      isActive: false,
    }, this.deactivateCtx(form, ctx));
  }

  async deactivateDictionary(principal: RequestPrincipal, key: string, form: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx): Promise<MasterWriteOutcome<DictionaryView>> {
    const idx = key.indexOf(':');
    if (idx <= 0) throw badRequest('字典键格式不正确');
    const category = key.slice(0, idx);
    const code = key.slice(idx + 1);
    const row = await repo.findDictionary(this.svc.db(), category, code);
    if (!row) throw notFound();
    if (!row.is_active) return { item: toDictionaryView(row), replayed: false };
    return this.svc.updateDictionary(principal, category, code, {
      expectedVersion: form.expectedVersion,
      label: row.label,
      sortOrder: row.sort_order,
      isActive: false,
    }, this.deactivateCtx(form, ctx));
  }

  async deactivateCategory(principal: RequestPrincipal, id: string, form: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx): Promise<MasterWriteOutcome<CategoryView>> {
    const row = await repo.findCategoryById(this.svc.db(), id);
    if (!row) throw notFound();
    if (!row.is_active) return { item: toCategoryView(row), replayed: false };
    return this.svc.updateCategory(principal, id, {
      expectedVersion: form.expectedVersion,
      name: row.name,
      description: row.description,
      sortOrder: row.sort_order,
      ledgerType: row.ledger_type as CategoryView['ledgerType'],
      isActive: false,
    }, this.deactivateCtx(form, ctx));
  }
}
