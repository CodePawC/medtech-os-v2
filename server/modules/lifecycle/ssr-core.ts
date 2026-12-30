/**
 * lifecycle SSR 页面视图模型装配 barrel（一）：维保计划/记录、强检、计量器具/校准。
 * 实际实现拆分为 ssr-maint.ts（≤400 行）与 ssr-med.ts（≤400 行）。
 */
export {
  workbenchPage,
  maintenancePage,
  maintenanceNewPage,
  maintenanceEditPage,
  saveMaintenancePlanForm,
  maintenancePlanDetailPage,
  maintenanceRecordNewPage,
  saveMaintenanceRecordForm,
  maintenanceRecordsPage,
  maintenanceRecordDetailPage,
} from './ssr-maint.js';
export {
  mandatoryPage,
  mandatoryNewPage,
  mandatoryEditPage,
  saveMandatoryForm,
  mandatoryDetailPage,
  instrumentsPage,
  instrumentNewPage,
  instrumentEditPage,
  saveInstrumentForm,
  instrumentDetailPage,
  saveCalibrationForm,
} from './ssr-med.js';
