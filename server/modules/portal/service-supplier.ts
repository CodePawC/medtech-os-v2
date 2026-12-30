/**
 * portal 供应商协同服务（按供应商身份隔离）：院内管理侧（portal:read/write）+ 供应商自助侧（portal:supplier）。
 * 所有按供应商隔离的读取都显式带 supplier_id（院内管理传入 SUP-… 主键；供应商自助使用服务端解析的 binding.supplierId）；
 * 按 id 取单条后校验 supplier_id 归属，跨供应商一律 404 PORTAL_NOT_FOUND（不泄露存在性）。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import * as supplierRepo from './repository-supplier.js';
import { PortalSupplierCommands } from './commands-supplier-part2.js';
import { shanghaiToday, toContractView, toFeedbackView, toInvoiceView, toMessageView, toOrderView, toQualificationView, toSupplierProfileView } from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx, SupplierBinding } from './types.js';
import type {
  ContractView,
  FeedbackView,
  InvoiceView,
  MessageView,
  OrderView,
  QualificationView,
  SupplierProfileView,
} from './schema.js';
import type {
  CreateContractBody,
  CreateInvoiceBody,
  CreateOrderBody,
  HandleFeedbackBody,
  InvoiceTransitionBody,
  OrderTransitionBody,
  ReplyMessageBody,
} from './schema-supplier.js';
import type {
  SupplierFeedbackCreate,
  SupplierInvoiceCreate,
  SupplierMessageCreate,
  SupplierQualificationCreate,
} from './schema-supplier.js';

export interface PortalSupplierServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface SupplierListResult<T> {
  readonly items: T[];
  readonly total: number;
}

export interface SupplierWriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}

function portalNotFound(message: string): AppError {
  return new AppError(ERROR_CODES.PORTAL_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export class PortalSupplierService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly commands: PortalSupplierCommands;

  constructor(opts: PortalSupplierServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.commands = new PortalSupplierCommands(() => this.cmdDeps());
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 订单 ----------

  async listOrders(f: { supplierId?: string; status?: string; q?: string; limit: number; offset: number }): Promise<SupplierListResult<OrderView>> {
    const { rows, total } = await supplierRepo.listOrders(this.db(), f);
    return { items: rows.map(toOrderView), total };
  }

  async getOrderForSupplier(supplierId: string, id: string): Promise<OrderView> {
    const row = await supplierRepo.findOrderById(this.db(), id);
    if (!row || row.supplier_id !== supplierId) throw portalNotFound('订单不存在');
    return toOrderView(row);
  }

  async createOrder(principal: RequestPrincipal, body: CreateOrderBody, ctx: RequestCtx = {}): Promise<SupplierWriteOutcome<OrderView>> {
    const res = await this.commands.createOrder(principal, body, ctx);
    return { item: await this.getOrderForSupplier(body.supplierId, res.id), replayed: res.replayed };
  }

  async transitionOrder(principal: RequestPrincipal, id: string, body: OrderTransitionBody, ctx: RequestCtx = {}, scopeSupplierId?: string): Promise<SupplierWriteOutcome<OrderView>> {
    if (scopeSupplierId !== undefined) await this.getOrderForSupplier(scopeSupplierId, id);
    const res = await this.commands.transitionOrder(principal, id, body, ctx);
    return { item: await this.getOrderAny(id), replayed: res.replayed };
  }

  private async getOrderAny(id: string): Promise<OrderView> {
    const row = await supplierRepo.findOrderById(this.db(), id);
    if (!row) throw portalNotFound('订单不存在');
    return toOrderView(row);
  }

  // ---------- 合同 ----------

  async listContracts(f: { supplierId?: string; status?: string; q?: string; limit: number; offset: number }): Promise<SupplierListResult<ContractView>> {
    const { rows, total } = await supplierRepo.listContracts(this.db(), f);
    return { items: rows.map(toContractView), total };
  }

  async createContract(principal: RequestPrincipal, body: CreateContractBody, ctx: RequestCtx = {}): Promise<SupplierWriteOutcome<ContractView>> {
    const res = await this.commands.createContract(principal, body, ctx);
    const row = await supplierRepo.findContractById(this.db(), res.id);
    if (!row) throw portalNotFound('合同不存在');
    return { item: toContractView(row), replayed: res.replayed };
  }

  // ---------- 发票 ----------

  async listInvoices(f: { supplierId?: string; status?: string; q?: string; limit: number; offset: number }): Promise<SupplierListResult<InvoiceView>> {
    const { rows, total } = await supplierRepo.listInvoices(this.db(), f);
    return { items: rows.map(toInvoiceView), total };
  }

  async getInvoiceForSupplier(supplierId: string, id: string): Promise<InvoiceView> {
    const row = await supplierRepo.findInvoiceById(this.db(), id);
    if (!row || row.supplier_id !== supplierId) throw portalNotFound('发票不存在');
    return toInvoiceView(row);
  }

  async submitInvoice(principal: RequestPrincipal, supplierId: string, body: CreateInvoiceBody | SupplierInvoiceCreate, ctx: RequestCtx = {}): Promise<SupplierWriteOutcome<InvoiceView>> {
    const res = await this.commands.submitInvoice(principal, supplierId, body, ctx);
    return { item: await this.getInvoiceForSupplier(supplierId, res.id), replayed: res.replayed };
  }

  async transitionInvoice(principal: RequestPrincipal, id: string, body: InvoiceTransitionBody, ctx: RequestCtx = {}): Promise<SupplierWriteOutcome<InvoiceView>> {
    const res = await this.commands.transitionInvoice(principal, id, body, ctx);
    const row = await supplierRepo.findInvoiceById(this.db(), res.id);
    if (!row) throw portalNotFound('发票不存在');
    return { item: toInvoiceView(row), replayed: res.replayed };
  }

  // ---------- 留言 ----------

  async listMessages(f: { supplierId?: string; parentId?: string | null; rootsOnly?: boolean; limit: number; offset: number }): Promise<SupplierListResult<MessageView>> {
    const { rows, total } = await supplierRepo.listMessages(this.db(), f);
    return { items: rows.map(toMessageView), total };
  }

  async getMessageForSupplier(supplierId: string, id: string): Promise<MessageView> {
    const row = await supplierRepo.findMessageById(this.db(), id);
    if (!row || row.supplier_id !== supplierId) throw portalNotFound('留言不存在');
    return toMessageView(row);
  }

  async postMessage(principal: RequestPrincipal, supplierId: string, senderType: 'supplier' | 'staff', body: SupplierMessageCreate | { category: string; subject: string; body: string }, ctx: RequestCtx = {}): Promise<SupplierWriteOutcome<MessageView>> {
    const res = await this.commands.postMessage(principal, supplierId, senderType, body, ctx);
    return { item: await this.getMessageForSupplier(supplierId, res.id), replayed: res.replayed };
  }

  async replyMessage(principal: RequestPrincipal, rootId: string, senderType: 'supplier' | 'staff', body: ReplyMessageBody, ctx: RequestCtx = {}, scopeSupplierId?: string): Promise<SupplierWriteOutcome<MessageView>> {
    if (scopeSupplierId !== undefined) await this.getMessageForSupplier(scopeSupplierId, rootId);
    const res = await this.commands.replyMessage(principal, rootId, senderType, body, ctx);
    const row = await supplierRepo.findMessageById(this.db(), res.id);
    if (!row) throw portalNotFound('留言不存在');
    return { item: toMessageView(row), replayed: res.replayed };
  }

  // ---------- 反馈 ----------

  async listFeedback(f: { supplierId?: string; status?: string; limit: number; offset: number }): Promise<SupplierListResult<FeedbackView>> {
    const { rows, total } = await supplierRepo.listFeedback(this.db(), f);
    return { items: rows.map(toFeedbackView), total };
  }

  async getFeedbackForSupplier(supplierId: string, id: string): Promise<FeedbackView> {
    const row = await supplierRepo.findFeedbackById(this.db(), id);
    if (!row || row.supplier_id !== supplierId) throw portalNotFound('反馈不存在');
    return toFeedbackView(row);
  }

  async submitFeedback(principal: RequestPrincipal, supplierId: string, body: SupplierFeedbackCreate, ctx: RequestCtx = {}): Promise<SupplierWriteOutcome<FeedbackView>> {
    const res = await this.commands.submitFeedback(principal, supplierId, body, ctx);
    return { item: await this.getFeedbackForSupplier(supplierId, res.id), replayed: res.replayed };
  }

  async handleFeedback(principal: RequestPrincipal, id: string, body: HandleFeedbackBody, ctx: RequestCtx = {}): Promise<SupplierWriteOutcome<FeedbackView>> {
    const res = await this.commands.handleFeedback(principal, id, body, ctx);
    const row = await supplierRepo.findFeedbackById(this.db(), res.id);
    if (!row) throw portalNotFound('反馈不存在');
    return { item: toFeedbackView(row), replayed: res.replayed };
  }

  // ---------- 资质（供应商自助；院内管理在 PortalService） ----------

  async createOwnQualification(principal: RequestPrincipal, binding: SupplierBinding, body: SupplierQualificationCreate, ctx: RequestCtx = {}): Promise<SupplierWriteOutcome<QualificationView>> {
    const res = await this.commands.createQualification(principal, binding.supplierId, body, ctx);
    const row = await supplierRepo.findQualificationById(this.db(), res.id);
    if (!row) throw portalNotFound('资质不存在');
    return { item: toQualificationView(row, shanghaiToday()), replayed: res.replayed };
  }

  async supplierProfile(binding: SupplierBinding): Promise<SupplierProfileView> {
    const row = await supplierRepo.findSupplierProfileBySupplierId(this.db(), binding.supplierId);
    if (!row) throw portalNotFound('供应商协同档案不存在');
    return toSupplierProfileView(row);
  }


}
