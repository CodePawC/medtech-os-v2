/**
 * lifecycle SSR 页面视图模型装配（一）：维保计划/记录。
 * 模板只做展示；权限/状态/动作可用性/分页/标签全部在此预计算。
 */
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { LifecycleSsrHost } from './ssr-host.js';
import type { RequestCtx } from './types.js';
import { fmtMoney } from './view-model.js';
import {
  buildListPagination,
  buildPlanFilterSelects,
  toPlanRowVm,
  toRecordRowVm,
} from './vm-rows.js';
import { buildPlanForm, buildRecordForm } from './vm-forms.js';
import { planCard, recordCard, type DetailActionVm } from './vm-cards.js';
import { fld, type FormFieldVm } from './pages-helpers.js';
import {
  actionVm,
  detailPageVm,
  keyFor,
  listPageVm,
  newSsrKey,
  readonlyNotice,
  searchFilter,
  selectFilter,
  type ListPageInput,
} from './ssr-kit.js';
import type {
  MaintenanceListPageQuery,
  MaintenanceRecordListPageQuery,
} from './schema-ssr.js';
import { equipmentOptions, planOptions, supplierOptions } from './ssr-options.js';
import { LIFECYCLE_MAINT_RECORD_STATUSES, LIFECYCLE_MAINT_RECORD_STATUS_LABELS } from './constants.js';

function pageInput(svc: LifecycleSsrHost, principal: RequestPrincipal, i: Omit<ListPageInput, 'canWrite' | 'principalName'>): Record<string, unknown> {
  return listPageVm({ ...i, canWrite: svc.canWrite(principal), principalName: principal.displayName });
}

export async function workbenchPage(svc: LifecycleSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  const [plans, mandatory, instruments, scrap, loans, parts] = await Promise.all([
    svc.listMaintenancePlans({ page: 1, pageSize: 100 }),
    svc.listMandatory({ page: 1, pageSize: 100 }),
    svc.listInstruments({ page: 1, pageSize: 100 }),
    svc.listScrap({ page: 1, pageSize: 100 }),
    svc.listLoans({ page: 1, pageSize: 100 }),
    svc.listSpareParts({ page: 1, pageSize: 100 }),
  ]);
  const count = (arr: Array<{ status: string }>, s: string): number => arr.filter((x) => x.status === s).length;
  return {
    planTotal: plans.total,
    planActive: count(plans.items, 'active'),
    planOverdue: plans.items.filter((x) => x.overdue).length,
    mandatoryTotal: mandatory.total,
    mandatoryOverdue: mandatory.items.filter((x) => x.overdue).length,
    instrumentTotal: instruments.total,
    instrumentOverdue: instruments.items.filter((x) => x.overdue).length,
    scrapTotal: scrap.total,
    scrapPending: count(scrap.items, 'pending'),
    loanTotal: loans.total,
    loanPending: count(loans.items, 'pending'),
    loanOverdue: loans.items.filter((x) => x.overdue).length,
    partTotal: parts.total,
    partLowStock: parts.items.filter((x) => x.lowStock).length,
    recentPlans: plans.items.slice(0, 5).map((v) => toPlanRowVm(v, false)),
    canWrite: svc.canWrite(principal),
    principalName: principal.displayName,
  };
}

function recordFilterOptions(current?: string): Array<{ value: string; label: string; selected: boolean }> {
  const all = [{ value: '', label: '全部', selected: (current ?? '') === '' }];
  for (const v of LIFECYCLE_MAINT_RECORD_STATUSES) all.push({ value: v, label: LIFECYCLE_MAINT_RECORD_STATUS_LABELS[v], selected: v === current });
  return all;
}

export async function maintenancePage(svc: LifecycleSsrHost, principal: RequestPrincipal, q: MaintenanceListPageQuery): Promise<Record<string, unknown>> {
  const filter = { q: q.q, status: q.status, frequency: q.frequency };
  const list = await svc.listMaintenancePlans({ ...filter, page: q.page, pageSize: q.pageSize });
  const canWrite = svc.canWrite(principal);
  const sel = buildPlanFilterSelects({ status: q.status, frequency: q.frequency });
  return pageInput(svc, principal, {
    heading: '维保计划',
    lead: `共 ${list.total} 个维保计划`,
    basePath: '/lifecycle/maintenance',
    currentHref: '/lifecycle/maintenance',
    backHref: '/lifecycle',
    backLabel: '返回全生命周期工作台',
    createHref: canWrite ? '/lifecycle/maintenance/new' : null,
    createLabel: '新建维保计划',
    extraLinks: [{ href: '/lifecycle/maintenance/records', label: '维保记录' }],
    filters: [
      searchFilter('q', '搜索', q.q ?? '', '计划号 / 名称 / 设备'),
      selectFilter('status', '状态', q.status ?? '', sel.status),
      selectFilter('frequency', '频次', q.frequency ?? '', sel.secondary),
    ],
    cards: list.items.map((v) => planCard(toPlanRowVm(v, canWrite))),
    emptyText: '暂无符合条件的维保计划。',
    pagination: buildListPagination('/lifecycle/maintenance', { ...filter }, q.page, q.pageSize, list.total),
  });
}

