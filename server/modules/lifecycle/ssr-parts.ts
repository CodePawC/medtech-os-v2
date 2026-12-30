/**
 * lifecycle SSR 页面视图模型装配（二 c）：备件库存/流水。
 */
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { LifecycleSsrHost } from './ssr-host.js';
import type { RequestCtx } from './types.js';
import { fmtMoney } from './view-model.js';
import { buildListPagination, buildSparePartFilterSelects, toMovementRowVm, toOptions, toSparePartRowVm } from './vm-rows.js';
import { buildMovementForm, buildSparePartForm } from './vm-forms.js';
import { sparePartCard, type DetailActionVm } from './vm-cards.js';
import { fld, selectField } from './pages-helpers.js';
import { actionVm, detailPageVm, keyFor, listPageVm, newSsrKey, readonlyNotice, searchFilter, selectFilter, type ListPageInput } from './ssr-kit.js';
import { LIFECYCLE_MOVEMENT_TYPES, LIFECYCLE_MOVEMENT_TYPE_LABELS } from './constants.js';
import type { SparePartListPageQuery } from './schema-ssr.js';

function pageInput(svc: LifecycleSsrHost, principal: RequestPrincipal, i: Omit<ListPageInput, 'canWrite' | 'principalName'>): Record<string, unknown> {
  return listPageVm({ ...i, canWrite: svc.canWrite(principal), principalName: principal.displayName });
}

// ================= 备件库存 =================

export async function sparePartsPage(svc: LifecycleSsrHost, principal: RequestPrincipal, q: SparePartListPageQuery): Promise<Record<string, unknown>> {
  const filter = { q: q.q, status: q.status, lowStock: q.lowStock };
  const list = await svc.listSpareParts({
    q: q.q,
    status: q.status,
    lowStock: q.lowStock === '1' ? 'true' : undefined,
    page: q.page,
    pageSize: q.pageSize,
  });
  const canWrite = svc.canWrite(principal);
  const sel = buildSparePartFilterSelects(filter);
  return pageInput(svc, principal, {
    heading: '备件库存',
    lead: `共 ${list.total} 种备件`,
    basePath: '/lifecycle/spare-parts',
    currentHref: '/lifecycle/spare-parts',
    backHref: '/lifecycle',
    backLabel: '返回全生命周期工作台',
    createHref: canWrite ? '/lifecycle/spare-parts/new' : null,
    createLabel: '新建备件',
    filters: [
      searchFilter('q', '搜索', q.q ?? '', '备件编号 / 编码 / 名称 / 规格 / 库位'),
      selectFilter('status', '状态', q.status ?? '', sel.status),
      selectFilter('lowStock', '库存', q.lowStock ?? '', sel.secondary),
    ],
    cards: list.items.map((v) => sparePartCard(toSparePartRowVm(v))),
    emptyText: '暂无符合条件的备件。',
    pagination: buildListPagination('/lifecycle/spare-parts', { ...filter }, q.page, q.pageSize, list.total),
  });
}

