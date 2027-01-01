/**
 * master-data 服务（S3-a，0016 适配）：五类基础档案（科室/人员/供应商/字典/资产分类）的读与写（写全部走 runCommand）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。SSR 页面/表单编排见 page-service.ts。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import * as repo from './repository.js';
import { MasterCommands } from './commands.js';
import {
  toCategoryView,
  toDepartmentView,
  toDictionaryView,
  toStaffView,
  toSupplierView,
} from './view-model.js';
import type { BroadcastFn, CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type {
  CategoryView,
  CreateCategoryBody,
  CreateDepartmentBody,
  CreateDictionaryBody,
  CreateStaffBody,
  CreateSupplierBody,
  DepartmentView,
  DictionaryView,
  ListMasterQuery,
  StaffView,
  SupplierView,
  UpdateCategoryBody,
  UpdateDepartmentBody,
  UpdateDictionaryBody,
  UpdateStaffBody,
  UpdateSupplierBody,
} from './schema.js';

export interface MasterServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface ListResult<T> {
  readonly items: T[];
  readonly total: number;
}

export interface MasterWriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}

export type { CommandDeps, RequestCtx };

function notFound(): AppError {
  return new AppError(ERROR_CODES.MASTER_RECORD_NOT_FOUND, HTTP_STATUS.notFound, '基础档案记录不存在');
}

export class MasterService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly commands: MasterCommands;

  constructor(opts: MasterServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.commands = new MasterCommands(() => this.cmdDeps());
  }

  /** 数据访问入口（SSR 页面编排复用；未注入 pool 时抛 503）。 */
  db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  private listOpts(q: ListMasterQuery, extra: Partial<repo.ListOptions> = {}): repo.ListOptions {
    return {
      q: q.q,
      isActive: q.isActive,
      limit: q.pageSize,
      offset: (q.page - 1) * q.pageSize,
      ...extra,
    };
  }

  // ---------- 读 ----------

  async listDepartments(q: ListMasterQuery): Promise<ListResult<DepartmentView>> {
    const { rows, total } = await repo.listDepartments(this.db(), this.listOpts(q));
    return { items: rows.map(toDepartmentView), total };
  }

  async getDepartment(id: string): Promise<DepartmentView> {
    const row = await repo.findDepartmentById(this.db(), id);
    if (!row) throw notFound();
    return toDepartmentView(row);
  }

  async listStaff(q: ListMasterQuery & { departmentId?: string }): Promise<ListResult<StaffView>> {
    const extra: Partial<repo.ListOptions> = q.departmentId !== undefined ? { departmentId: q.departmentId } : {};
    const { rows, total } = await repo.listStaff(this.db(), this.listOpts(q, extra));
    return { items: rows.map(toStaffView), total };
  }

  async getStaff(id: string): Promise<StaffView> {
    const row = await repo.findStaffById(this.db(), id);
    if (!row) throw notFound();
    return toStaffView(row);
  }

  async listSuppliers(q: ListMasterQuery): Promise<ListResult<SupplierView>> {
    const { rows, total } = await repo.listSuppliers(this.db(), this.listOpts(q));
    return { items: rows.map(toSupplierView), total };
  }

  async getSupplier(id: string): Promise<SupplierView> {
    const row = await repo.findSupplierById(this.db(), id);
    if (!row) throw notFound();
    return toSupplierView(row);
  }

  async listDictionaries(q: ListMasterQuery & { category?: string }): Promise<ListResult<DictionaryView>> {
    const extra: Partial<repo.ListOptions> = q.category !== undefined ? { category: q.category } : {};
    const { rows, total } = await repo.listDictionaries(this.db(), this.listOpts(q, extra));
    return { items: rows.map(toDictionaryView), total };
  }

  async getDictionary(category: string, code: string): Promise<DictionaryView> {
    const row = await repo.findDictionary(this.db(), category, code);
    if (!row) throw notFound();
    return toDictionaryView(row);
  }

  async listCategories(q: ListMasterQuery & { ledgerType?: string }): Promise<ListResult<CategoryView>> {
    const extra: Partial<repo.ListOptions> = q.ledgerType !== undefined ? { ledgerType: q.ledgerType } : {};
    const { rows, total } = await repo.listCategories(this.db(), this.listOpts(q, extra));
    return { items: rows.map(toCategoryView), total };
  }

  async getCategory(id: string): Promise<CategoryView> {
    const row = await repo.findCategoryById(this.db(), id);
    if (!row) throw notFound();
    return toCategoryView(row);
  }

  // ---------- 写（全部 runCommand；实现见 commands.ts） ----------

  private async afterWrite<T>(res: CommandResultRef, load: () => Promise<T>): Promise<MasterWriteOutcome<T>> {
    return { item: await load(), replayed: res.replayed };
  }

  async createDepartment(principal: RequestPrincipal, body: CreateDepartmentBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<DepartmentView>> {
    const res = await this.commands.createDepartment(principal, body, ctx);
    return this.afterWrite(res, () => this.getDepartment(res.id));
  }

  async updateDepartment(principal: RequestPrincipal, id: string, body: UpdateDepartmentBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<DepartmentView>> {
    const res = await this.commands.updateDepartment(principal, id, body, ctx);
    return this.afterWrite(res, () => this.getDepartment(res.id));
  }

  async createStaff(principal: RequestPrincipal, body: CreateStaffBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<StaffView>> {
    const res = await this.commands.createStaff(principal, body, ctx);
    return this.afterWrite(res, () => this.getStaff(res.id));
  }

  async updateStaff(principal: RequestPrincipal, id: string, body: UpdateStaffBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<StaffView>> {
    const res = await this.commands.updateStaff(principal, id, body, ctx);
    return this.afterWrite(res, () => this.getStaff(res.id));
  }

  async createSupplier(principal: RequestPrincipal, body: CreateSupplierBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<SupplierView>> {
    const res = await this.commands.createSupplier(principal, body, ctx);
    return this.afterWrite(res, () => this.getSupplier(res.id));
  }

  async updateSupplier(principal: RequestPrincipal, id: string, body: UpdateSupplierBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<SupplierView>> {
    const res = await this.commands.updateSupplier(principal, id, body, ctx);
    return this.afterWrite(res, () => this.getSupplier(res.id));
  }

  async createDictionary(principal: RequestPrincipal, body: CreateDictionaryBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<DictionaryView>> {
    const res = await this.commands.createDictionary(principal, body, ctx);
    return this.afterWrite(res, () => this.getDictionary(body.category, body.code));
  }

  async updateDictionary(principal: RequestPrincipal, category: string, code: string, body: UpdateDictionaryBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<DictionaryView>> {
    const res = await this.commands.updateDictionary(principal, category, code, body, ctx);
    return this.afterWrite(res, () => this.getDictionary(category, code));
  }

  async createCategory(principal: RequestPrincipal, body: CreateCategoryBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<CategoryView>> {
    const res = await this.commands.createCategory(principal, body, ctx);
    return this.afterWrite(res, () => this.getCategory(body.id));
  }

  async updateCategory(principal: RequestPrincipal, id: string, body: UpdateCategoryBody, ctx: RequestCtx = {}): Promise<MasterWriteOutcome<CategoryView>> {
    const res = await this.commands.updateCategory(principal, id, body, ctx);
    return this.afterWrite(res, () => this.getCategory(id));
  }
}
