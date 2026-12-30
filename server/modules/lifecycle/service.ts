/**
 * lifecycle 服务（S5-a）：设备全生命周期（维保/强检/计量/报废/调配/备件库存）。
 * 读走 repository*；写全部委托 LifecycleCommands（runCommand：事务+行锁+乐观锁+幂等+审计/outbox 同事务）。
 * SSR 页面装配见 ssr-views*.ts；构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import * as instRepo from './repository-instruments.js';
import * as ops from './repository-ops.js';
import * as parts from './repository-parts.js';
import { LifecycleCommands } from './commands.js';
import {
  toCalibrationView,
  toInstrumentView,
  toLoanEventView,
  toLoanView,
  toMaintenancePlanView,
  toMaintenanceRecordView,
  toMandatoryView,
  toMovementView,
  toScrapView,
  toSparePartView,
} from './view-model.js';
import * as ssrCore from './ssr-core.js';
import * as ssrOps from './ssr-ops.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type { LifecycleSsrHost } from './ssr-host.js';
import type {
  ActiveStatusBody, CreateCalibrationBody, CreateInstrumentBody, CreateLoanBody, CreateMaintenanceRecordBody,
  CreateMandatoryBody, CreateMovementBody, CreateScrapBody, CreateSparePartBody, InstrumentStatusBody, LifecycleActionBody,
  ListInstrumentsQuery, ListLoansQuery, ListMaintenancePlansQuery, ListMaintenanceRecordsQuery, ListMandatoryQuery,
  ListMovementsQuery, ListScrapQuery, ListSparePartsQuery, LoanExtendBody, LoanLoanBody, LoanReturnBody,
  MaintenancePlanBody, MandatoryRecordBody, ScrapDecisionBody, ScrapDisposeBody, ScrapSubmitBody, UpdateInstrumentBody,
  UpdateMaintenancePlanBody, UpdateMandatoryBody, UpdateScrapBody, UpdateSparePartBody,
} from './schema.js';
import type {
  CalibrationRecordView, LoanEventView, LoanView, MaintenancePlanView, MaintenanceRecordView, MandatoryInspectionView,
  MeasuringInstrumentView, MovementView, ScrapRequestView, SparePartView,
} from './schema-views.js';

export interface LifecycleServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}
export interface ListResult<T> {
  readonly items: T[];
  readonly total: number;
}
export interface WriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}
export interface LoanDetailResult {
  readonly item: LoanView;
  readonly events: LoanEventView[];
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function notFound(message: string): AppError {
  return new AppError(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export class LifecycleService implements LifecycleSsrHost {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly commands: LifecycleCommands;

  constructor(opts: LifecycleServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.commands = new LifecycleCommands(() => this.cmdDeps());
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db_(), broadcast: this.broadcast } : { pool: this.db_() };
  }

  db(): pg.Pool {
    return this.pool;
  }

  private db_(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  canWrite(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.LIFECYCLE_WRITE);
  }

  // ================= 维保计划 =================

  async listMaintenancePlans(query: ListMaintenancePlansQuery): Promise<ListResult<MaintenancePlanView>> {
    const { rows, total } = await repo.listMaintenancePlans(this.db_(), {
      q: query.q, equipmentId: query.equipmentId, status: query.status, frequency: query.frequency,
      limit: query.pageSize, offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toMaintenancePlanView(r)), total };
  }

  async getMaintenancePlan(id: string): Promise<MaintenancePlanView> {
    const row = await repo.findMaintenancePlanById(this.db_(), id);
    if (!row) throw notFound('维保计划不存在');
    return toMaintenancePlanView(row);
  }

  async createMaintenancePlan(p: RequestPrincipal, body: MaintenancePlanBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MaintenancePlanView>> {
    const res = await this.commands.createMaintenancePlan(p, body, ctx);
    return { item: await this.getMaintenancePlan(res.id), replayed: res.replayed };
  }

  async updateMaintenancePlan(p: RequestPrincipal, id: string, body: UpdateMaintenancePlanBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MaintenancePlanView>> {
    const res = await this.commands.updateMaintenancePlan(p, id, body, ctx);
    return { item: await this.getMaintenancePlan(res.id), replayed: res.replayed };
  }

  async setMaintenancePlanStatus(p: RequestPrincipal, id: string, body: ActiveStatusBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MaintenancePlanView>> {
    const res = await this.commands.setMaintenancePlanStatus(p, id, body, ctx);
    return { item: await this.getMaintenancePlan(res.id), replayed: res.replayed };
  }

  // ================= 维保记录 =================

  async listMaintenanceRecords(query: ListMaintenanceRecordsQuery): Promise<ListResult<MaintenanceRecordView>> {
    const { rows, total } = await repo.listMaintenanceRecords(this.db_(), {
      q: query.q, equipmentId: query.equipmentId, planId: query.planId, status: query.status,
      limit: query.pageSize, offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toMaintenanceRecordView), total };
  }

  async getMaintenanceRecord(id: string): Promise<MaintenanceRecordView> {
    const row = await repo.findMaintenanceRecordById(this.db_(), id);
    if (!row) throw notFound('维保记录不存在');
    return toMaintenanceRecordView(row);
  }

  async createMaintenanceRecord(p: RequestPrincipal, body: CreateMaintenanceRecordBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MaintenanceRecordView>> {
    const res = await this.commands.createMaintenanceRecord(p, body, ctx);
    return { item: await this.getMaintenanceRecord(res.id), replayed: res.replayed };
  }

  async cancelMaintenanceRecord(p: RequestPrincipal, id: string, body: LifecycleActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MaintenanceRecordView>> {
    const res = await this.commands.cancelMaintenanceRecord(p, id, body, ctx);
    return { item: await this.getMaintenanceRecord(res.id), replayed: res.replayed };
  }

  // ================= 强检 =================

  async listMandatory(query: ListMandatoryQuery): Promise<ListResult<MandatoryInspectionView>> {
    const { rows, total } = await repo.listMandatory(this.db_(), {
      q: query.q, equipmentId: query.equipmentId, status: query.status, limit: query.pageSize, offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toMandatoryView(r)), total };
  }

  async getMandatory(id: string): Promise<MandatoryInspectionView> {
    const row = await repo.findMandatoryById(this.db_(), id);
    if (!row) throw notFound('强检记录不存在');
    return toMandatoryView(row);
  }

  async createMandatory(p: RequestPrincipal, body: CreateMandatoryBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MandatoryInspectionView>> {
    const res = await this.commands.createMandatory(p, body, ctx);
    return { item: await this.getMandatory(res.id), replayed: res.replayed };
  }

  async updateMandatory(p: RequestPrincipal, id: string, body: UpdateMandatoryBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MandatoryInspectionView>> {
    const res = await this.commands.updateMandatory(p, id, body, ctx);
    return { item: await this.getMandatory(res.id), replayed: res.replayed };
  }

  async recordMandatory(p: RequestPrincipal, id: string, body: MandatoryRecordBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MandatoryInspectionView>> {
    const res = await this.commands.recordMandatory(p, id, body, ctx);
    return { item: await this.getMandatory(res.id), replayed: res.replayed };
  }

  async mandatoryAction(p: RequestPrincipal, id: string, action: 'overdue' | 'suspend' | 'resume', body: LifecycleActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MandatoryInspectionView>> {
    const run = action === 'overdue' ? this.commands.overdueMandatory : action === 'suspend' ? this.commands.suspendMandatory : this.commands.resumeMandatory;
    const res = await run.call(this.commands, p, id, body, ctx);
    return { item: await this.getMandatory(res.id), replayed: res.replayed };
  }

  // ================= 计量器具 =================

  async listInstruments(query: ListInstrumentsQuery): Promise<ListResult<MeasuringInstrumentView>> {
    const { rows, total } = await instRepo.listInstruments(this.db_(), {
      q: query.q, equipmentId: query.equipmentId, departmentId: query.departmentId, status: query.status,
      limit: query.pageSize, offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toInstrumentView(r)), total };
  }

  async getInstrument(id: string): Promise<MeasuringInstrumentView> {
    const row = await instRepo.findInstrumentById(this.db_(), id);
    if (!row) throw notFound('计量器具不存在');
    return toInstrumentView(row);
  }

  async createInstrument(p: RequestPrincipal, body: CreateInstrumentBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MeasuringInstrumentView>> {
    const res = await this.commands.createInstrument(p, body, ctx);
    return { item: await this.getInstrument(res.id), replayed: res.replayed };
  }

  async updateInstrument(p: RequestPrincipal, id: string, body: UpdateInstrumentBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MeasuringInstrumentView>> {
    const res = await this.commands.updateInstrument(p, id, body, ctx);
    return { item: await this.getInstrument(res.id), replayed: res.replayed };
  }

  async setInstrumentStatus(p: RequestPrincipal, id: string, body: InstrumentStatusBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MeasuringInstrumentView>> {
    const res = await this.commands.setInstrumentStatus(p, id, body, ctx);
    return { item: await this.getInstrument(res.id), replayed: res.replayed };
  }

  async listCalibrations(instrumentId: string, page = 1, pageSize = 20): Promise<ListResult<CalibrationRecordView>> {
    const inst = await instRepo.findInstrumentById(this.db_(), instrumentId);
    if (!inst) throw notFound('计量器具不存在');
    const { rows, total } = await instRepo.listCalibrations(this.db_(), instrumentId, pageSize, (page - 1) * pageSize);
    return { items: rows.map(toCalibrationView), total };
  }

  async createCalibration(p: RequestPrincipal, instrumentId: string, body: CreateCalibrationBody, ctx: RequestCtx = {}): Promise<WriteOutcome<CalibrationRecordView>> {
    const res = await this.commands.createCalibration(p, instrumentId, body, ctx);
    const row = await instRepo.findCalibrationById(this.db_(), res.id);
    if (!row) throw notFound('校准记录不存在');
    return { item: toCalibrationView(row), replayed: res.replayed };
  }

  // ================= 报废申请 =================

  async listScrap(query: ListScrapQuery): Promise<ListResult<ScrapRequestView>> {
    const { rows, total } = await ops.listScrapRequests(this.db_(), {
      q: query.q, equipmentId: query.equipmentId, status: query.status, limit: query.pageSize, offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toScrapView), total };
  }

  async getScrap(id: string): Promise<ScrapRequestView> {
    const row = await ops.findScrapRequestById(this.db_(), id);
    if (!row) throw notFound('报废申请不存在');
    return toScrapView(row);
  }

  async createScrap(p: RequestPrincipal, body: CreateScrapBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ScrapRequestView>> {
    const res = await this.commands.createScrap(p, body, ctx);
    return { item: await this.getScrap(res.id), replayed: res.replayed };
  }

  async updateScrap(p: RequestPrincipal, id: string, body: UpdateScrapBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ScrapRequestView>> {
    const res = await this.commands.updateScrap(p, id, body, ctx);
    return { item: await this.getScrap(res.id), replayed: res.replayed };
  }

  async submitScrap(p: RequestPrincipal, id: string, body: ScrapSubmitBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ScrapRequestView>> {
    const res = await this.commands.submitScrap(p, id, body, ctx);
    return { item: await this.getScrap(res.id), replayed: res.replayed };
  }

  async decideScrap(p: RequestPrincipal, id: string, decision: 'approved' | 'rejected', body: ScrapDecisionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ScrapRequestView>> {
    const res = decision === 'approved' ? await this.commands.approveScrap(p, id, body, ctx) : await this.commands.rejectScrap(p, id, body, ctx);
    return { item: await this.getScrap(res.id), replayed: res.replayed };
  }

  async disposeScrap(p: RequestPrincipal, id: string, body: ScrapDisposeBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ScrapRequestView>> {
    const res = await this.commands.disposeScrap(p, id, body, ctx);
    return { item: await this.getScrap(res.id), replayed: res.replayed };
  }

  // ================= 借用 / 应急调配 =================

  async listLoans(query: ListLoansQuery): Promise<ListResult<LoanView>> {
    const { rows, total } = await ops.listLoans(this.db_(), {
      q: query.q, equipmentId: query.equipmentId, status: query.status, limit: query.pageSize, offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toLoanView(r)), total };
  }

  async getLoan(id: string): Promise<LoanView> {
    const row = await ops.findLoanById(this.db_(), id);
    if (!row) throw notFound('借用/调配单不存在');
    return toLoanView(row);
  }

  async loanEvents(id: string): Promise<LoanEventView[]> {
    const rows = await ops.listLoanEvents(this.db_(), id);
    return rows.map(toLoanEventView);
  }

  async createLoan(p: RequestPrincipal, body: CreateLoanBody, ctx: RequestCtx = {}): Promise<WriteOutcome<LoanView>> {
    const res = await this.commands.createLoan(p, body, ctx);
    return { item: await this.getLoan(res.id), replayed: res.replayed };
  }

  async loanAction(p: RequestPrincipal, id: string, action: 'approve' | 'cancel', body: LifecycleActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<LoanView>> {
    const res = action === 'approve' ? await this.commands.approveLoan(p, id, body, ctx) : await this.commands.cancelLoan(p, id, body, ctx);
    return { item: await this.getLoan(res.id), replayed: res.replayed };
  }

  async loanOut(p: RequestPrincipal, id: string, body: LoanLoanBody, ctx: RequestCtx = {}): Promise<WriteOutcome<LoanView>> {
    const res = await this.commands.loanOut(p, id, body, ctx);
    return { item: await this.getLoan(res.id), replayed: res.replayed };
  }

  async returnLoan(p: RequestPrincipal, id: string, body: LoanReturnBody, ctx: RequestCtx = {}): Promise<WriteOutcome<LoanView>> {
    const res = await this.commands.returnLoan(p, id, body, ctx);
    return { item: await this.getLoan(res.id), replayed: res.replayed };
  }

  async extendLoan(p: RequestPrincipal, id: string, body: LoanExtendBody, ctx: RequestCtx = {}): Promise<WriteOutcome<LoanView>> {
    const res = await this.commands.extendLoan(p, id, body, ctx);
    return { item: await this.getLoan(res.id), replayed: res.replayed };
  }

  // ================= 备件目录 / 库存 =================

  async listSpareParts(query: ListSparePartsQuery): Promise<ListResult<SparePartView>> {
    const { rows, total } = await parts.listSpareParts(this.db_(), {
      q: query.q, status: query.status, lowStock: query.lowStock === 'true' ? true : query.lowStock === 'false' ? false : undefined,
      limit: query.pageSize, offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toSparePartView), total };
  }

  async getSparePart(id: string): Promise<SparePartView> {
    const row = await parts.findSparePartById(this.db_(), id);
    if (!row) throw notFound('备件不存在');
    return toSparePartView(row);
  }

  async createSparePart(p: RequestPrincipal, body: CreateSparePartBody, ctx: RequestCtx = {}): Promise<WriteOutcome<SparePartView>> {
    const res = await this.commands.createSparePart(p, body, ctx);
    return { item: await this.getSparePart(res.id), replayed: res.replayed };
  }

  async updateSparePart(p: RequestPrincipal, id: string, body: UpdateSparePartBody, ctx: RequestCtx = {}): Promise<WriteOutcome<SparePartView>> {
    const res = await this.commands.updateSparePart(p, id, body, ctx);
    return { item: await this.getSparePart(res.id), replayed: res.replayed };
  }

  async setSparePartStatus(p: RequestPrincipal, id: string, body: ActiveStatusBody, ctx: RequestCtx = {}): Promise<WriteOutcome<SparePartView>> {
    const res = await this.commands.setSparePartStatus(p, id, body, ctx);
    return { item: await this.getSparePart(res.id), replayed: res.replayed };
  }

  async listMovements(partId: string | undefined, query: ListMovementsQuery): Promise<ListResult<MovementView>> {
    const { rows, total } = await parts.listMovements(this.db_(), partId, query.pageSize, (query.page - 1) * query.pageSize);
    return { items: rows.map(toMovementView), total };
  }

  async createMovement(p: RequestPrincipal, partId: string, body: CreateMovementBody, ctx: RequestCtx = {}): Promise<WriteOutcome<MovementView>> {
    const res = await this.commands.createMovement(p, partId, body, ctx);
    const row = await parts.findMovementById(this.db_(), res.id);
    if (!row) throw notFound('备件流水不存在');
    return { item: toMovementView(row), replayed: res.replayed };
  }

  // ================= SSR 页面（委托 ssr-core / ssr-ops） =================

  workbenchPage(p: RequestPrincipal) { return ssrCore.workbenchPage(this, p); }
  maintenancePage(p: RequestPrincipal, q: Parameters<typeof ssrCore.maintenancePage>[2]) { return ssrCore.maintenancePage(this, p, q); }
  maintenanceNewPage(p: RequestPrincipal) { return ssrCore.maintenanceNewPage(this, p); }
  saveMaintenancePlanForm(p: RequestPrincipal, f: Parameters<typeof ssrCore.saveMaintenancePlanForm>[2], o: { id?: string; expectedVersion?: number }, c?: RequestCtx) { return ssrCore.saveMaintenancePlanForm(this, p, f, o, c); }
  maintenancePlanDetailPage(p: RequestPrincipal, id: string) { return ssrCore.maintenancePlanDetailPage(this, p, id); }
  maintenanceRecordNewPage(p: RequestPrincipal, preset?: { planId?: string }) { return ssrCore.maintenanceRecordNewPage(this, p, preset); }
  saveMaintenanceRecordForm(p: RequestPrincipal, f: Parameters<typeof ssrCore.saveMaintenanceRecordForm>[2], c?: RequestCtx) { return ssrCore.saveMaintenanceRecordForm(this, p, f, c); }
  mandatoryPage(p: RequestPrincipal, q: Parameters<typeof ssrCore.mandatoryPage>[2]) { return ssrCore.mandatoryPage(this, p, q); }
  mandatoryNewPage(p: RequestPrincipal) { return ssrCore.mandatoryNewPage(this, p); }
  mandatoryDetailPage(p: RequestPrincipal, id: string) { return ssrCore.mandatoryDetailPage(this, p, id); }
  saveMandatoryForm(p: RequestPrincipal, f: Parameters<typeof ssrCore.saveMandatoryForm>[2], o: { id?: string; expectedVersion?: number }, c?: RequestCtx) { return ssrCore.saveMandatoryForm(this, p, f, o, c); }
  instrumentsPage(p: RequestPrincipal, q: Parameters<typeof ssrCore.instrumentsPage>[2]) { return ssrCore.instrumentsPage(this, p, q); }
  instrumentNewPage(p: RequestPrincipal) { return ssrCore.instrumentNewPage(this, p); }
  instrumentDetailPage(p: RequestPrincipal, id: string) { return ssrCore.instrumentDetailPage(this, p, id); }
  saveInstrumentForm(p: RequestPrincipal, f: Parameters<typeof ssrCore.saveInstrumentForm>[2], o: { id?: string; expectedVersion?: number }, c?: RequestCtx) { return ssrCore.saveInstrumentForm(this, p, f, o, c); }
  scrapPage(p: RequestPrincipal, q: Parameters<typeof ssrOps.scrapPage>[2]) { return ssrOps.scrapPage(this, p, q); }
  scrapNewPage(p: RequestPrincipal) { return ssrOps.scrapNewPage(this, p); }
  scrapDetailPage(p: RequestPrincipal, id: string) { return ssrOps.scrapDetailPage(this, p, id); }
  saveScrapForm(p: RequestPrincipal, f: Parameters<typeof ssrOps.saveScrapForm>[2], o: { id?: string; expectedVersion?: number }, c?: RequestCtx) { return ssrOps.saveScrapForm(this, p, f, o, c); }
  loansPage(p: RequestPrincipal, q: Parameters<typeof ssrOps.loansPage>[2]) { return ssrOps.loansPage(this, p, q); }
  loanNewPage(p: RequestPrincipal) { return ssrOps.loanNewPage(this, p); }
  loanDetailPage(p: RequestPrincipal, id: string) { return ssrOps.loanDetailPage(this, p, id); }
  saveLoanForm(p: RequestPrincipal, f: Parameters<typeof ssrOps.saveLoanForm>[2], c?: RequestCtx) { return ssrOps.saveLoanForm(this, p, f, c); }
  sparePartsPage(p: RequestPrincipal, q: Parameters<typeof ssrOps.sparePartsPage>[2]) { return ssrOps.sparePartsPage(this, p, q); }
  sparePartNewPage(p: RequestPrincipal) { return ssrOps.sparePartNewPage(this, p); }
  sparePartDetailPage(p: RequestPrincipal, id: string) { return ssrOps.sparePartDetailPage(this, p, id); }
  saveSparePartForm(p: RequestPrincipal, f: Parameters<typeof ssrOps.saveSparePartForm>[2], o: { id?: string; expectedVersion?: number }, c?: RequestCtx) { return ssrOps.saveSparePartForm(this, p, f, o, c); }
}
