/**
 * lifecycle 通用页面 VM（列表卡片 / 详情 / 动作表单 / 分区表格）与行 VM 转换。
 * 模板只做 for 循环与布尔/字符串展示，不做状态/权限/金额判断。
 */
import type { Tone } from './view-model.js';
import type { FormFieldVm, HiddenFieldVm, PaginationVm, SelectOptionVm } from './pages-helpers.js';
import type {
  PlanRowVm,
  RecordRowVm,
  MandatoryRowVm,
  InstrumentRowVm,
  ScrapRowVm,
  LoanRowVm,
  SparePartRowVm,
} from './vm-rows.js';

export interface SubnavItem {
  href: string;
  label: string;
  current: boolean;
}

export interface FilterFieldVm {
  name: string;
  label: string;
  type: 'search' | 'select';
  value: string;
  placeholder: string;
  options: SelectOptionVm[];
}

export interface ListCardVm {
  id: string;
  title: string;
  href: string;
  statusLabel: string;
  statusTone: Tone;
  overdueLabel: string;
  badges: string[];
  kv: Array<{ label: string; value: string }>;
  editHref: string | null;
}

export interface LifecycleListVm {
  heading: string;
  lead: string;
  backHref: string;
  backLabel: string;
  subnav: SubnavItem[];
  createHref: string | null;
  createLabel: string;
  extraLinks: Array<{ href: string; label: string }>;
  filterAction: string;
  filters: FilterFieldVm[];
  cards: ListCardVm[];
  emptyText: string;
  pagination: PaginationVm;
  canWrite: boolean;
  principalName: string;
}

export interface DetailActionVm {
  key: string;
  title: string;
  description: string;
  action: string;
  submitLabel: string;
  danger: boolean;
  hiddenFields: HiddenFieldVm[];
  fields: FormFieldVm[];
}

export interface DetailSectionVm {
  title: string;
  emptyText: string;
  columns: string[];
  rows: Array<{ cells: string[] }>;
}

export interface LifecycleDetailVm {
  heading: string;
  lead: string;
  backHref: string;
  backLabel: string;
  subnav: SubnavItem[];
  idValue: string;
  version: number;
  statusLabel: string;
  statusTone: Tone;
  overdueLabel: string;
  readOnlyNotice: string;
  links: Array<{ href: string; label: string; primary: boolean }>;
  kv: Array<{ label: string; value: string }>;
  actions: DetailActionVm[];
  sections: DetailSectionVm[];
  principalName: string;
}

export const LIFECYCLE_SUBNAV: ReadonlyArray<{ href: string; label: string }> = [
  { href: '/lifecycle', label: '工作台' },
  { href: '/lifecycle/maintenance', label: '维保计划' },
  { href: '/lifecycle/maintenance/records', label: '维保记录' },
  { href: '/lifecycle/mandatory', label: '强制检定' },
  { href: '/lifecycle/instruments', label: '计量器具' },
  { href: '/lifecycle/scrap', label: '报废处置' },
  { href: '/lifecycle/loans', label: '应急调配' },
  { href: '/lifecycle/spare-parts', label: '备件库存' },
];

export function subnav(currentHref: string): SubnavItem[] {
  return LIFECYCLE_SUBNAV.map((n) => ({ href: n.href, label: n.label, current: n.href === currentHref }));
}

export function hiddenFields(expectedVersion: number | null, key: string, extra: HiddenFieldVm[] = []): HiddenFieldVm[] {
  const out: HiddenFieldVm[] = [...extra, { name: '_idempotencyKey', value: key }];
  if (expectedVersion !== null) out.push({ name: 'expectedVersion', value: String(expectedVersion) });
  return out;
}

// ---- 行 VM → 通用卡片 ----

export function planCard(r: PlanRowVm): ListCardVm {
  return {
    id: r.id, title: r.name, href: r.detailHref, statusLabel: r.statusLabel, statusTone: r.statusTone,
    overdueLabel: r.overdueLabel, badges: [r.frequencyLabel, r.id],
    kv: [{ label: '设备', value: r.equipmentLabel }, { label: '下次到期日', value: r.nextDueDate }],
    editHref: r.editHref,
  };
}

export function recordCard(r: RecordRowVm): ListCardVm {
  return {
    id: r.id, title: `${r.equipmentLabel} · ${r.maintenanceTypeLabel}`, href: `/lifecycle/maintenance/records/${r.id}`,
    statusLabel: r.statusLabel, statusTone: r.statusTone, overdueLabel: '', badges: [r.id, r.planName],
    kv: [
      { label: '实施日期', value: r.performedOn },
      { label: '实施人', value: r.performedByName },
      { label: '费用（元）', value: r.cost },
    ],
    editHref: null,
  };
}

export function mandatoryCard(r: MandatoryRowVm): ListCardVm {
  return {
    id: r.id, title: r.inspectionType, href: r.detailHref, statusLabel: r.statusLabel, statusTone: r.statusTone,
    overdueLabel: r.overdueLabel, badges: [r.id],
    kv: [{ label: '设备', value: r.equipmentLabel }, { label: '下次到期日', value: r.nextDueOn }, { label: '检定结论', value: r.resultLabel }],
    editHref: null,
  };
}

export function instrumentCard(r: InstrumentRowVm): ListCardVm {
  return {
    id: r.id, title: `${r.code} · ${r.name}`, href: r.detailHref, statusLabel: r.statusLabel, statusTone: r.statusTone,
    overdueLabel: r.overdueLabel, badges: [r.id],
    kv: [{ label: '使用科室', value: r.departmentName }, { label: '下次到期日', value: r.nextDueOn }],
    editHref: null,
  };
}

export function scrapCard(r: ScrapRowVm): ListCardVm {
  return {
    id: r.id, title: r.equipmentLabel, href: r.detailHref, statusLabel: r.statusLabel, statusTone: r.statusTone,
    overdueLabel: '', badges: [r.id],
    kv: [
      { label: '报废原因', value: r.reason },
      { label: '预估残值（元）', value: r.salvageValue },
      { label: '关联审批单', value: r.approvalId },
    ],
    editHref: null,
  };
}

export function loanCard(r: LoanRowVm): ListCardVm {
  return {
    id: r.id, title: `${r.equipmentLabel} · ${r.borrowerName}`, href: r.detailHref, statusLabel: r.statusLabel, statusTone: r.statusTone,
    overdueLabel: r.overdueLabel, badges: [r.id, r.toDepartmentName],
    kv: [{ label: '到期日', value: r.dueOn }],
    editHref: null,
  };
}

export function sparePartCard(r: SparePartRowVm): ListCardVm {
  return {
    id: r.id, title: `${r.code} · ${r.name}`, href: r.detailHref, statusLabel: r.statusLabel, statusTone: r.statusTone,
    overdueLabel: r.lowStockLabel, badges: [r.id, r.specification, r.location],
    kv: [
      { label: '当前库存', value: `${r.quantity} ${r.unit}` },
      { label: '安全库存', value: `${r.safetyStock} ${r.unit}` },
    ],
    editHref: null,
  };
}
