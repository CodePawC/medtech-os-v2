/**
 * inspections SSR 视图模型（纯函数，无 SQL）：列表卡片行、筛选选项、分页链接、表单字段元数据、详情 VM。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 * 实现按域拆分（vm-forms / vm-tasks / vm-risk）以满足单文件 ≤400 行门禁；本文件仅做聚合导出。
 */
export {
  buildPagination,
  buildPlanDetailVm,
  buildPlanFilterSelects,
  buildPlanForm,
  buildPlanPagination,
  toPlanRowVm,
  type DepartmentOptionVm,
  type EquipmentOptionVm,
  type FormFieldVm,
  type HiddenFieldVm,
  type OptionVm,
  type PaginationVm,
  type PlanDetailVm,
  type PlanFilterInput,
  type PlanFilterSelectsVm,
  type PlanFormVm,
  type PlanRowVm,
  type SelectOptionVm,
  type UserOptionVm,
} from './vm-forms.js';
export {
  buildTaskDetailVm,
  buildTaskFilterSelects,
  buildTaskForm,
  buildTaskPagination,
  toTaskRowVm,
  type TaskDetailVm,
  type TaskFilterInput,
  type TaskFilterSelectsVm,
  type TaskFormVm,
  type TaskItemVm,
  type TaskRowVm,
} from './vm-tasks.js';
export type { PlanOptionVm } from './vm-tasks.js';
export {
  buildRiskDetailVm,
  buildRiskFilterSelects,
  buildRiskForm,
  buildRiskPagination,
  toRiskRowVm,
  type RiskDetailPermissions,
  type RiskDetailVm,
  type RiskFilterInput,
  type RiskFilterSelectsVm,
  type RiskFormVm,
  type RiskRowVm,
} from './vm-risk.js';
export type { InspectionFrequency } from './constants.js';
export type { PlanView, RiskView, TaskView } from './schema.js';
