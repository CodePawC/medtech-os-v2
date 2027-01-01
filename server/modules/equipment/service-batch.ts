/**
 * equipment 入库批次服务（从 service.ts 拆出，控制单文件行数；被 EquipmentService 委托调用）：
 * - 读：listBatches / getBatch / batchFormOptions；
 * - 写（全部走 BatchCommands → runCommand：事务 + 行锁 + 乐观锁 + 幂等 + 审计/outbox 同事务）：
 *   createBatch / completeBatch / cancelBatch / intakeBatch；
 * - SSR 页面 VM：batchListPage / batchNewPage / batchDetailPage / saveBatchForm / batchIntakeForm。
 * 构造不访问 DB（延迟到请求时通过 getDb 取 pool，单测不传 pool 也能装配）。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import { BatchCommands } from './commands-batch.js';
import {
  buildBatchDetailVm,
  buildBatchFilterSelects,
  buildBatchFormVm,
  buildBatchPagination,
  toBatchRowVm,
  type BatchFormOptions,
} from './page-model-batch.js';
import { toEquipmentRowVm } from './page-model.js';
import * as repo from './repository.js';
import * as batchRepo from './repository-batch.js';
import { parseIntakeRows, type BatchForm, type BatchListPageQuery, type BatchListQuery, type BatchView, type CreateBatchBody, type IntakeBatchBody } from './schema-batch.js';
import { batchNotFound, newSsrKey } from './batch-shared.js';
import type { BatchListResult, BatchWriteOutcome } from './batch-shared.js';
import type { CommandDeps, RequestCtx } from './types.js';
import { formatMoney, toBatchView, toEquipmentView } from './view-model.js';

export class EquipmentBatchService {
  private readonly getDb: () => pg.Pool;
  private readonly commands: BatchCommands;

  constructor(getDb: () => pg.Pool, getCmdDeps: () => CommandDeps) {
    this.getDb = getDb;
    this.commands = new BatchCommands(getCmdDeps);
  }

  // ---------- 读 ----------

  async listBatches(query: BatchListQuery): Promise<BatchListResult> {
    const { rows, total } = await batchRepo.listBatches(this.getDb(), {
      q: query.q,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toBatchView), total };
  }

  async getBatch(id: string): Promise<BatchView> {
    const row = await batchRepo.findBatchById(this.getDb(), id);
    if (!row) throw batchNotFound();
    return toBatchView(row);
  }

  // ---------- 写 ----------

  async createBatch(principal: RequestPrincipal, body: CreateBatchBody, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    const res = await this.commands.create(principal, body, ctx);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async completeBatch(principal: RequestPrincipal, id: string, expectedVersion: number, comment: string, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    const res = await this.commands.complete(principal, id, expectedVersion, comment, ctx);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async cancelBatch(principal: RequestPrincipal, id: string, expectedVersion: number, comment: string, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    const res = await this.commands.cancel(principal, id, expectedVersion, comment, ctx);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async intakeBatch(principal: RequestPrincipal, id: string, body: IntakeBatchBody, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.commands.intake(principal, id, body, c);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  // ---------- SSR 页面视图模型 ----------

  async batchListPage(principal: RequestPrincipal, query: BatchListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.listBatches({ q: query.q, status: query.status, page: query.page, pageSize: query.pageSize });
    const filter = { q: query.q, status: query.status };
    return {
      rows: list.items.map((b) => toBatchRowVm(b, formatMoney(b.totalAmount) || '¥0.00')),
      total: list.total,
      filters: { q: query.q ?? '', status: query.status ?? '' },
      selects: buildBatchFilterSelects(filter),
      pagination: buildBatchPagination({ ...filter, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite: hasPermission(principal, PERMISSIONS.EQUIPMENT_WRITE),
      principalName: principal.displayName,
    };
  }

  async batchNewPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const opts = await this.batchFormOptions();
    return {
      form: buildBatchFormVm(opts, newSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.EQUIPMENT_WRITE),
      principalName: principal.displayName,
    };
  }

  async batchDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const db = this.getDb();
    const row = await batchRepo.findBatchById(db, id);
    if (!row) throw batchNotFound();
    const batch = toBatchView(row);
    const { rows } = await repo.listEquipment(db, { intakeBatchId: id, limit: 200, offset: 0 });
    const equipment = rows.map(toEquipmentView).map(toEquipmentRowVm);
    const canWrite = hasPermission(principal, PERMISSIONS.EQUIPMENT_WRITE);
    const vm = buildBatchDetailVm({
      batch,
      equipment,
      canWrite,
      totalAmountLabel: formatMoney(batch.totalAmount) || '¥0.00',
      keySeed: newSsrKey(),
    });
    return { ...vm };
  }

  /** SSR 新建批次：创建草稿批次（rowsText 非空时由页面在创建后调用 batchIntakeForm 一并入库）。 */
  async saveBatchForm(principal: RequestPrincipal, form: BatchForm, ctx: RequestCtx = {}): Promise<{ item: BatchView; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const created = await this.createBatch(
      principal,
      {
        batchNo: form.batchNo === '' ? undefined : form.batchNo,
        intakeDate: form.intakeDate,
        supplierId: form.supplierId === '' ? null : form.supplierId,
        departmentId: form.departmentId === '' ? null : form.departmentId,
        remark: form.remark,
      },
      c,
    );
    return { item: created.item, replayed: created.replayed };
  }

  /** 批量入库表单：解析 rowsText → rows 后走 intakeBatch；解析失败抛 400 VALIDATION_ERROR（带行号）。 */
  async batchIntakeForm(principal: RequestPrincipal, id: string, rowsText: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<BatchWriteOutcome> {
    const parsed = parseIntakeRows(rowsText);
    if (!parsed.ok) {
      const first = parsed.errors[0]!;
      const msg = first.line > 0 ? `第 ${first.line} 行：${first.message}` : first.message;
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, msg, { row: first.line, field: first.field, errors: parsed.errors });
    }
    return this.intakeBatch(principal, id, { rows: parsed.rows, expectedVersion }, ctx);
  }

  /** SSR 新建表单回显：当前表单选项。 */
  async batchFormOptions(): Promise<BatchFormOptions> {
    const db = this.getDb();
    const [departments, suppliers] = await Promise.all([repo.listDepartmentOptions(db), repo.listSupplierOptions(db)]);
    return { departments, suppliers };
  }
}
