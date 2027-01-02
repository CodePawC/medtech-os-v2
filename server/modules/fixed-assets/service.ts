/**
 * fixed-assets 服务层：卡片 / 履历 / 折旧 / 变更 / 盘点 / 导入 / 对账 读写编排（薄封装：命令写 + 视图读）。
 * 写操作全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as cardRepo from './repository-cards.js';
import * as batchRepo from './repository-cards-batch.js';
import * as changeRepo from './repository-changes.js';
import * as invRepo from './repository-inventories.js';
import * as impRepo from './repository-imports.js';
import * as recRepo from './repository-reconciliations.js';
import { CardCommands } from './commands-cards.js';
import { BatchDepreciationCommands } from './commands-depreciation-batch.js';
import { ChangeCommands } from './commands-changes.js';
import { InventoryCommands } from './commands-inventories.js';
import { ImportCommands } from './commands-imports.js';
import { ReconciliationCommands } from './commands-reconciliations.js';
import * as exportSvc from './service-export.js';
import type { FixedAssetsCsvExport } from './service-export.js';
import {
  toAssetView, toChangeView, toDepreciationView, toHistoryView, toImportBatchView,
  toImportRowView, toInventoryItemView, toInventoryView, toReconciliationView,
} from './view-model.js';
import { assetNotFound, changeNotFound, importBatchNotFound, inventoryNotFound, reconciliationNotFound } from './command-helpers.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  AssetStatusBody, AssetView, BatchDepreciateBody, BatchDepreciateResult, ChangeDecisionBody, ChangeView,
  CreateAssetBody, CreateChangeBody, CreateImportBatchBody, CreateInventoryBody, CreateReconciliationBody,
  DepreciateBody, DepreciationView, ExportAssetsQuery, HistoryView, ImportActionBody, ImportBatchView, ImportRowView,
  InventoryActionBody, InventoryItemCheckBody, InventoryItemView, InventoryView, ListAssetsQuery,
  ListChangesQuery, ListImportBatchesQuery, ListInventoriesQuery, ListReconciliationsQuery,
  ReconciliationActionBody, ReconciliationView, UpdateAssetBody,
} from './schema.js';

export interface FixedAssetsServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface ListResult<T> {
  readonly items: T[];
  readonly total: number;
}

export interface AssetDetailResult {
  readonly item: AssetView;
  readonly entries: DepreciationView[];
}

export interface AssetHistoryResult {
  readonly items: HistoryView[];
}

export interface InventoryDetailResult {
  readonly item: InventoryView;
  readonly items: InventoryItemView[];
}

export interface ImportBatchDetailResult {
  readonly item: ImportBatchView;
  readonly rows: ImportRowView[];
}

export interface WriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}

export type { CommandDeps, FixedAssetsCsvExport, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

export class FixedAssetsService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly cardCommands: CardCommands;
  private readonly batchDepreciationCommands: BatchDepreciationCommands;
  private readonly changeCommands: ChangeCommands;
  private readonly inventoryCommands: InventoryCommands;
  private readonly importCommands: ImportCommands;
  private readonly reconciliationCommands: ReconciliationCommands;

  constructor(opts: FixedAssetsServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    const deps = (): CommandDeps => this.cmdDeps();
    this.cardCommands = new CardCommands(deps);
    this.batchDepreciationCommands = new BatchDepreciationCommands(deps);
    this.changeCommands = new ChangeCommands(deps);
    this.inventoryCommands = new InventoryCommands(deps);
    this.importCommands = new ImportCommands(deps);
    this.reconciliationCommands = new ReconciliationCommands(deps);
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 卡片 ----------

  async listAssets(_principal: RequestPrincipal, query: ListAssetsQuery): Promise<ListResult<AssetView>> {
    const { rows, total } = await cardRepo.listAssets(this.db(), {
      q: query.q,
      category: query.category,
      status: query.status,
      usingDepartment: query.usingDepartment,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toAssetView(r)), total };
  }

  async getAsset(_principal: RequestPrincipal, id: string): Promise<AssetView> {
    const row = await cardRepo.findAssetById(this.db(), id);
    if (!row) throw assetNotFound();
    return toAssetView(row);
  }

  async getAssetDetail(principal: RequestPrincipal, id: string): Promise<AssetDetailResult> {
    const item = await this.getAsset(principal, id);
    const entries = await cardRepo.listDepreciationByAsset(this.db(), id);
    return { item, entries: entries.map((r) => toDepreciationView(r)) };
  }

  async getAssetHistory(principal: RequestPrincipal, id: string): Promise<AssetHistoryResult> {
    const asset = await cardRepo.findAssetById(this.db(), id);
    if (!asset) throw assetNotFound();
    const rows = await cardRepo.listHistoryByAsset(this.db(), id);
    return { items: rows.map((r) => toHistoryView(r)) };
  }

  async listAssetHistoryForPage(principal: RequestPrincipal, id: string): Promise<HistoryView[]> {
    return (await this.getAssetHistory(principal, id)).items;
  }

  async createAsset(principal: RequestPrincipal, body: CreateAssetBody, ctx: RequestCtx = {}): Promise<WriteOutcome<AssetView>> {
    const res = await this.cardCommands.create(principal, body, ctx);
    return { item: await this.getAsset(principal, res.id), replayed: res.replayed };
  }

  async updateAsset(principal: RequestPrincipal, id: string, body: UpdateAssetBody, ctx: RequestCtx = {}): Promise<WriteOutcome<AssetView>> {
    const res = await this.cardCommands.update(principal, id, body, ctx);
    return { item: await this.getAsset(principal, res.id), replayed: res.replayed };
  }

  async changeAssetStatus(principal: RequestPrincipal, id: string, body: AssetStatusBody, ctx: RequestCtx = {}): Promise<WriteOutcome<AssetView>> {
    const res = await this.cardCommands.changeStatus(principal, id, body, ctx);
    return { item: await this.getAsset(principal, res.id), replayed: res.replayed };
  }

  // ---------- 折旧 ----------

  async depreciate(principal: RequestPrincipal, id: string, body: DepreciateBody, ctx: RequestCtx = {}): Promise<WriteOutcome<DepreciationView>> {
    const res = await this.cardCommands.depreciate(principal, id, body, ctx);
    const row = await cardRepo.findDepreciationById(this.db(), res.id);
    if (!row) throw new AppError(ERROR_CODES.FINANCE_DEPRECIATION_NOT_FOUND, HTTP_STATUS.notFound, '折旧计提记录不存在');
    return { item: toDepreciationView(row), replayed: res.replayed };
  }

  async listAssetDepreciations(principal: RequestPrincipal, id: string): Promise<DepreciationView[]> {
    await this.getAsset(principal, id);
    const rows = await cardRepo.listDepreciationByAsset(this.db(), id);
    return rows.map((r) => toDepreciationView(r));
  }

  /** 批量计提折旧（单事务；返回完整批次结果，幂等重放原样返回）。 */
  async depreciateBatch(principal: RequestPrincipal, body: BatchDepreciateBody, ctx: RequestCtx = {}): Promise<WriteOutcome<BatchDepreciateResult>> {
    const res = await this.batchDepreciationCommands.batch(principal, body, ctx);
    return { item: res.result, replayed: res.replayed };
  }

  /** 列表汇总条（与 listAssets 同筛选）：卡片数 + 原值/累计折旧/账面净值合计。 */
  async assetsSummary(
    _principal: RequestPrincipal,
    query: Pick<ListAssetsQuery, 'q' | 'category' | 'status' | 'usingDepartment'>,
  ): Promise<batchRepo.AssetsSummary> {
    return batchRepo.summarizeAssets(this.db(), {
      q: query.q,
      category: query.category,
      status: query.status,
      usingDepartment: query.usingDepartment,
    });
  }

  /** 卡片台账 CSV 导出（与列表同筛选口径 q/分类/状态/使用科室，不分页；shared/csv 清洗/转义/BOM/下载头）。 */
  async exportAssets(_principal: RequestPrincipal, query: ExportAssetsQuery, now: Date = new Date()): Promise<FixedAssetsCsvExport> {
    return exportSvc.exportAssets(this.db(), query, now);
  }

  // ---------- 变更申请 ----------

  async listChanges(_principal: RequestPrincipal, query: ListChangesQuery): Promise<ListResult<ChangeView>> {
    const { rows, total } = await changeRepo.listChanges(this.db(), {
      q: query.q,
      assetId: query.assetId ?? undefined,
      changeType: query.changeType,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toChangeView(r)), total };
  }

  async getChange(_principal: RequestPrincipal, id: string): Promise<ChangeView> {
    const row = await changeRepo.findChangeById(this.db(), id);
    if (!row) throw changeNotFound();
    return toChangeView(row);
  }

  async listAssetChanges(_principal: RequestPrincipal, assetId: string): Promise<ChangeView[]> {
    const rows = await changeRepo.listChangesByAsset(this.db(), assetId);
    return rows.map((r) => toChangeView(r));
  }

  async createChange(principal: RequestPrincipal, body: CreateChangeBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ChangeView>> {
    const res = await this.changeCommands.create(principal, body, ctx);
    return { item: await this.getChange(principal, res.id), replayed: res.replayed };
  }

  async approveChange(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ChangeView>> {
    const res = await this.changeCommands.approve(principal, id, body, ctx);
    return { item: await this.getChange(principal, res.id), replayed: res.replayed };
  }

  async rejectChange(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ChangeView>> {
    const res = await this.changeCommands.reject(principal, id, body, ctx);
    return { item: await this.getChange(principal, res.id), replayed: res.replayed };
  }

  async cancelChange(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ChangeView>> {
    const res = await this.changeCommands.cancel(principal, id, body, ctx);
    return { item: await this.getChange(principal, res.id), replayed: res.replayed };
  }

  // ---------- 盘点单 ----------

  async listInventories(_principal: RequestPrincipal, query: ListInventoriesQuery): Promise<ListResult<InventoryView>> {
    const { rows, total } = await invRepo.listInventories(this.db(), {
      q: query.q,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toInventoryView(r)), total };
  }

  async getInventory(_principal: RequestPrincipal, id: string): Promise<InventoryView> {
    const row = await invRepo.findInventoryById(this.db(), id);
    if (!row) throw inventoryNotFound();
    return toInventoryView(row);
  }

  async getInventoryDetail(principal: RequestPrincipal, id: string): Promise<InventoryDetailResult> {
    const item = await this.getInventory(principal, id);
    const rows = await invRepo.listInventoryItems(this.db(), id);
    return { item, items: rows.map((r) => toInventoryItemView(r)) };
  }

  async createInventory(principal: RequestPrincipal, body: CreateInventoryBody, ctx: RequestCtx = {}): Promise<WriteOutcome<InventoryView>> {
    const res = await this.inventoryCommands.create(principal, body, ctx);
    return { item: await this.getInventory(principal, res.id), replayed: res.replayed };
  }

  async startInventory(principal: RequestPrincipal, id: string, body: InventoryActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<InventoryView>> {
    const res = await this.inventoryCommands.start(principal, id, body, ctx);
    return { item: await this.getInventory(principal, res.id), replayed: res.replayed };
  }

  async checkInventoryItem(
    principal: RequestPrincipal,
    id: string,
    itemId: number,
    body: InventoryItemCheckBody,
    ctx: RequestCtx = {},
  ): Promise<WriteOutcome<InventoryItemView>> {
    const res = await this.inventoryCommands.checkItem(principal, id, itemId, body, ctx);
    const row = await invRepo.findInventoryItemById(this.db(), id, itemId);
    if (!row) throw inventoryNotFound('盘点明细不存在');
    return { item: toInventoryItemView(row), replayed: res.replayed };
  }

  async completeInventory(principal: RequestPrincipal, id: string, body: InventoryActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<InventoryView>> {
    const res = await this.inventoryCommands.complete(principal, id, body, ctx);
    return { item: await this.getInventory(principal, res.id), replayed: res.replayed };
  }

  async cancelInventory(principal: RequestPrincipal, id: string, body: InventoryActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<InventoryView>> {
    const res = await this.inventoryCommands.cancel(principal, id, body, ctx);
    return { item: await this.getInventory(principal, res.id), replayed: res.replayed };
  }

  // ---------- 导入批次 ----------

  async listImportBatches(_principal: RequestPrincipal, query: ListImportBatchesQuery): Promise<ListResult<ImportBatchView>> {
    const { rows, total } = await impRepo.listImportBatches(this.db(), {
      q: query.q,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toImportBatchView(r)), total };
  }

  async getImportBatch(_principal: RequestPrincipal, id: string): Promise<ImportBatchView> {
    const row = await impRepo.findImportBatchById(this.db(), id);
    if (!row) throw importBatchNotFound();
    return toImportBatchView(row);
  }

  async getImportBatchDetail(principal: RequestPrincipal, id: string): Promise<ImportBatchDetailResult> {
    const item = await this.getImportBatch(principal, id);
    const rows = await impRepo.listImportRows(this.db(), id);
    return { item, rows: rows.map((r) => toImportRowView(r)) };
  }

  async createImportBatch(principal: RequestPrincipal, body: CreateImportBatchBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ImportBatchView>> {
    const res = await this.importCommands.create(principal, body, ctx);
    return { item: await this.getImportBatch(principal, res.id), replayed: res.replayed };
  }

  async processImportBatch(principal: RequestPrincipal, id: string, body: ImportActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ImportBatchView>> {
    const res = await this.importCommands.process(principal, id, body, ctx);
    return { item: await this.getImportBatch(principal, res.id), replayed: res.replayed };
  }

  async cancelImportBatch(principal: RequestPrincipal, id: string, body: ImportActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ImportBatchView>> {
    const res = await this.importCommands.cancel(principal, id, body, ctx);
    return { item: await this.getImportBatch(principal, res.id), replayed: res.replayed };
  }

  // ---------- 对账单 ----------

  async listReconciliations(_principal: RequestPrincipal, query: ListReconciliationsQuery): Promise<ListResult<ReconciliationView>> {
    const { rows, total } = await recRepo.listReconciliations(this.db(), {
      q: query.q,
      period: query.period,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toReconciliationView(r)), total };
  }

  async getReconciliation(_principal: RequestPrincipal, id: string): Promise<ReconciliationView> {
    const row = await recRepo.findReconciliationById(this.db(), id);
    if (!row) throw reconciliationNotFound();
    return toReconciliationView(row);
  }

  async createReconciliation(principal: RequestPrincipal, body: CreateReconciliationBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ReconciliationView>> {
    const res = await this.reconciliationCommands.create(principal, body, ctx);
    return { item: await this.getReconciliation(principal, res.id), replayed: res.replayed };
  }

  async computeReconciliation(principal: RequestPrincipal, id: string, body: ReconciliationActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ReconciliationView>> {
    const res = await this.reconciliationCommands.compute(principal, id, body, ctx);
    return { item: await this.getReconciliation(principal, res.id), replayed: res.replayed };
  }

  async closeReconciliation(principal: RequestPrincipal, id: string, body: ReconciliationActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ReconciliationView>> {
    const res = await this.reconciliationCommands.close(principal, id, body, ctx);
    return { item: await this.getReconciliation(principal, res.id), replayed: res.replayed };
  }

  async cancelReconciliation(principal: RequestPrincipal, id: string, body: ReconciliationActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ReconciliationView>> {
    const res = await this.reconciliationCommands.cancel(principal, id, body, ctx);
    return { item: await this.getReconciliation(principal, res.id), replayed: res.replayed };
  }

  /** 对账明细 CSV 导出（对账单信息 + 汇总 + 逐卡台账/财务口径与差异；复用 compute 口径；不存在 404）。 */
  async exportReconciliationDetail(_principal: RequestPrincipal, id: string, now: Date = new Date()): Promise<FixedAssetsCsvExport> {
    return exportSvc.exportReconciliationDetail(this.db(), id, now);
  }

  // ---------- 权限辅助（页面用） ----------

  canWriteFixedAssets(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.FIXED_ASSET_WRITE);
  }
}
