/**
 * equipment 服务（S3-a，0016 适配）：医械台账（medical_equipment，id EQ-）+ 设备详情 + 履历时间线。
 * 写操作全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务；履历同事务写入）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import { EquipmentCommands } from './commands.js';
import { EquipmentBatchService } from './service-batch.js';
import { batchStatusLabelOf, newSsrKey } from './batch-shared.js';
import type { BatchListResult, BatchWriteOutcome } from './batch-shared.js';
import {
  buildEquipmentDetailVm,
  buildEquipmentForm,
  buildEquipmentPagination,
  buildExportHref,
  buildFilterSelects,
  toEquipmentRowVm,
  type EquipmentDetailVm,
  type EquipmentFormVm,
  type EquipmentOptionsInput,
} from './page-model.js';
import * as batchRepo from './repository-batch.js';
import { exportEquipmentCsv, equipmentSummaryVm, type EquipmentExportResult, type EquipmentSummaryVm } from './service-export.js';
import { equipmentLabelPage } from './service-label.js';
import type { EquipmentLabelVm } from './page-model-label.js';
import type { ExportEquipmentQuery } from './schema-export.js';
import { formatMoney, toEquipmentView, toHistoryView } from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  BatchForm,
  BatchListPageQuery,
  BatchListQuery,
  BatchView,
  CreateBatchBody,
  IntakeBatchBody,
} from './schema-batch.js';
import type {
  CreateEquipmentBody,
  EquipmentForm,
  EquipmentHistoryItemView,
  EquipmentListPageQuery,
  EquipmentView,
  ListEquipmentQuery,
  UpdateEquipmentBody,
} from './schema.js';

export interface EquipmentServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface EquipmentListResult {
  readonly items: EquipmentView[];
  readonly total: number;
}

export interface EquipmentWriteOutcome {
  readonly item: EquipmentView;
  readonly replayed: boolean;
}

export type { CommandDeps, RequestCtx };

function notFound(): AppError {
  return new AppError(ERROR_CODES.EQUIPMENT_NOT_FOUND, HTTP_STATUS.notFound, '设备台账记录不存在');
}

function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

export class EquipmentService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly commands: EquipmentCommands;
  private readonly batch: EquipmentBatchService;

  constructor(opts: EquipmentServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.commands = new EquipmentCommands(() => this.cmdDeps());
    this.batch = new EquipmentBatchService(() => this.db(), () => this.cmdDeps());
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 入库批次（委托 EquipmentBatchService，见 service-batch.ts） ----------

  listBatches(query: BatchListQuery): Promise<BatchListResult> {
    return this.batch.listBatches(query);
  }

  getBatch(id: string): Promise<BatchView> {
    return this.batch.getBatch(id);
  }

  createBatch(principal: RequestPrincipal, body: CreateBatchBody, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    return this.batch.createBatch(principal, body, ctx);
  }

  completeBatch(principal: RequestPrincipal, id: string, expectedVersion: number, comment: string, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    return this.batch.completeBatch(principal, id, expectedVersion, comment, ctx);
  }

  cancelBatch(principal: RequestPrincipal, id: string, expectedVersion: number, comment: string, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    return this.batch.cancelBatch(principal, id, expectedVersion, comment, ctx);
  }

  intakeBatch(principal: RequestPrincipal, id: string, body: IntakeBatchBody, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    return this.batch.intakeBatch(principal, id, body, ctx);
  }

  batchListPage(principal: RequestPrincipal, query: BatchListPageQuery): Promise<Record<string, unknown>> {
    return this.batch.batchListPage(principal, query);
  }

  batchNewPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return this.batch.batchNewPage(principal);
  }

  batchDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    return this.batch.batchDetailPage(principal, id);
  }

  saveBatchForm(principal: RequestPrincipal, form: BatchForm, ctx: RequestCtx = {}): Promise<{ item: BatchView; replayed: boolean }> {
    return this.batch.saveBatchForm(principal, form, ctx);
  }

  batchIntakeForm(principal: RequestPrincipal, id: string, rowsText: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    return this.batch.batchIntakeForm(principal, id, rowsText, expectedVersion, ctx);
  }

  // ---------- 读 ----------
  async list(query: ListEquipmentQuery): Promise<EquipmentListResult> {
    const { rows, total } = await repo.listEquipment(this.db(), {
      q: query.q,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
      intakeBatchId: query.intakeBatchId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toEquipmentView), total };
  }

  async get(id: string): Promise<EquipmentView> {
    const row = await repo.findEquipmentById(this.db(), id);
    if (!row) throw notFound();
    return toEquipmentView(row);
  }

  async history(id: string): Promise<EquipmentHistoryItemView[]> {
    const db = this.db();
    const row = await repo.findEquipmentById(db, id);
    if (!row) throw notFound();
    const rows = await repo.listEquipmentHistory(db, id);
    return rows.map(toHistoryView);
  }

  /** CSV 导出（筛选同列表；上限 10000 行，超出截断 truncated=true）。 */
  exportEquipment(query: ExportEquipmentQuery): Promise<EquipmentExportResult> {
    return exportEquipmentCsv(this.db(), query);
  }

  /** 二维码标牌页 VM（不存在抛 404；QR SVG 同步生成）。 */
  labelPage(id: string): Promise<EquipmentLabelVm> {
    return equipmentLabelPage(this.db(), id);
  }

  // ---------- 写（全部 runCommand；实现见 commands.ts） ----------

  async create(principal: RequestPrincipal, body: CreateEquipmentBody, ctx: RequestCtx = {}): Promise<EquipmentWriteOutcome> {
    const res = await this.commands.create(principal, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateEquipmentBody, ctx: RequestCtx = {}): Promise<EquipmentWriteOutcome> {
    const res = await this.commands.update(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  // ---------- SSR 页面视图模型（预计算，模板只展示） ----------

  async options(): Promise<EquipmentOptionsInput> {
    const db = this.db();
    const [categories, departments, suppliers, staff, batches] = await Promise.all([
      repo.listCategoryOptions(db),
      repo.listDepartmentOptions(db),
      repo.listSupplierOptions(db),
      repo.listStaffOptions(db),
      batchRepo.listBatchOptions(db),
    ]);
    return { categories, departments, suppliers, staff, batches };
  }

  async listPage(principal: RequestPrincipal, query: EquipmentListPageQuery): Promise<Record<string, unknown>> {
    const filter = {
      q: query.q,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
      intakeBatchId: query.intakeBatchId,
    };
    const [list, opts, summary] = await Promise.all([
      this.list({
        q: query.q,
        categoryId: query.categoryId,
        departmentId: query.departmentId,
        status: query.status,
        intakeBatchId: query.intakeBatchId,
        page: query.page,
        pageSize: query.pageSize,
      }),
      this.options(),
      equipmentSummaryVm(this.db(), filter),
    ]);
    return {
      rows: list.items.map(toEquipmentRowVm),
      total: list.total,
      summary,
      exportHref: buildExportHref(filter),
      filters: {
        q: query.q ?? '',
        categoryId: query.categoryId ?? '',
        departmentId: query.departmentId ?? '',
        status: query.status ?? '',
        intakeBatchId: query.intakeBatchId ?? '',
      },
      selects: buildFilterSelects(filter, opts),
      pagination: buildEquipmentPagination({ ...filter, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite: hasPermission(principal, PERMISSIONS.EQUIPMENT_WRITE),
      principalName: principal.displayName,
    };
  }

  async detailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const db = this.db();
    const row = await repo.findEquipmentById(db, id);
    if (!row) throw notFound();
    const equipment = toEquipmentView(row);
    const history = (await repo.listEquipmentHistory(db, id)).map(toHistoryView);
    const canWrite = hasPermission(principal, PERMISSIONS.EQUIPMENT_WRITE);
    const vm: EquipmentDetailVm = buildEquipmentDetailVm(equipment, history, canWrite, formatMoney(equipment.purchaseAmount));
    return { ...vm };
  }

  async newPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const opts = await this.options();
    const drafts = await batchRepo.listDraftBatchOptions(this.db());
    return {
      form: buildEquipmentForm('create', null, { ...opts, batches: drafts }, newSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.EQUIPMENT_WRITE),
      principalName: principal.displayName,
    };
  }

  async editPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const db = this.db();
    const row = await repo.findEquipmentById(db, id);
    if (!row) throw notFound();
    const equipment = toEquipmentView(row);
    const opts = await this.options();
    const drafts = await batchRepo.listDraftBatchOptions(db);
    const batches = [...drafts];
    if (equipment.intakeBatchId && !batches.some((b) => b.id === equipment.intakeBatchId)) {
      const current = await batchRepo.findBatchById(db, equipment.intakeBatchId);
      if (current) {
        batches.push({ id: current.id, name: `${current.batch_no}（${batchStatusLabelOf(current.status)}）` });
      }
    }
    return {
      form: buildEquipmentForm('edit', equipment, { ...opts, batches }, newSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.EQUIPMENT_WRITE),
      principalName: principal.displayName,
    };
  }

  /** SSR 表单保存：创建（无 id）或更新（带 id + expectedVersion）。 */
  async saveForm(principal: RequestPrincipal, form: EquipmentForm, opts: { id?: string; expectedVersion?: number }, ctx: RequestCtx = {}): Promise<EquipmentWriteOutcome> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      name: form.name,
      categoryId: form.categoryId,
      departmentId: form.departmentId === '' ? null : form.departmentId,
      supplierId: form.supplierId === '' ? null : form.supplierId,
      responsibleStaffId: form.responsibleStaffId === '' ? null : form.responsibleStaffId,
      model: form.model,
      serialNo: form.serialNo,
      manufacturer: form.manufacturer,
      status: form.status,
      location: form.location,
      purchaseAmount: form.purchaseAmount === '' ? null : form.purchaseAmount,
      purchasedAt: form.purchasedAt === '' ? null : form.purchasedAt,
      warrantyUntil: form.warrantyUntil === '' ? null : form.warrantyUntil,
      intakeBatchId: form.intakeBatchId === '' ? null : form.intakeBatchId,
      remark: form.remark,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.update(principal, opts.id, { expectedVersion: opts.expectedVersion, ...common, comment: form.comment }, c);
    }
    return this.create(principal, { assetCode: form.assetCode, ...common }, c);
  }
}
export type { EquipmentFormVm };
export type { EquipmentSummaryVm, EquipmentExportResult };
export type { BatchIntakeFormVm } from './page-model-batch.js';