export async function maintenanceNewPage(svc: LifecycleSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  const [equipment, suppliers] = await Promise.all([equipmentOptions(svc), supplierOptions(svc)]);
  return {
    form: buildPlanForm('create', null, newSsrKey(), equipment, suppliers),
    canWrite: svc.canWrite(principal),
    principalName: principal.displayName,
  };
}

export async function maintenanceEditPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getMaintenancePlan(id);
  const [equipment, suppliers] = await Promise.all([equipmentOptions(svc), supplierOptions(svc)]);
  return { form: buildPlanForm('edit', rec, newSsrKey(), equipment, suppliers), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function saveMaintenancePlanForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  form: {
    readonly name: string;
    readonly equipmentId: string;
    readonly supplierId?: string;
    readonly frequency: 'monthly' | 'quarterly' | 'semi_annual' | 'annual';
    readonly nextDueDate?: string;
    readonly description?: string;
    readonly _idempotencyKey?: string;
  },
  opts: { id?: string; expectedVersion?: number },
  ctx: RequestCtx = {},
): Promise<{ item: { id: string }; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  const common = {
    name: form.name,
    equipmentId: form.equipmentId,
    ...(form.supplierId !== undefined ? { supplierId: form.supplierId } : {}),
    frequency: form.frequency,
    ...(form.nextDueDate !== undefined ? { nextDueDate: form.nextDueDate } : {}),
    description: form.description ?? '',
  };
  if (opts.id !== undefined) {
    if (opts.expectedVersion === undefined) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少 expectedVersion');
    return svc.updateMaintenancePlan(principal, opts.id, { expectedVersion: opts.expectedVersion, ...common }, c);
  }
  return svc.createMaintenancePlan(principal, common, c);
}

export async function maintenancePlanDetailPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const plan = await svc.getMaintenancePlan(id);
  const canWrite = svc.canWrite(principal);
  const isActive = plan.status === 'active';
  const actions: DetailActionVm[] = canWrite
    ? [
        actionVm({
          key: 'status', title: '计划状态', description: isActive ? '停用后不再参与到期提醒。' : '启用后重新纳入到期提醒。',
          action: `/lifecycle/maintenance/${plan.id}/status`, submitLabel: isActive ? '停用计划' : '启用计划', danger: isActive,
          hiddenFields: [{ name: 'expectedVersion', value: String(plan.version) }, { name: 'status', value: isActive ? 'inactive' : 'active' }, { name: '_idempotencyKey', value: keyFor(principal, plan.id, 'plan-status', plan.version) }],
          fields: [],
        }),
      ]
    : [];
  const vm = detailPageVm({
    heading: plan.name,
    lead: `计划编号 ${plan.id} · 版本 v${plan.version}`,
    currentHref: '/lifecycle/maintenance',
    backHref: '/lifecycle/maintenance',
    backLabel: '返回维保计划',
    idValue: plan.id,
    version: plan.version,
    statusLabel: plan.statusLabel,
    statusTone: isActive ? 'ok' : 'muted',
    overdueLabel: plan.overdue ? '已超期' : '',
    readOnlyNotice: readonlyNotice(canWrite),
    links: canWrite ? [{ href: `/lifecycle/maintenance/${plan.id}/edit`, label: '编辑计划', primary: true }, { href: `/lifecycle/maintenance/records/new?planId=${plan.id}`, label: '登记维保记录', primary: false }] : [],
    kv: [
      { label: '计划编号', value: plan.id },
      { label: '设备', value: `${plan.equipmentName}（${plan.equipmentAssetCode}）` },
      { label: '维保供应商', value: plan.supplierName || '—' },
      { label: '维保频次', value: plan.frequencyLabel },
      { label: '下次到期日', value: plan.nextDueDate ?? '未设置' },
      { label: '状态', value: plan.statusLabel },
      { label: '说明', value: plan.description || '—' },
      { label: '创建时间', value: plan.createdAt },
      { label: '更新时间', value: plan.updatedAt },
    ],
    actions,
    sections: [],
    principalName: principal.displayName,
  });
  return { ...vm, detail: vm, plan };
}

export async function maintenanceRecordNewPage(svc: LifecycleSsrHost, principal: RequestPrincipal, preset?: { planId?: string }): Promise<Record<string, unknown>> {
  const [equipment, plans] = await Promise.all([equipmentOptions(svc), planOptions(svc)]);
  let presetOut: { planId?: string; equipmentId?: string } = preset?.planId ? { planId: preset.planId } : {};
  if (preset?.planId) {
    try {
      const plan = await svc.getMaintenancePlan(preset.planId);
      presetOut = { planId: plan.id, equipmentId: plan.equipmentId };
    } catch {
      presetOut = {};
    }
  }
  return {
    form: buildRecordForm(newSsrKey(), equipment, plans, presetOut),
    canWrite: svc.canWrite(principal),
    principalName: principal.displayName,
  };
}

