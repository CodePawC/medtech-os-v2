/**
 * ssr-core / ssr-ops / ssr-kit / ssr-options 所需的 lifecycle 服务能力（结构化类型）。
 * 由 LifecycleService 实现；单独定义以避免 service ↔ ssr-* 循环依赖。
 */
import type pg from 'pg';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { RequestCtx } from './types.js';
import type {
  CalibrationRecordView,
  LoanEventView,
  LoanView,
  MaintenancePlanView,
  MaintenanceRecordView,
  MandatoryInspectionView,
  MeasuringInstrumentView,
  MovementView,
  ScrapRequestView,
  SparePartView,
} from './schema-views.js';
import type {
  CreateCalibrationBody,
  CreateInstrumentBody,
  CreateLoanBody,
  CreateMaintenanceRecordBody,
  CreateMandatoryBody,
  CreateMovementBody,
  CreateScrapBody,
  CreateSparePartBody,
  ListInstrumentsQuery,
  ListLoansQuery,
  ListMaintenancePlansQuery,
  ListMaintenanceRecordsQuery,
  ListMandatoryQuery,
  ListMovementsQuery,
  ListScrapQuery,
  ListSparePartsQuery,
  LifecycleActionBody,
  MaintenancePlanBody,
  MandatoryRecordBody,
  UpdateInstrumentBody,
  UpdateMaintenancePlanBody,
  UpdateMandatoryBody,
  UpdateScrapBody,
  UpdateSparePartBody,
} from './schema-api.js';

export interface SsrList<T> {
  readonly items: T[];
  readonly total: number;
}

export interface SsrWrite<T> {
  readonly item: T;
  readonly replayed: boolean;
}

export interface LifecycleSsrHost {
  db(): pg.Pool;
  canWrite(principal: RequestPrincipal): boolean;

  listMaintenancePlans(query: ListMaintenancePlansQuery): Promise<SsrList<MaintenancePlanView>>;
  getMaintenancePlan(id: string): Promise<MaintenancePlanView>;
  createMaintenancePlan(p: RequestPrincipal, body: MaintenancePlanBody, ctx?: RequestCtx): Promise<SsrWrite<MaintenancePlanView>>;
  updateMaintenancePlan(p: RequestPrincipal, id: string, body: UpdateMaintenancePlanBody, ctx?: RequestCtx): Promise<SsrWrite<MaintenancePlanView>>;

  listMaintenanceRecords(query: ListMaintenanceRecordsQuery): Promise<SsrList<MaintenanceRecordView>>;
  getMaintenanceRecord(id: string): Promise<MaintenanceRecordView>;
  createMaintenanceRecord(p: RequestPrincipal, body: CreateMaintenanceRecordBody, ctx?: RequestCtx): Promise<SsrWrite<MaintenanceRecordView>>;

  listMandatory(query: ListMandatoryQuery): Promise<SsrList<MandatoryInspectionView>>;
  getMandatory(id: string): Promise<MandatoryInspectionView>;
  createMandatory(p: RequestPrincipal, body: CreateMandatoryBody, ctx?: RequestCtx): Promise<SsrWrite<MandatoryInspectionView>>;
  updateMandatory(p: RequestPrincipal, id: string, body: UpdateMandatoryBody, ctx?: RequestCtx): Promise<SsrWrite<MandatoryInspectionView>>;
  recordMandatory(p: RequestPrincipal, id: string, body: MandatoryRecordBody, ctx?: RequestCtx): Promise<SsrWrite<MandatoryInspectionView>>;
  mandatoryAction(p: RequestPrincipal, id: string, action: 'overdue' | 'suspend' | 'resume', body: LifecycleActionBody, ctx?: RequestCtx): Promise<SsrWrite<MandatoryInspectionView>>;

  listInstruments(query: ListInstrumentsQuery): Promise<SsrList<MeasuringInstrumentView>>;
  getInstrument(id: string): Promise<MeasuringInstrumentView>;
  createInstrument(p: RequestPrincipal, body: CreateInstrumentBody, ctx?: RequestCtx): Promise<SsrWrite<MeasuringInstrumentView>>;
  updateInstrument(p: RequestPrincipal, id: string, body: UpdateInstrumentBody, ctx?: RequestCtx): Promise<SsrWrite<MeasuringInstrumentView>>;
  listCalibrations(instrumentId: string, page?: number, pageSize?: number): Promise<SsrList<CalibrationRecordView>>;
  createCalibration(p: RequestPrincipal, instrumentId: string, body: CreateCalibrationBody, ctx?: RequestCtx): Promise<SsrWrite<CalibrationRecordView>>;

  listScrap(query: ListScrapQuery): Promise<SsrList<ScrapRequestView>>;
  getScrap(id: string): Promise<ScrapRequestView>;
  createScrap(p: RequestPrincipal, body: CreateScrapBody, ctx?: RequestCtx): Promise<SsrWrite<ScrapRequestView>>;
  updateScrap(p: RequestPrincipal, id: string, body: UpdateScrapBody, ctx?: RequestCtx): Promise<SsrWrite<ScrapRequestView>>;

  listLoans(query: ListLoansQuery): Promise<SsrList<LoanView>>;
  getLoan(id: string): Promise<LoanView>;
  loanEvents(id: string): Promise<LoanEventView[]>;
  createLoan(p: RequestPrincipal, body: CreateLoanBody, ctx?: RequestCtx): Promise<SsrWrite<LoanView>>;

  listSpareParts(query: ListSparePartsQuery): Promise<SsrList<SparePartView>>;
  getSparePart(id: string): Promise<SparePartView>;
  createSparePart(p: RequestPrincipal, body: CreateSparePartBody, ctx?: RequestCtx): Promise<SsrWrite<SparePartView>>;
  updateSparePart(p: RequestPrincipal, id: string, body: UpdateSparePartBody, ctx?: RequestCtx): Promise<SsrWrite<SparePartView>>;
  listMovements(partId: string | undefined, query: ListMovementsQuery): Promise<SsrList<MovementView>>;
  createMovement(p: RequestPrincipal, partId: string, body: CreateMovementBody, ctx?: RequestCtx): Promise<SsrWrite<MovementView>>;
}
