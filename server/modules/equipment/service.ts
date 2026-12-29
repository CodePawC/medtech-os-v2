/**
 * equipment 服务（S3-a）：医械台账（medical 可写）+ 非医疗设备/固定资产（只读视图）+ 设备详情 + 履历时间线。
 * 写操作全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务；履历同事务写入）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import { ASSET_KINDS, ASSET_KIND_LABELS, type AssetKind } from './constants.js';
import * as repo from './repository.js';
import { EquipmentCommands } from './commands.js';
import {
  buildEquipmentDetailVm,
  buildEquipmentForm,
  buildEquipmentPagination,
  buildFilterSelects,
  buildKindTabs,
  toEquipmentRowVm,
  type EquipmentDetailVm,
  type EquipmentFormVm,
  type EquipmentOptionsInput,
} from './page-model.js';
import { formatMoney, toEquipmentView, toHistoryView } from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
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

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function notFound(): AppError {
  return new AppError(ERROR_CODES.EQUIPMENT_NOT_FOUND, HTTP_STATUS.notFound, '设备台账记录不存在');
}

function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

function asAssetKind(raw: string): AssetKind {
  return (ASSET_KINDS as readonly string[]).includes(raw) ? (raw as AssetKind) : 'medical';
}

export class EquipmentService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly commands: EquipmentCommands;

  constructor(opts: EquipmentServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.commands = new EquipmentCommands(() => this.cmdDeps());
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 读 ----------

  async list(query: ListEquipmentQuery): Promise<EquipmentListResult> {
    const { rows, total } = await repo.listEquipment(this.db(), {
      q: query.q,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
      assetKind: query.assetKind,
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
    const [categories, departments, suppliers, staff] = await Promise.all([
      repo.listCategoryOptions(db),
      repo.listDepartmentOptions(db),
      repo.listSupplierOptions(db),
      repo.listStaffOptions(db),
    ]);
    return { categories, departments, suppliers, staff };
  }

  async listPage(principal: RequestPrincipal, query: EquipmentListPageQuery): Promise<Record<string, unknown>> {
    const kind = asAssetKind(query.kind);
    const filter = {
      kind,
      q: query.q,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
    };
    const [list, opts] = await Promise.all([
      this.list({
        q: query.q,
        categoryId: query.categoryId,
        departmentId: query.departmentId,
        status: query.status,
        assetKind: kind,
        page: query.page,
        pageSize: query.pageSize,
      }),
      this.options(),
    ]);
    return {
      kind,
      kindLabel: ASSET_KIND_LABELS[kind],
      kindTabs: buildKindTabs(kind),
      rows: list.items.map(toEquipmentRowVm),
      total: list.total,
      filters: {
        kind,
        q: query.q ?? '',
        categoryId: query.categoryId ?? '',
        departmentId: query.departmentId ?? '',
        status: query.status ?? '',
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
    return {
      form: buildEquipmentForm('create', null, opts, newSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.EQUIPMENT_WRITE),
      principalName: principal.displayName,
    };
  }

  async editPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const db = this.db();
    const row = await repo.findEquipmentById(db, id);
    if (!row) throw notFound();
    const equipment = toEquipmentView(row);
    if (equipment.readOnly) {
      throw new AppError(ERROR_CODES.EQUIPMENT_READONLY_ASSET, HTTP_STATUS.unprocessable, '非医疗设备/固定资产为只读视图，不支持编辑');
    }
    const opts = await this.options();
    return {
      form: buildEquipmentForm('edit', equipment, opts, newSsrKey()),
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
      remark: form.remark,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.update(principal, opts.id, { expectedVersion: opts.expectedVersion, ...common, comment: form.comment }, c);
    }
    return this.create(principal, { assetCode: form.assetCode, assetKind: 'medical', ...common }, c);
  }
}

export type { EquipmentFormVm };