export async function saveMaintenanceRecordForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  form: {
    readonly planId?: string;
    readonly equipmentId: string;
    readonly maintenanceType: 'preventive' | 'corrective' | 'inspection';
    readonly performedOn: string;
    readonly performedByName: string;
    readonly cost: string;
    readonly summary: string;
    readonly _idempotencyKey?: string;
  },
  ctx: RequestCtx = {},
): Promise<{ item: { id: string }; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  return svc.createMaintenanceRecord(
    principal,
    {
      ...(form.planId !== undefined ? { planId: form.planId } : {}),
      equipmentId: form.equipmentId,
      maintenanceType: form.maintenanceType,
      performedOn: form.performedOn,
      performedByName: form.performedByName,
      cost: form.cost,
      summary: form.summary,
      ...(form._idempotencyKey !== undefined ? { _idempotencyKey: form._idempotencyKey } : {}),
    },
    c,
  );
}

export async function maintenanceRecordsPage(svc: LifecycleSsrHost, principal: RequestPrincipal, q: MaintenanceRecordListPageQuery): Promise<Record<string, unknown>> {
  const filter = { q: q.q, status: q.status };
  const list = await svc.listMaintenanceRecords({ ...filter, page: q.page, pageSize: q.pageSize });
  const canWrite = svc.canWrite(principal);
  return pageInput(svc, principal, {
    heading: '维保记录',
    lead: `共 ${list.total} 条维保记录`,
    basePath: '/lifecycle/maintenance/records',
    currentHref: '/lifecycle/maintenance/records',
    backHref: '/lifecycle/maintenance',
    backLabel: '返回维保计划',
    createHref: canWrite ? '/lifecycle/maintenance/records/new' : null,
    createLabel: '登记维保记录',
    filters: [
      searchFilter('q', '搜索', q.q ?? '', '记录号 / 摘要 / 实施人 / 设备'),
      selectFilter('status', '状态', q.status ?? '', recordFilterOptions(q.status)),
    ],
    cards: list.items.map((v) => recordCard(toRecordRowVm(v))),
    emptyText: '暂无符合条件的维保记录。',
    pagination: buildListPagination('/lifecycle/maintenance/records', { ...filter }, q.page, q.pageSize, list.total),
  });
}

export async function maintenanceRecordDetailPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getMaintenanceRecord(id);
  const canWrite = svc.canWrite(principal);
  const actions: DetailActionVm[] =
    canWrite && rec.status === 'completed'
      ? [
          actionVm({
            key: 'cancel', title: '作废维保记录', description: '作废后记录保留但不再计入有效维保。',
            action: `/lifecycle/maintenance/records/${rec.id}/cancel`, submitLabel: '作废记录', danger: true,
            hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'record-cancel', rec.version) }],
            fields: [fld('note', '作废原因', 'textarea', '', { maxLength: 2000, required: true, placeholder: '请填写作废原因' })],
          }),
        ]
      : [];
  const vm = detailPageVm({
    heading: `${rec.equipmentName} · ${rec.maintenanceTypeLabel}`,
    lead: `记录编号 ${rec.id} · 版本 v${rec.version}`,
    currentHref: '/lifecycle/maintenance/records',
    backHref: '/lifecycle/maintenance/records',
    backLabel: '返回维保记录',
    idValue: rec.id,
    version: rec.version,
    statusLabel: rec.statusLabel,
    statusTone: rec.status === 'completed' ? 'ok' : 'muted',
    overdueLabel: '',
    readOnlyNotice: readonlyNotice(canWrite),
    links: rec.planId ? [{ href: `/lifecycle/maintenance/${rec.planId}`, label: '查看维保计划', primary: false }] : [],
    kv: [
      { label: '记录编号', value: rec.id },
      { label: '设备', value: `${rec.equipmentName}（${rec.equipmentAssetCode}）` },
      { label: '关联计划', value: rec.planName || '临时维保' },
      { label: '维保类型', value: rec.maintenanceTypeLabel },
      { label: '实施日期', value: rec.performedOn },
      { label: '实施人', value: rec.performedByName || '—' },
      { label: '费用（元）', value: fmtMoney(rec.cost) },
      { label: '维保摘要', value: rec.summary || '—' },
      { label: '状态', value: rec.statusLabel },
      { label: '创建时间', value: rec.createdAt },
      { label: '更新时间', value: rec.updatedAt },
    ],
    actions,
    sections: [],
    principalName: principal.displayName,
  });
  return { ...vm, detail: vm, record: rec };
}

export type { FormFieldVm };
