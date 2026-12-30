/** lifecycle 写命令统一出口（按域拆分：commands-maintenance.ts 维保/计量；commands-mandatory.ts 强检；commands-scrap.ts 报废；commands-loans-parts.ts 调配/备件）。 */
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type {
  ActiveStatusBody,
  CreateCalibrationBody,
  CreateInstrumentBody,
  CreateLoanBody,
  CreateMaintenanceRecordBody,
  CreateMandatoryBody,
  CreateMovementBody,
  CreateScrapBody,
  CreateSparePartBody,
  InstrumentStatusBody,
  LifecycleActionBody,
  LoanExtendBody,
  LoanLoanBody,
  LoanReturnBody,
  MaintenancePlanBody,
  MandatoryRecordBody,
  ScrapDecisionBody,
  ScrapDisposeBody,
  ScrapSubmitBody,
  UpdateInstrumentBody,
  UpdateMaintenancePlanBody,
  UpdateMandatoryBody,
  UpdateScrapBody,
  UpdateSparePartBody,
} from './schema.js';
import * as m from './commands-maintenance.js';
import * as md from './commands-mandatory.js';
import * as s from './commands-scrap.js';
import * as lp from './commands-loans-parts.js';

type Ctx = RequestCtx;
type P = RequestPrincipal;
type Out = Promise<CommandResultRef>;

export class LifecycleCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  // 维保计划 / 记录
  createMaintenancePlan(p: P, b: MaintenancePlanBody, c: Ctx): Out { return m.createMaintenancePlan(this.deps, p, b, c); }
  updateMaintenancePlan(p: P, id: string, b: UpdateMaintenancePlanBody, c: Ctx): Out { return m.updateMaintenancePlan(this.deps, p, id, b, c); }
  setMaintenancePlanStatus(p: P, id: string, b: ActiveStatusBody, c: Ctx): Out { return m.setMaintenancePlanStatus(this.deps, p, id, b, c); }
  createMaintenanceRecord(p: P, b: CreateMaintenanceRecordBody, c: Ctx): Out { return m.createMaintenanceRecord(this.deps, p, b, c); }
  cancelMaintenanceRecord(p: P, id: string, b: LifecycleActionBody, c: Ctx): Out { return m.cancelMaintenanceRecord(this.deps, p, id, b, c); }
  // 强检
  createMandatory(p: P, b: CreateMandatoryBody, c: Ctx): Out { return m.createMandatory(this.deps, p, b, c); }
  updateMandatory(p: P, id: string, b: UpdateMandatoryBody, c: Ctx): Out { return m.updateMandatory(this.deps, p, id, b, c); }
  recordMandatory(p: P, id: string, b: MandatoryRecordBody, c: Ctx): Out { return md.recordMandatory(this.deps, p, id, b, c); }
  overdueMandatory(p: P, id: string, b: LifecycleActionBody, c: Ctx): Out { return md.overdueMandatory(this.deps, p, id, b, c); }
  suspendMandatory(p: P, id: string, b: LifecycleActionBody, c: Ctx): Out { return md.suspendMandatory(this.deps, p, id, b, c); }
  resumeMandatory(p: P, id: string, b: LifecycleActionBody, c: Ctx): Out { return md.resumeMandatory(this.deps, p, id, b, c); }
  // 计量
  createInstrument(p: P, b: CreateInstrumentBody, c: Ctx): Out { return m.createInstrument(this.deps, p, b, c); }
  updateInstrument(p: P, id: string, b: UpdateInstrumentBody, c: Ctx): Out { return m.updateInstrument(this.deps, p, id, b, c); }
  setInstrumentStatus(p: P, id: string, b: InstrumentStatusBody, c: Ctx): Out { return m.setInstrumentStatus(this.deps, p, id, b, c); }
  createCalibration(p: P, id: string, b: CreateCalibrationBody, c: Ctx): Out { return m.createCalibration(this.deps, p, id, b, c); }
  // 报废
  createScrap(p: P, b: CreateScrapBody, c: Ctx): Out { return s.createScrap(this.deps, p, b, c); }
  updateScrap(p: P, id: string, b: UpdateScrapBody, c: Ctx): Out { return s.updateScrap(this.deps, p, id, b, c); }
  submitScrap(p: P, id: string, b: ScrapSubmitBody, c: Ctx): Out { return s.submitScrap(this.deps, p, id, b, c); }
  approveScrap(p: P, id: string, b: ScrapDecisionBody, c: Ctx): Out { return s.approveScrap(this.deps, p, id, b, c); }
  rejectScrap(p: P, id: string, b: ScrapDecisionBody, c: Ctx): Out { return s.rejectScrap(this.deps, p, id, b, c); }
  disposeScrap(p: P, id: string, b: ScrapDisposeBody, c: Ctx): Out { return s.disposeScrap(this.deps, p, id, b, c); }
  // 调配
  createLoan(p: P, b: CreateLoanBody, c: Ctx): Out { return lp.createLoan(this.deps, p, b, c); }
  approveLoan(p: P, id: string, b: LifecycleActionBody, c: Ctx): Out { return lp.approveLoan(this.deps, p, id, b, c); }
  loanOut(p: P, id: string, b: LoanLoanBody, c: Ctx): Out { return lp.loanOut(this.deps, p, id, b, c); }
  returnLoan(p: P, id: string, b: LoanReturnBody, c: Ctx): Out { return lp.returnLoan(this.deps, p, id, b, c); }
  extendLoan(p: P, id: string, b: LoanExtendBody, c: Ctx): Out { return lp.extendLoan(this.deps, p, id, b, c); }
  cancelLoan(p: P, id: string, b: LifecycleActionBody, c: Ctx): Out { return lp.cancelLoan(this.deps, p, id, b, c); }
  // 备件
  createSparePart(p: P, b: CreateSparePartBody, c: Ctx): Out { return lp.createSparePart(this.deps, p, b, c); }
  updateSparePart(p: P, id: string, b: UpdateSparePartBody, c: Ctx): Out { return lp.updateSparePart(this.deps, p, id, b, c); }
  setSparePartStatus(p: P, id: string, b: ActiveStatusBody, c: Ctx): Out { return lp.setSparePartStatus(this.deps, p, id, b, c); }
  createMovement(p: P, id: string, b: CreateMovementBody, c: Ctx): Out { return lp.createMovement(this.deps, p, id, b, c); }
}
