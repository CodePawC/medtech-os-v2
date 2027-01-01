/**
 * master-data 写命令（全部走 kernel/command 的 runCommand：事务 + 行锁 + version 乐观锁 +
 * 幂等键 + 审计/outbox 同事务）。SQL 只出现在 repository.ts。
 * 10 个命令：科室/人员/供应商/字典/资产分类 × 创建/更新（停用 = 更新 isActive=false，不物理删除）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, isUniqueViolation, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { MASTER_COMMANDS, MASTER_ENTITIES, MASTER_ID_PREFIX } from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type {
  CreateCategoryBody,
  CreateDepartmentBody,
  CreateDictionaryBody,
  CreateStaffBody,
  CreateSupplierBody,
  UpdateCategoryBody,
  UpdateDepartmentBody,
  UpdateDictionaryBody,
  UpdateStaffBody,
  UpdateSupplierBody,
} from './schema.js';

interface BaseCtx {
  readonly actor: { readonly id: string; readonly role: string };
  readonly requestId?: string;
  readonly ip?: string;
  readonly idempotencyKey?: string;
}

function baseCtx(principal: RequestPrincipal, reqCtx: RequestCtx): BaseCtx {
  return {
    actor: { id: principal.userId, role: principal.role },
    requestId: reqCtx.requestId,
    ip: reqCtx.ip,
    idempotencyKey: reqCtx.idempotencyKey,
  };
}

function newId(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function isFkViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503';
}

function baseOf(principal: RequestPrincipal, reqCtx: RequestCtx): BaseCtx {
  return baseCtx(principal, reqCtx);
}

function notFound(): AppError {
  return new AppError(ERROR_CODES.MASTER_RECORD_NOT_FOUND, HTTP_STATUS.notFound, '基础档案记录不存在');
}

function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

/** 命令执行器：构造时只保存依赖工厂（延迟到请求时访问 pool，单测不传 pool 也能装配）。 */
export class MasterCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  // ---------- 科室 ----------
  async createDepartment(principal: RequestPrincipal, body: CreateDepartmentBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), code: body.code, name: body.name, contactName: body.contactName, contactPhone: body.contactPhone, description: body.description, sortOrder: body.sortOrder },
      {
        name: MASTER_COMMANDS.DEPARTMENT_CREATE,
        async execute(tx, cmd) {
          const id = newId(MASTER_ID_PREFIX.DEPARTMENT);
          try {
            await repo.insertDepartment(tx.client, { id, code: cmd.code, name: cmd.name, contactName: cmd.contactName, contactPhone: cmd.contactPhone, description: cmd.description, sortOrder: cmd.sortOrder });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '科室编码已存在', { code: cmd.code });
            throw err;
          }
          await tx.audit({ action: 'master.department.create', entity: MASTER_ENTITIES.DEPARTMENT, entityId: id, entityVersion: 1, summary: '新增科室', detail: { code: cmd.code } });
          await tx.outbox({ eventType: 'master.department.created', entity: MASTER_ENTITIES.DEPARTMENT, entityId: id, entityVersion: 1, payload: { code: cmd.code } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateDepartment(principal: RequestPrincipal, id: string, body: UpdateDepartmentBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), departmentId: id, expectedVersion: body.expectedVersion, name: body.name, contactName: body.contactName, contactPhone: body.contactPhone, description: body.description, sortOrder: body.sortOrder, isActive: body.isActive },
      {
        name: MASTER_COMMANDS.DEPARTMENT_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.DepartmentRow>('departments', cmd.departmentId);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const fields = repo.departmentFieldsSet({ name: cmd.name, contactName: cmd.contactName, contactPhone: cmd.contactPhone, description: cmd.description, sortOrder: cmd.sortOrder, isActive: cmd.isActive });
          const newVersion = await tx.updateWithVersion('departments', cmd.departmentId, locked.version, fields.setSql, fields.params);
          await tx.audit({ action: 'master.department.update', entity: MASTER_ENTITIES.DEPARTMENT, entityId: cmd.departmentId, entityVersion: newVersion, summary: cmd.isActive ? '编辑科室' : '停用科室', detail: { code: locked.code, isActive: cmd.isActive } });
          await tx.outbox({ eventType: 'master.department.updated', entity: MASTER_ENTITIES.DEPARTMENT, entityId: cmd.departmentId, entityVersion: newVersion, payload: { code: locked.code, isActive: cmd.isActive } });
          return { id: cmd.departmentId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 人员 ----------
  async createStaff(principal: RequestPrincipal, body: CreateStaffBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), employeeNo: body.employeeNo, name: body.name, departmentId: nullIfEmpty(body.departmentId), title: body.title, phone: body.phone, email: body.email },
      {
        name: MASTER_COMMANDS.STAFF_CREATE,
        async execute(tx, cmd) {
          const id = newId(MASTER_ID_PREFIX.STAFF);
          try {
            await repo.insertStaff(tx.client, { id, employeeNo: cmd.employeeNo, name: cmd.name, departmentId: cmd.departmentId, title: cmd.title, phone: cmd.phone, email: cmd.email });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '工号已存在', { employeeNo: cmd.employeeNo });
            if (isFkViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '所属科室不存在', { departmentId: cmd.departmentId });
            throw err;
          }
          await tx.audit({ action: 'master.staff.create', entity: MASTER_ENTITIES.STAFF, entityId: id, entityVersion: 1, summary: '新增人员', detail: { employeeNo: cmd.employeeNo } });
          await tx.outbox({ eventType: 'master.staff.created', entity: MASTER_ENTITIES.STAFF, entityId: id, entityVersion: 1, payload: { employeeNo: cmd.employeeNo } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateStaff(principal: RequestPrincipal, id: string, body: UpdateStaffBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), staffId: id, expectedVersion: body.expectedVersion, name: body.name, departmentId: nullIfEmpty(body.departmentId), title: body.title, phone: body.phone, email: body.email, isActive: body.isActive },
      {
        name: MASTER_COMMANDS.STAFF_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.StaffRow>('staff', cmd.staffId);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const fields = repo.staffFieldsSet({ name: cmd.name, departmentId: cmd.departmentId, title: cmd.title, phone: cmd.phone, email: cmd.email, isActive: cmd.isActive });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('staff', cmd.staffId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isFkViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '所属科室不存在', { departmentId: cmd.departmentId });
            throw err;
          }
          await tx.audit({ action: 'master.staff.update', entity: MASTER_ENTITIES.STAFF, entityId: cmd.staffId, entityVersion: newVersion, summary: cmd.isActive ? '编辑人员' : '停用人员', detail: { employeeNo: locked.employee_no, isActive: cmd.isActive } });
          await tx.outbox({ eventType: 'master.staff.updated', entity: MASTER_ENTITIES.STAFF, entityId: cmd.staffId, entityVersion: newVersion, payload: { employeeNo: locked.employee_no, isActive: cmd.isActive } });
          return { id: cmd.staffId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 供应商 ----------
  async createSupplier(principal: RequestPrincipal, body: CreateSupplierBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), code: body.code, name: body.name, contactName: body.contactName, contactPhone: body.contactPhone, email: body.email, address: body.address },
      {
        name: MASTER_COMMANDS.SUPPLIER_CREATE,
        async execute(tx, cmd) {
          const id = newId(MASTER_ID_PREFIX.SUPPLIER);
          try {
            await repo.insertSupplier(tx.client, { id, code: cmd.code, name: cmd.name, contactName: cmd.contactName, contactPhone: cmd.contactPhone, email: cmd.email, address: cmd.address });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '供应商编码已存在', { code: cmd.code });
            throw err;
          }
          await tx.audit({ action: 'master.supplier.create', entity: MASTER_ENTITIES.SUPPLIER, entityId: id, entityVersion: 1, summary: '新增供应商', detail: { code: cmd.code } });
          await tx.outbox({ eventType: 'master.supplier.created', entity: MASTER_ENTITIES.SUPPLIER, entityId: id, entityVersion: 1, payload: { code: cmd.code } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateSupplier(principal: RequestPrincipal, id: string, body: UpdateSupplierBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), supplierId: id, expectedVersion: body.expectedVersion, name: body.name, contactName: body.contactName, contactPhone: body.contactPhone, email: body.email, address: body.address, isActive: body.isActive },
      {
        name: MASTER_COMMANDS.SUPPLIER_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.SupplierRow>('suppliers', cmd.supplierId);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const fields = repo.supplierFieldsSet({ name: cmd.name, contactName: cmd.contactName, contactPhone: cmd.contactPhone, email: cmd.email, address: cmd.address, isActive: cmd.isActive });
          const newVersion = await tx.updateWithVersion('suppliers', cmd.supplierId, locked.version, fields.setSql, fields.params);
          await tx.audit({ action: 'master.supplier.update', entity: MASTER_ENTITIES.SUPPLIER, entityId: cmd.supplierId, entityVersion: newVersion, summary: cmd.isActive ? '编辑供应商' : '停用供应商', detail: { code: locked.code, isActive: cmd.isActive } });
          await tx.outbox({ eventType: 'master.supplier.updated', entity: MASTER_ENTITIES.SUPPLIER, entityId: cmd.supplierId, entityVersion: newVersion, payload: { code: locked.code, isActive: cmd.isActive } });
          return { id: cmd.supplierId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 字典（复合主键 category + code） ----------
  async createDictionary(principal: RequestPrincipal, body: CreateDictionaryBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), category: body.category, code: body.code, label: body.label, sortOrder: body.sortOrder },
      {
        name: MASTER_COMMANDS.DICTIONARY_CREATE,
        async execute(tx, cmd) {
          try {
            await repo.insertDictionary(tx.client, { category: cmd.category, code: cmd.code, label: cmd.label, sortOrder: cmd.sortOrder });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '字典项已存在', { category: cmd.category, code: cmd.code });
            throw err;
          }
          const id = `${cmd.category}:${cmd.code}`;
          await tx.audit({ action: 'master.dictionary.create', entity: MASTER_ENTITIES.DICTIONARY, entityId: id, entityVersion: 1, summary: '新增字典项', detail: { category: cmd.category, code: cmd.code } });
          await tx.outbox({ eventType: 'master.dictionary.created', entity: MASTER_ENTITIES.DICTIONARY, entityId: id, entityVersion: 1, payload: { category: cmd.category, code: cmd.code } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateDictionary(principal: RequestPrincipal, category: string, code: string, body: UpdateDictionaryBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), category, code, expectedVersion: body.expectedVersion, label: body.label, sortOrder: body.sortOrder, isActive: body.isActive },
      {
        name: MASTER_COMMANDS.DICTIONARY_UPDATE,
        async execute(tx, cmd) {
          const locked = await repo.lockDictionary(tx.client, cmd.category, cmd.code);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const newVersion = await repo.updateDictionaryWithVersion(tx.client, cmd.category, cmd.code, locked.version, { label: cmd.label, sortOrder: cmd.sortOrder, isActive: cmd.isActive });
          const id = `${cmd.category}:${cmd.code}`;
          await tx.audit({ action: 'master.dictionary.update', entity: MASTER_ENTITIES.DICTIONARY, entityId: id, entityVersion: newVersion, summary: cmd.isActive ? '编辑字典项' : '停用字典项', detail: { category: cmd.category, code: cmd.code, isActive: cmd.isActive } });
          await tx.outbox({ eventType: 'master.dictionary.updated', entity: MASTER_ENTITIES.DICTIONARY, entityId: id, entityVersion: newVersion, payload: { category: cmd.category, code: cmd.code, isActive: cmd.isActive } });
          return { id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 资产分类（asset_categories，id = 分类 code，TEXT PK；ledger_type 区分医疗/非医/终端） ----------
  async createCategory(principal: RequestPrincipal, body: CreateCategoryBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), categoryId: body.id, name: body.name, description: body.description, sortOrder: body.sortOrder, ledgerType: body.ledgerType },
      {
        name: MASTER_COMMANDS.CATEGORY_CREATE,
        async execute(tx, cmd) {
          try {
            await repo.insertCategory(tx.client, { id: cmd.categoryId, name: cmd.name, description: cmd.description, sortOrder: cmd.sortOrder, ledgerType: cmd.ledgerType });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '资产分类编码已存在', { id: cmd.categoryId });
            throw err;
          }
          await tx.audit({ action: 'master.category.create', entity: MASTER_ENTITIES.CATEGORY, entityId: cmd.categoryId, entityVersion: 1, summary: '新增资产分类', detail: { id: cmd.categoryId, ledgerType: cmd.ledgerType } });
          await tx.outbox({ eventType: 'master.category.created', entity: MASTER_ENTITIES.CATEGORY, entityId: cmd.categoryId, entityVersion: 1, payload: { id: cmd.categoryId, ledgerType: cmd.ledgerType } });
          return { id: cmd.categoryId, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateCategory(principal: RequestPrincipal, id: string, body: UpdateCategoryBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseOf(principal, reqCtx), categoryId: id, expectedVersion: body.expectedVersion, name: body.name, description: body.description, sortOrder: body.sortOrder, ledgerType: body.ledgerType, isActive: body.isActive },
      {
        name: MASTER_COMMANDS.CATEGORY_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.CategoryRow>('asset_categories', cmd.categoryId);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const ledgerType = cmd.ledgerType ?? locked.ledger_type;
          const fields = repo.categoryFieldsSet({ name: cmd.name, description: cmd.description, sortOrder: cmd.sortOrder, ledgerType, isActive: cmd.isActive });
          const newVersion = await tx.updateWithVersion('asset_categories', cmd.categoryId, locked.version, fields.setSql, fields.params);
          await tx.audit({ action: 'master.category.update', entity: MASTER_ENTITIES.CATEGORY, entityId: cmd.categoryId, entityVersion: newVersion, summary: cmd.isActive ? '编辑资产分类' : '停用资产分类', detail: { id: cmd.categoryId, ledgerType, isActive: cmd.isActive } });
          await tx.outbox({ eventType: 'master.category.updated', entity: MASTER_ENTITIES.CATEGORY, entityId: cmd.categoryId, entityVersion: newVersion, payload: { id: cmd.categoryId, ledgerType, isActive: cmd.isActive } });
          return { id: cmd.categoryId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}

export type { pg };
