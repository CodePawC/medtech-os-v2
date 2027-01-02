/**
 * non-medical-equipment 服务：四域（设备台账 / 入库批次 / 设备变动单 / 盘点单与明细）读模型与写命令入口。
 * 写操作全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务；履历同事务写入）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { toCsv, csvDownloadHeaders, csvFilename } from '../../shared/csv.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import * as batchRepo from './repository-batches.js';
import * as ledgerRepo from './repository-ledger.js';
import { EquipmentCommands } from './commands-equipment.js';
import { BatchCommands } from './commands-batches.js';
import { ChangeCommands } from './commands-changes.js';
import { InventoryCommands } from './commands-inventories.js';
import {
  EQUIPMENT_CSV_HEADERS,
  equipmentCsvRow,
  toBatchView,
  toChangeView,
  toEquipmentView,
  toHistoryView,
  toInventoryItemView,
  toInventoryView,
} from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  BatchActionBody,
  ChangeDecisionBody,
  CreateBatchBody,
  CreateChangeBody,
  CreateEquipmentBody,
  CreateInventoryBody,
  EquipmentStatusBody,
  ExportEquipmentQuery,
  InventoryActionBody,
  InventoryItemUpdateBody,
  ListBatchesQuery,
  ListChangesQuery,
  ListEquipmentQuery,
  ListInventoriesQuery,
  UpdateEquipmentBody,
} from './schema.js';
import type { IntakeBatchBody } from './schema-intake.js';
import type {
  BatchView,
  ChangeView,
  EquipmentHistoryItemView,
  EquipmentView,
  InventoryItemView,
  InventoryView,
} from './schema-views.js';

export interface NonMedicalEquipmentServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface NmeListResult<T> {
  readonly items: T[];
  readonly total: number;
}

export interface NmeWriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}

/** CSV 导出结果：正文（UTF-8 BOM + CRLF）、下载响应头与行数（不含表头）。 */
export interface NmeCsvExport {
  readonly body: string;
  readonly headers: Record<string, string>;
  readonly rowCount: number;
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

export function notFound(message = '非医设备台账记录不存在'): AppError {
  return new AppError(ERROR_CODES.NON_MEDICAL_EQUIPMENT_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

export class NonMedicalEquipmentService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly equipmentCmds: EquipmentCommands;
  private readonly batchCmds: BatchCommands;
  private readonly changeCmds: ChangeCommands;
  private readonly inventoryCmds: InventoryCommands;

  constructor(opts: NonMedicalEquipmentServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    const deps = () => this.cmdDeps();
    this.equipmentCmds = new EquipmentCommands(deps);
    this.batchCmds = new BatchCommands(deps);
    this.changeCmds = new ChangeCommands(deps);
    this.inventoryCmds = new InventoryCommands(deps);
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ================= 设备台账 =================

  async listEquipment(query: ListEquipmentQuery): Promise<NmeListResult<EquipmentView>> {
    const { rows, total } = await repo.listEquipment(this.db(), {
      q: query.q,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toEquipmentView), total };
  }

  async getEquipment(id: string): Promise<EquipmentView> {
    const row = await repo.findEquipmentById(this.db(), id);
    if (!row) throw notFound();
    return toEquipmentView(row);
  }

  /** 列表合计条：与 listEquipment 相同筛选口径的数量与采购金额合计（totalAmount 为 2 位小数字符串）。 */
  async equipmentSummary(query: Pick<ListEquipmentQuery, 'q' | 'categoryId' | 'departmentId' | 'status'>): Promise<{ totalCount: number; totalAmount: string }> {
    return repo.equipmentSummary(this.db(), {
      q: query.q,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
    });
  }

  /**
   * 设备台账 CSV 导出（GET /api/v2/non-medical-equipment/export）：
   * 与列表相同筛选口径（q/categoryId/departmentId/status）与排序（updated_at DESC, id DESC），不分页；
   * 使用公共 shared/csv：sanitizeCell 防公式注入 + 引号转义 + UTF-8 BOM + CRLF + RFC 5987 下载头。
   */
  async exportEquipment(query: ExportEquipmentQuery, now: Date = new Date()): Promise<NmeCsvExport> {
    const rows = await repo.listEquipmentForExport(this.db(), {
      q: query.q,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
    });
    const body = toCsv(EQUIPMENT_CSV_HEADERS, rows.map(equipmentCsvRow));
    const headers = csvDownloadHeaders(csvFilename('non-medical-equipment', now));
    return { body, headers, rowCount: rows.length };
  }

  async equipmentHistory(id: string): Promise<EquipmentHistoryItemView[]> {
    const db = this.db();
    const row = await repo.findEquipmentById(db, id);
    if (!row) throw notFound();
    const rows = await repo.listEquipmentHistory(db, id);
    return rows.map(toHistoryView);
  }

  async createEquipment(principal: RequestPrincipal, body: CreateEquipmentBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<EquipmentView>> {
    const res = await this.equipmentCmds.create(principal, body, ctx);
    return { item: await this.getEquipment(res.id), replayed: res.replayed };
  }

  async updateEquipment(principal: RequestPrincipal, id: string, body: UpdateEquipmentBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<EquipmentView>> {
    const res = await this.equipmentCmds.update(principal, id, body, ctx);
    return { item: await this.getEquipment(res.id), replayed: res.replayed };
  }

  async changeEquipmentStatus(principal: RequestPrincipal, id: string, body: EquipmentStatusBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<EquipmentView>> {
    const res = await this.equipmentCmds.changeStatus(principal, id, body, ctx);
    return { item: await this.getEquipment(res.id), replayed: res.replayed };
  }

  // ================= 入库批次 =================

  async listBatches(query: ListBatchesQuery): Promise<NmeListResult<BatchView>> {
    const { rows, total } = await batchRepo.listBatches(this.db(), {
      q: query.q,
      status: query.status,
      supplierId: query.supplierId,
      departmentId: query.departmentId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toBatchView), total };
  }

  async getBatch(id: string): Promise<BatchView> {
    const row = await batchRepo.findBatchById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.NON_MEDICAL_EQUIPMENT_BATCH_NOT_FOUND, HTTP_STATUS.notFound, '入库批次不存在');
    return toBatchView(row);
  }

  async batchEquipment(id: string): Promise<EquipmentView[]> {
    await this.getBatch(id);
    const rows = await batchRepo.listBatchEquipment(this.db(), id);
    return rows.map(toEquipmentView);
  }

  async createBatch(principal: RequestPrincipal, body: CreateBatchBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<BatchView>> {
    const res = await this.batchCmds.create(principal, body, ctx);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async completeBatch(principal: RequestPrincipal, id: string, body: BatchActionBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<BatchView>> {
    const res = await this.batchCmds.complete(principal, id, body, ctx);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async cancelBatch(principal: RequestPrincipal, id: string, body: BatchActionBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<BatchView>> {
    const res = await this.batchCmds.cancel(principal, id, body, ctx);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async intakeBatch(principal: RequestPrincipal, id: string, body: IntakeBatchBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<BatchView>> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.batchCmds.intake(principal, id, body, c);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  // ================= 设备变动单 =================

  async listChanges(query: ListChangesQuery): Promise<NmeListResult<ChangeView>> {
    const { rows, total } = await ledgerRepo.listChanges(this.db(), {
      q: query.q,
      equipmentId: query.equipmentId,
      changeType: query.changeType,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toChangeView), total };
  }

  async getChange(id: string): Promise<ChangeView> {
    const row = await ledgerRepo.findChangeById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.NON_MEDICAL_EQUIPMENT_CHANGE_NOT_FOUND, HTTP_STATUS.notFound, '设备变动单不存在');
    return toChangeView(row);
  }

  async createChange(principal: RequestPrincipal, body: CreateChangeBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<ChangeView>> {
    const res = await this.changeCmds.create(principal, body, ctx);
    return { item: await this.getChange(res.id), replayed: res.replayed };
  }

  async approveChange(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<ChangeView>> {
    const res = await this.changeCmds.approve(principal, id, body, ctx);
    return { item: await this.getChange(res.id), replayed: res.replayed };
  }

  async rejectChange(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<ChangeView>> {
    const res = await this.changeCmds.reject(principal, id, body, ctx);
    return { item: await this.getChange(res.id), replayed: res.replayed };
  }

  async cancelChange(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<ChangeView>> {
    const res = await this.changeCmds.cancel(principal, id, body, ctx);
    return { item: await this.getChange(res.id), replayed: res.replayed };
  }

  // ================= 盘点单 / 盘点明细 =================

  async listInventories(query: ListInventoriesQuery): Promise<NmeListResult<InventoryView>> {
    const { rows, total } = await ledgerRepo.listInventories(this.db(), {
      q: query.q,
      status: query.status,
      departmentId: query.departmentId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toInventoryView), total };
  }

  async getInventory(id: string): Promise<InventoryView> {
    const row = await ledgerRepo.findInventoryById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.NON_MEDICAL_EQUIPMENT_INVENTORY_NOT_FOUND, HTTP_STATUS.notFound, '盘点单不存在');
    return toInventoryView(row);
  }

  async inventoryItems(id: string): Promise<InventoryItemView[]> {
    await this.getInventory(id);
    const rows = await ledgerRepo.listInventoryItems(this.db(), id);
    return rows.map(toInventoryItemView);
  }

  async createInventory(principal: RequestPrincipal, body: CreateInventoryBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<InventoryView>> {
    const res = await this.inventoryCmds.create(principal, body, ctx);
    return { item: await this.getInventory(res.id), replayed: res.replayed };
  }

  async startInventory(principal: RequestPrincipal, id: string, body: InventoryActionBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<InventoryView>> {
    const res = await this.inventoryCmds.start(principal, id, body, ctx);
    return { item: await this.getInventory(res.id), replayed: res.replayed };
  }

  async checkInventoryItem(principal: RequestPrincipal, id: string, itemId: string, body: InventoryItemUpdateBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<InventoryItemView>> {
    const res = await this.inventoryCmds.checkItem(principal, id, itemId, body, ctx);
    const row = await ledgerRepo.findInventoryItemById(this.db(), id, res.id);
    if (!row) throw new AppError(ERROR_CODES.NON_MEDICAL_EQUIPMENT_INVENTORY_NOT_FOUND, HTTP_STATUS.notFound, '盘点明细不存在');
    return { item: toInventoryItemView(row), replayed: res.replayed };
  }

  async completeInventory(principal: RequestPrincipal, id: string, body: InventoryActionBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<InventoryView>> {
    const res = await this.inventoryCmds.complete(principal, id, body, ctx);
    return { item: await this.getInventory(res.id), replayed: res.replayed };
  }

  async cancelInventory(principal: RequestPrincipal, id: string, body: InventoryActionBody, ctx: RequestCtx = {}): Promise<NmeWriteOutcome<InventoryView>> {
    const res = await this.inventoryCmds.cancel(principal, id, body, ctx);
    return { item: await this.getInventory(res.id), replayed: res.replayed };
  }

  // ================= 表单下拉选项 =================

  async options(): Promise<import('./page-model.js').NmeOptionsInput> {
    const db = this.db();
    const [categories, departments, suppliers, staff, equipment, batches] = await Promise.all([
      repo.listCategoryOptions(db),
      repo.listDepartmentOptions(db),
      repo.listSupplierOptions(db),
      repo.listStaffOptions(db),
      repo.listEquipmentOptions(db),
      repo.listBatchOptions(db),
    ]);
    return { categories, departments, suppliers, staff, equipment, batches };
  }

  canWrite(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE);
  }
}