export async function sparePartNewPage(svc: LifecycleSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  return { form: buildSparePartForm('create', null, newSsrKey()), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function sparePartEditPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getSparePart(id);
  return { form: buildSparePartForm('edit', rec, newSsrKey()), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function saveSparePartForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  form: {
    readonly code: string;
    readonly name: string;
    readonly specification: string;
    readonly unit: string;
    readonly category: string;
    readonly safetyStock: number;
    readonly unitPrice: string;
    readonly location: string;
    readonly note: string;
    readonly expectedVersion?: number;
    readonly _idempotencyKey?: string;
  },
  opts: { id?: string; expectedVersion?: number },
  ctx: RequestCtx = {},
): Promise<{ item: { id: string }; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  const common = {
    code: form.code,
    name: form.name,
    specification: form.specification,
    unit: form.unit,
    category: form.category,
    safetyStock: form.safetyStock,
    unitPrice: form.unitPrice,
    location: form.location,
    note: form.note,
  };
  if (opts.id !== undefined) {
    if (opts.expectedVersion === undefined) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少 expectedVersion');
    const current = await svc.getSparePart(opts.id);
    return svc.updateSparePart(principal, opts.id, { ...common, status: current.status as 'active' | 'inactive', expectedVersion: opts.expectedVersion }, c);
  }
  return svc.createSparePart(principal, { ...common, status: 'active' }, c);
}

export async function sparePartDetailPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getSparePart(id);
  const movements = await svc.listMovements(id, { page: 1, pageSize: 50 });
  const canWrite = svc.canWrite(principal);
  const nextStatus = rec.status === 'active' ? 'inactive' : 'active';
  const actions: DetailActionVm[] = canWrite
    ? [
        actionVm({
          key: 'movement', title: '出入库 / 盘点调整', description: '出库校验可用库存（不足返回 LIFECYCLE_STOCK_INSUFFICIENT）；盘点调整数量填目标库存量。',
          action: `/lifecycle/spare-parts/${rec.id}/movements`, submitLabel: '提交流水', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.stockVersion) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'stock-movement', rec.stockVersion) }],
          fields: [
            selectField('movementType', '类型', 'in', toOptions(LIFECYCLE_MOVEMENT_TYPE_LABELS, LIFECYCLE_MOVEMENT_TYPES), { required: true }),
            fld('quantity', '数量', 'number', '1', { required: true, inputmode: 'numeric' }),
            fld('refType', '关联单据类型', 'text', '', { maxLength: 60, placeholder: '如：workorder / loan' }),
            fld('refId', '关联单据号', 'text', '', { maxLength: 120 }),
            fld('remark', '备注', 'textarea', '', { maxLength: 1000 }),
          ],
        }),
        actionVm({
          key: 'status', title: '备件状态', description: rec.status === 'active' ? '停用后不再参与库存提醒。' : '启用后重新纳入库存提醒。',
          action: `/lifecycle/spare-parts/${rec.id}/status`, submitLabel: rec.status === 'active' ? '停用备件' : '启用备件', danger: rec.status === 'active',
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: 'status', value: nextStatus }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'part-status', rec.version) }],
          fields: [],
        }),
      ]
    : [];
  const vm = detailPageVm({
    heading: `${rec.code} · ${rec.name}`,
    lead: `备件编号 ${rec.id} · 版本 v${rec.version} · 库存版本 v${rec.stockVersion}`,
    currentHref: '/lifecycle/spare-parts',
    backHref: '/lifecycle/spare-parts',
    backLabel: '返回备件库存',
    idValue: rec.id,
    version: rec.version,
    statusLabel: rec.statusLabel,
    statusTone: rec.lowStock ? 'danger' : rec.status === 'active' ? 'ok' : 'muted',
    overdueLabel: rec.lowStock ? '低于安全库存' : '',
    readOnlyNotice: readonlyNotice(canWrite),
    links: canWrite ? [{ href: `/lifecycle/spare-parts/${rec.id}/edit`, label: '编辑备件', primary: true }] : [],
    kv: [
      { label: '备件编号', value: rec.id },
      { label: '备件编码', value: rec.code },
      { label: '备件名称', value: rec.name },
      { label: '规格型号', value: rec.specification || '—' },
      { label: '单位', value: rec.unit },
      { label: '分类', value: rec.category },
      { label: '当前库存', value: `${rec.quantity} ${rec.unit}` },
      { label: '安全库存', value: `${rec.safetyStock} ${rec.unit}` },
      { label: '单价（元）', value: fmtMoney(rec.unitPrice) },
      { label: '库位', value: rec.location || '—' },
      { label: '状态', value: rec.statusLabel },
      { label: '备注', value: rec.note || '—' },
      { label: '创建时间', value: rec.createdAt },
      { label: '更新时间', value: rec.updatedAt },
    ],
    actions,
    sections: [
      {
        title: `出入库流水（${movements.total} 条）`,
        emptyText: '暂无出入库流水。',
        columns: ['时间', '类型', '数量', '变动前', '变动后', '操作人'],
        rows: movements.items.map((m) => {
          const r = toMovementRowVm(m);
          return { cells: [r.createdAt, r.movementTypeLabel, String(r.quantity), String(r.stockBefore), String(r.stockAfter), r.operatorName] };
        }),
      },
    ],
    principalName: principal.displayName,
  });
  return { ...vm, detail: vm, part: rec, movementForm: buildMovementForm(rec, newSsrKey()) };
}

export async function saveMovementForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  partId: string,
  form: {
    readonly expectedVersion: number;
    readonly movementType: 'in' | 'out' | 'adjust';
    readonly quantity: number;
    readonly refType: string;
    readonly refId: string;
    readonly remark: string;
    readonly _idempotencyKey?: string;
  },
  ctx: RequestCtx = {},
): Promise<{ item: { id: string }; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  return svc.createMovement(
    principal,
    partId,
    {
      expectedVersion: form.expectedVersion,
      movementType: form.movementType,
      quantity: form.quantity,
      refType: form.refType,
      refId: form.refId,
      remark: form.remark,
      ...(form._idempotencyKey !== undefined ? { _idempotencyKey: form._idempotencyKey } : {}),
    },
    c,
  );
}
