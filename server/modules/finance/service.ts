/**
 * finance 服务（S5-b）：合同台账与变更 / 发票登记与核验流转 / 预算编制与执行 / 固定资产卡片 / 月度折旧计提。
 * 写操作全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import * as bRepo from './repository-budget.js';
import { ContractCommands } from './commands-contract.js';
import { InvoiceCommands } from './commands-invoice.js';
import { BudgetCommands } from './commands-budget.js';
import { AssetCommands } from './commands-asset.js';
import { DepreciationCommands } from './commands-depreciation.js';
import {
  toAssetView,
  toBudgetView,
  toContractChangeView,
  toContractView,
  toDepreciationView,
  toInvoiceView,
} from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  AccrueDepreciationBody,
  AssetView,
  BudgetExecutionBody,
  BudgetStatusBody,
  BudgetView,
  ContractChangeView,
  ContractStatusBody,
  ContractView,
  CreateAssetBody,
  CreateBudgetBody,
  CreateContractBody,
  CreateContractChangeBody,
  CreateInvoiceBody,
  DepreciationView,
  InvoiceStatusBody,
  InvoiceView,
  ListAssetsQuery,
  ListBudgetsQuery,
  ListContractsQuery,
  ListDepreciationQuery,
  ListInvoicesQuery,
  UpdateAssetBody,
  UpdateBudgetBody,
  UpdateContractBody,
  UpdateInvoiceBody,
} from './schema.js';

export interface FinanceServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface ListResult<T> {
  readonly items: T[];
  readonly total: number;
}

export interface ContractDetailResult {
  readonly item: ContractView;
  readonly changes: ContractChangeView[];
  readonly invoices: InvoiceView[];
}

export interface AssetDetailResult {
  readonly item: AssetView;
  readonly entries: DepreciationView[];
}

export interface WriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

export class FinanceService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly contractCommands: ContractCommands;
  private readonly invoiceCommands: InvoiceCommands;
  private readonly budgetCommands: BudgetCommands;
  private readonly assetCommands: AssetCommands;
  private readonly depreciationCommands: DepreciationCommands;

  constructor(opts: FinanceServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    const deps = (): CommandDeps => this.cmdDeps();
    this.contractCommands = new ContractCommands(deps);
    this.invoiceCommands = new InvoiceCommands(deps);
    this.budgetCommands = new BudgetCommands(deps);
    this.assetCommands = new AssetCommands(deps);
    this.depreciationCommands = new DepreciationCommands(deps);
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 合同 ----------

  async listContracts(_principal: RequestPrincipal, query: ListContractsQuery): Promise<ListResult<ContractView>> {
    const { rows, total } = await repo.listContracts(this.db(), {
      q: query.q,
      contractType: query.contractType,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toContractView(r)), total };
  }

  async getContract(_principal: RequestPrincipal, id: string): Promise<ContractView> {
    const row = await repo.findContractById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.FINANCE_CONTRACT_NOT_FOUND, HTTP_STATUS.notFound, '合同不存在');
    return toContractView(row);
  }

  async getContractDetail(principal: RequestPrincipal, id: string): Promise<ContractDetailResult> {
    const item = await this.getContract(principal, id);
    const [changes, invoices] = await Promise.all([repo.listContractChanges(this.db(), id), repo.listInvoicesByContract(this.db(), id)]);
    return { item, changes: changes.map(toContractChangeView), invoices: invoices.map(toInvoiceView) };
  }

  async createContract(principal: RequestPrincipal, body: CreateContractBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ContractView>> {
    const res = await this.contractCommands.create(principal, body, ctx);
    return { item: await this.getContract(principal, res.id), replayed: res.replayed };
  }

  async updateContract(principal: RequestPrincipal, id: string, body: UpdateContractBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ContractView>> {
    const res = await this.contractCommands.update(principal, id, body, ctx);
    return { item: await this.getContract(principal, res.id), replayed: res.replayed };
  }

  async changeContractStatus(principal: RequestPrincipal, id: string, body: ContractStatusBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ContractView>> {
    const res = await this.contractCommands.changeStatus(principal, id, body, ctx);
    return { item: await this.getContract(principal, res.id), replayed: res.replayed };
  }

  async createContractChange(
    principal: RequestPrincipal,
    contractId: string,
    body: CreateContractChangeBody,
    ctx: RequestCtx = {},
  ): Promise<WriteOutcome<ContractChangeView>> {
    const res = await this.contractCommands.createChange(principal, contractId, body, ctx);
    const row = await repo.findContractChangeById(this.db(), contractId, res.id);
    if (!row) throw new AppError(ERROR_CODES.FINANCE_CONTRACT_CHANGE_NOT_FOUND, HTTP_STATUS.notFound, '合同变更记录不存在');
    return { item: toContractChangeView(row), replayed: res.replayed };
  }

  // ---------- 发票 ----------

  async listInvoices(_principal: RequestPrincipal, query: ListInvoicesQuery): Promise<ListResult<InvoiceView>> {
    const { rows, total } = await repo.listInvoices(this.db(), {
      q: query.q,
      direction: query.direction,
      status: query.status,
      contractId: query.contractId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toInvoiceView), total };
  }

  async getInvoice(_principal: RequestPrincipal, id: string): Promise<InvoiceView> {
    const row = await repo.findInvoiceById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.FINANCE_INVOICE_NOT_FOUND, HTTP_STATUS.notFound, '发票不存在');
    return toInvoiceView(row);
  }

  async createInvoice(principal: RequestPrincipal, body: CreateInvoiceBody, ctx: RequestCtx = {}): Promise<WriteOutcome<InvoiceView>> {
    const res = await this.invoiceCommands.create(principal, body, ctx);
    return { item: await this.getInvoice(principal, res.id), replayed: res.replayed };
  }

  async updateInvoice(principal: RequestPrincipal, id: string, body: UpdateInvoiceBody, ctx: RequestCtx = {}): Promise<WriteOutcome<InvoiceView>> {
    const res = await this.invoiceCommands.update(principal, id, body, ctx);
    return { item: await this.getInvoice(principal, res.id), replayed: res.replayed };
  }

  async changeInvoiceStatus(principal: RequestPrincipal, id: string, body: InvoiceStatusBody, ctx: RequestCtx = {}): Promise<WriteOutcome<InvoiceView>> {
    const res = await this.invoiceCommands.changeStatus(principal, id, body, ctx);
    return { item: await this.getInvoice(principal, res.id), replayed: res.replayed };
  }

  // ---------- 预算 ----------

  async listBudgets(_principal: RequestPrincipal, query: ListBudgetsQuery): Promise<ListResult<BudgetView>> {
    const { rows, total } = await bRepo.listBudgets(this.db(), {
      q: query.q,
      year: query.year,
      category: query.category,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toBudgetView), total };
  }

  async getBudget(_principal: RequestPrincipal, id: string): Promise<BudgetView> {
    const row = await bRepo.findBudgetById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.FINANCE_BUDGET_NOT_FOUND, HTTP_STATUS.notFound, '预算不存在');
    return toBudgetView(row);
  }

  async createBudget(principal: RequestPrincipal, body: CreateBudgetBody, ctx: RequestCtx = {}): Promise<WriteOutcome<BudgetView>> {
    const res = await this.budgetCommands.create(principal, body, ctx);
    return { item: await this.getBudget(principal, res.id), replayed: res.replayed };
  }

  async updateBudget(principal: RequestPrincipal, id: string, body: UpdateBudgetBody, ctx: RequestCtx = {}): Promise<WriteOutcome<BudgetView>> {
    const res = await this.budgetCommands.update(principal, id, body, ctx);
    return { item: await this.getBudget(principal, res.id), replayed: res.replayed };
  }

  async changeBudgetStatus(principal: RequestPrincipal, id: string, body: BudgetStatusBody, ctx: RequestCtx = {}): Promise<WriteOutcome<BudgetView>> {
    const res = await this.budgetCommands.changeStatus(principal, id, body, ctx);
    return { item: await this.getBudget(principal, res.id), replayed: res.replayed };
  }

  async recordBudgetExecution(principal: RequestPrincipal, id: string, body: BudgetExecutionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<BudgetView>> {
    const res = await this.budgetCommands.recordExecution(principal, id, body, ctx);
    return { item: await this.getBudget(principal, res.id), replayed: res.replayed };
  }

  // ---------- 固定资产 ----------

  async listAssets(_principal: RequestPrincipal, query: ListAssetsQuery): Promise<ListResult<AssetView>> {
    const { rows, total } = await bRepo.listAssets(this.db(), {
      q: query.q,
      category: query.category,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toAssetView), total };
  }

  async getAsset(_principal: RequestPrincipal, id: string): Promise<AssetView> {
    const row = await bRepo.findAssetById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.FINANCE_ASSET_NOT_FOUND, HTTP_STATUS.notFound, '固定资产不存在');
    return toAssetView(row);
  }

  async getAssetDetail(principal: RequestPrincipal, id: string): Promise<AssetDetailResult> {
    const item = await this.getAsset(principal, id);
    const entries = await bRepo.listDepreciationByAsset(this.db(), id);
    return { item, entries: entries.map(toDepreciationView) };
  }

  async createAsset(principal: RequestPrincipal, body: CreateAssetBody, ctx: RequestCtx = {}): Promise<WriteOutcome<AssetView>> {
    const res = await this.assetCommands.create(principal, body, ctx);
    return { item: await this.getAsset(principal, res.id), replayed: res.replayed };
  }

  async updateAsset(principal: RequestPrincipal, id: string, body: UpdateAssetBody, ctx: RequestCtx = {}): Promise<WriteOutcome<AssetView>> {
    const res = await this.assetCommands.update(principal, id, body, ctx);
    return { item: await this.getAsset(principal, res.id), replayed: res.replayed };
  }

  // ---------- 折旧 ----------

  async listDepreciation(_principal: RequestPrincipal, query: ListDepreciationQuery): Promise<ListResult<DepreciationView>> {
    const { rows, total } = await bRepo.listDepreciationEntries(this.db(), {
      assetId: query.assetId,
      period: query.period,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toDepreciationView), total };
  }

  async getDepreciation(_principal: RequestPrincipal, id: string): Promise<DepreciationView> {
    const row = await bRepo.findDepreciationById(this.db(), id);
    if (!row) throw new AppError(ERROR_CODES.FINANCE_DEPRECIATION_NOT_FOUND, HTTP_STATUS.notFound, '折旧计提记录不存在');
    return toDepreciationView(row);
  }

  async accrueDepreciation(principal: RequestPrincipal, body: AccrueDepreciationBody, ctx: RequestCtx = {}): Promise<WriteOutcome<DepreciationView>> {
    const res = await this.depreciationCommands.accrue(principal, body, ctx);
    return { item: await this.getDepreciation(principal, res.id), replayed: res.replayed };
  }

  // ---------- 权限辅助（页面用） ----------

  canWriteFinance(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.FINANCE_WRITE);
  }
}
