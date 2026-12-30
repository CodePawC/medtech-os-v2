/**
 * lifecycle SSR 页面装配公共工具：列表页 VM、详情页动作/分区、动作表单字段。
 * 页面函数集中在 ssr-core.ts（维保/强检/计量）与 ssr-ops.ts（报废/调配/备件）。
 */
import { randomUUID } from 'node:crypto';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { LifecycleSsrHost } from './ssr-host.js';
import {
  LIFECYCLE_ACTIVE_STATUSES,
  LIFECYCLE_ACTIVE_STATUS_LABELS,
  LIFECYCLE_DISPOSAL_METHODS,
  LIFECYCLE_DISPOSAL_METHOD_LABELS,
} from './constants.js';
import { fld, selectField, type FormFieldVm, type HiddenFieldVm } from './pages-helpers.js';
import { subnav, type DetailActionVm, type FilterFieldVm, type LifecycleDetailVm, type LifecycleListVm, type ListCardVm } from './vm-cards.js';
import { statusOptions, toOptions } from './vm-rows.js';

export interface ListPageInput {
  readonly heading: string;
  readonly lead: string;
  readonly basePath: string;
  readonly currentHref: string;
  readonly backHref: string;
  readonly backLabel: string;
  readonly createHref: string | null;
  readonly createLabel: string;
  readonly extraLinks?: Array<{ href: string; label: string }>;
  readonly filters: FilterFieldVm[];
  readonly cards: ListCardVm[];
  readonly emptyText: string;
  readonly pagination: LifecycleListVm['pagination'];
  readonly canWrite: boolean;
  readonly principalName: string;
}

export function listPageVm(i: ListPageInput): Record<string, unknown> {
  const vm: LifecycleListVm = {
    heading: i.heading,
    lead: i.lead,
    backHref: i.backHref,
    backLabel: i.backLabel,
    subnav: subnav(i.currentHref),
    createHref: i.createHref,
    createLabel: i.createLabel,
    extraLinks: i.extraLinks ?? [],
    filterAction: i.basePath,
    filters: i.filters,
    cards: i.cards,
    emptyText: i.emptyText,
    pagination: i.pagination,
    canWrite: i.canWrite,
    principalName: i.principalName,
  };
  return { list: vm, ...vm };
}

export function searchFilter(name: string, label: string, value: string, placeholder: string): FilterFieldVm {
  return { name, label, type: 'search', value, placeholder, options: [] };
}

export function selectFilter(name: string, label: string, value: string, options: FilterFieldVm['options']): FilterFieldVm {
  return { name, label, type: 'select', value, placeholder: '', options };
}

export function filterSelect(map: Record<string, string>, values: readonly string[], current: string, allLabel = '全部'): FilterFieldVm['options'] {
  return statusOptions(map, values, allLabel).map((o) => ({ ...o, selected: o.value === current }));
}

export function filtersQ(params: Record<string, string | undefined>): Record<string, string | undefined> {
  return params;
}

export interface DetailPageInput {
  readonly heading: string;
  readonly lead: string;
  readonly currentHref: string;
  readonly backHref: string;
  readonly backLabel: string;
  readonly idValue: string;
  readonly version: number;
  readonly statusLabel: string;
  readonly statusTone: LifecycleDetailVm['statusTone'];
  readonly overdueLabel?: string;
  readonly readOnlyNotice?: string;
  readonly links?: LifecycleDetailVm['links'];
  readonly kv: Array<{ label: string; value: string }>;
  readonly actions?: DetailActionVm[];
  readonly sections?: LifecycleDetailVm['sections'];
  readonly principalName: string;
}

export function detailPageVm(i: DetailPageInput): Record<string, unknown> {
  const vm: LifecycleDetailVm = {
    heading: i.heading,
    lead: i.lead,
    backHref: i.backHref,
    backLabel: i.backLabel,
    subnav: subnav(i.currentHref),
    idValue: i.idValue,
    version: i.version,
    statusLabel: i.statusLabel,
    statusTone: i.statusTone,
    overdueLabel: i.overdueLabel ?? '',
    readOnlyNotice: i.readOnlyNotice ?? '',
    links: i.links ?? [],
    kv: i.kv,
    actions: i.actions ?? [],
    sections: i.sections ?? [],
    principalName: i.principalName,
  };
  return { detail: vm, ...vm };
}

export function readonlyNotice(canWrite: boolean): string {
  return canWrite ? '' : '当前账号仅可查看，写操作需要 lifecycle:write 权限。';
}

export function noteActionFields(placeholder: string, required: boolean, label = '备注'): FormFieldVm[] {
  return [fld('note', label, 'textarea', '', { maxLength: 2000, required, placeholder })];
}

export function actionVm(a: {
  key: string;
  title: string;
  description: string;
  action: string;
  submitLabel: string;
  danger?: boolean;
  hiddenFields: HiddenFieldVm[];
  fields: FormFieldVm[];
}): DetailActionVm {
  return { ...a, danger: a.danger ?? false };
}

export function disposalMethodField(current: string, label = '处置方式'): FormFieldVm {
  return selectField('disposalMethod', label, current, toOptions(LIFECYCLE_DISPOSAL_METHOD_LABELS, LIFECYCLE_DISPOSAL_METHODS), { required: true });
}

export function statusField(current: string, map: Record<string, string>, values: readonly string[]): FormFieldVm {
  return selectField('status', '状态', current, toOptions(map, values), { required: true });
}

export function activeStatusField(current: string): FormFieldVm {
  return statusField(current, LIFECYCLE_ACTIVE_STATUS_LABELS, LIFECYCLE_ACTIVE_STATUSES);
}

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

export function canWriteOf(svc: LifecycleSsrHost, principal: RequestPrincipal): boolean {
  return svc.canWrite(principal);
}

export function keyFor(principal: RequestPrincipal, id: string, action: string, version: number): string {
  return `ssr-${id}-${principal.userId}-${action}-v${version}`;
}
