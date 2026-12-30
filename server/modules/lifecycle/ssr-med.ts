/**
 * lifecycle SSR 页面视图模型装配（二）：强制检定、计量器具/校准记录。
 * 模板只做展示；权限/状态/动作可用性/分页/标签全部在此预计算。
 */
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { LifecycleSsrHost } from './ssr-host.js';
import type { RequestCtx } from './types.js';
import {
  buildInstrumentFilterSelects,
  buildListPagination,
  buildMandatoryFilterSelects,
  toInstrumentRowVm,
  toMandatoryRowVm,
} from './vm-rows.js';
import {
  buildCalibrationForm,
  buildInstrumentForm,
  buildMandatoryForm,
  calibrationRows,
} from './vm-forms.js';
import { instrumentCard, mandatoryCard, type DetailActionVm } from './vm-cards.js';
import { fld } from './pages-helpers.js';
import {
  actionVm,
  detailPageVm,
  keyFor,
  listPageVm,
  newSsrKey,
  readonlyNotice,
  searchFilter,
  selectFilter,
  statusField,
  type ListPageInput,
} from './ssr-kit.js';
import type { InstrumentListPageQuery, MandatoryListPageQuery } from './schema-ssr.js';
import { departmentOptions, equipmentOptions } from './ssr-options.js';

function pageInput(svc: LifecycleSsrHost, principal: RequestPrincipal, i: Omit<ListPageInput, 'canWrite' | 'principalName'>): Record<string, unknown> {
  return listPageVm({ ...i, canWrite: svc.canWrite(principal), principalName: principal.displayName });
}

export async function mandatoryPage(svc: LifecycleSsrHost, principal: RequestPrincipal, q: MandatoryListPageQuery): Promise<Record<string, unknown>> {
  const filter = { q: q.q, status: q.status };
  const list = await svc.listMandatory({ ...filter, page: q.page, pageSize: q.pageSize });
  const canWrite = svc.canWrite(principal);
  const sel = buildMandatoryFilterSelects(filter);
  return pageInput(svc, principal, {
    heading: '强制检定',
    lead: `共 ${list.total} 条强检记录`,
    basePath: '/lifecycle/mandatory',
    currentHref: '/lifecycle/mandatory',
    backHref: '/lifecycle',
    backLabel: '返回全生命周期工作台',
    createHref: canWrite ? '/lifecycle/mandatory/new' : null,
    createLabel: '新建强检计划',
    filters: [searchFilter('q', '搜索', q.q ?? '', '强检编号 / 类别 / 证书号 / 机构 / 设备'), selectFilter('status', '状态', q.status ?? '', sel.status)],
    cards: list.items.map((v) => mandatoryCard(toMandatoryRowVm(v))),
    emptyText: '暂无符合条件的强检记录。',
    pagination: buildListPagination('/lifecycle/mandatory', { ...filter }, q.page, q.pageSize, list.total),
  });
}

export async function mandatoryNewPage(svc: LifecycleSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  const equipment = await equipmentOptions(svc);
  return { form: buildMandatoryForm('create', null, newSsrKey(), equipment), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function mandatoryEditPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getMandatory(id);
  const equipment = await equipmentOptions(svc);
  return { form: buildMandatoryForm('edit', rec, newSsrKey(), equipment), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function saveMandatoryForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  form: {
    readonly equipmentId: string;
    readonly inspectionType: string;
    readonly cycleMonths: number;
    readonly lastInspectedOn?: string;
    readonly nextDueOn?: string;
    readonly certificateNo: string;
    readonly agencyName: string;
    readonly note: string;
    readonly expectedVersion?: number;
    readonly _idempotencyKey?: string;
  },
  opts: { id?: string; expectedVersion?: number },
  ctx: RequestCtx = {},
): Promise<{ item: { id: string }; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  const common = {
    equipmentId: form.equipmentId,
    inspectionType: form.inspectionType,
    cycleMonths: form.cycleMonths,
    ...(form.lastInspectedOn !== undefined ? { lastInspectedOn: form.lastInspectedOn } : {}),
    ...(form.nextDueOn !== undefined ? { nextDueOn: form.nextDueOn } : {}),
    certificateNo: form.certificateNo,
    agencyName: form.agencyName,
    note: form.note,
  };
  if (opts.id !== undefined) {
    if (opts.expectedVersion === undefined) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少 expectedVersion');
    const current = await svc.getMandatory(opts.id);
    const st = current.status as 'planned' | 'certified' | 'overdue' | 'suspended';
    const rs = current.result as 'passed' | 'failed' | 'pending';
    return svc.updateMandatory(principal, opts.id, { ...common, result: rs, status: st, expectedVersion: opts.expectedVersion }, c);
  }
  return svc.createMandatory(principal, { ...common, status: 'planned', result: 'pending' }, c);
}

export async function mandatoryDetailPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getMandatory(id);
  const canWrite = svc.canWrite(principal);
  const actions: DetailActionVm[] = [];
  if (canWrite) {
    if (rec.status === 'planned' || rec.status === 'overdue' || rec.status === 'certified') {
      actions.push(
        actionVm({
          key: 'record', title: '登记检定结果', description: '登记后状态变为已检定，并按检定周期计算下次到期日。',
          action: `/lifecycle/mandatory/${rec.id}/record`, submitLabel: '登记检定', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'mandatory-record', rec.version) }],
          fields: [
            fld('inspectedOn', '检定日期', 'date', '', { required: true }),
            { ...statusField('passed', { passed: '合格', failed: '不合格' }, ['passed', 'failed']), name: 'result', label: '检定结论' },
            fld('certificateNo', '证书编号', 'text', rec.certificateNo, { maxLength: 120 }),
            fld('agencyName', '检定机构', 'text', rec.agencyName, { maxLength: 200 }),
            fld('note', '备注', 'textarea', '', { maxLength: 2000 }),
          ],
        }),
      );
    }
    if (rec.status === 'planned' || rec.status === 'certified') {
      actions.push(
        actionVm({
          key: 'overdue', title: '标记超期', description: '将强检记录标记为已超期。', action: `/lifecycle/mandatory/${rec.id}/overdue`, submitLabel: '标记超期', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'mandatory-overdue', rec.version) }],
          fields: [fld('note', '备注', 'textarea', '', { maxLength: 2000 })],
        }),
      );
    }
    if (rec.status !== 'suspended') {
      actions.push(
        actionVm({
          key: 'suspend', title: '停用', description: '停用后不再纳入强检提醒。', action: `/lifecycle/mandatory/${rec.id}/suspend`, submitLabel: '停用', danger: true,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'mandatory-suspend', rec.version) }],
          fields: [fld('note', '停用原因', 'textarea', '', { maxLength: 2000 })],
        }),
      );
    } else {
      actions.push(
        actionVm({
          key: 'resume', title: '恢复计划', description: '恢复为计划中状态。', action: `/lifecycle/mandatory/${rec.id}/resume`, submitLabel: '恢复计划', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'mandatory-resume', rec.version) }],
          fields: [fld('note', '备注', 'textarea', '', { maxLength: 2000 })],
        }),
      );
    }
  }
  const vm = detailPageVm({
    heading: `${rec.inspectionType}`,
    lead: `强检编号 ${rec.id} · 版本 v${rec.version}`,
    currentHref: '/lifecycle/mandatory',
    backHref: '/lifecycle/mandatory',
    backLabel: '返回强制检定',
    idValue: rec.id,
    version: rec.version,
    statusLabel: rec.statusLabel,
    statusTone: rec.status === 'certified' ? 'ok' : rec.status === 'overdue' ? 'danger' : rec.status === 'suspended' ? 'muted' : 'warn',
    overdueLabel: rec.overdue ? '已超期' : '',
    readOnlyNotice: readonlyNotice(canWrite),
    links: canWrite ? [{ href: `/lifecycle/mandatory/${rec.id}/edit`, label: '编辑强检计划', primary: true }] : [],
    kv: [
      { label: '强检编号', value: rec.id },
      { label: '设备', value: `${rec.equipmentName}（${rec.equipmentAssetCode}）` },
      { label: '强检类别', value: rec.inspectionType },
      { label: '检定周期（月）', value: String(rec.cycleMonths) },
      { label: '上次检定日', value: rec.lastInspectedOn ?? '—' },
      { label: '下次到期日', value: rec.nextDueOn ?? '未设置' },
      { label: '检定结论', value: rec.resultLabel },
      { label: '证书编号', value: rec.certificateNo || '—' },
      { label: '检定机构', value: rec.agencyName || '—' },
      { label: '状态', value: rec.statusLabel },
      { label: '备注', value: rec.note || '—' },
      { label: '创建时间', value: rec.createdAt },
      { label: '更新时间', value: rec.updatedAt },
    ],
    actions,
    sections: [],
    principalName: principal.displayName,
  });
  return { ...vm, detail: vm, mandatory: rec };
}

export async function instrumentsPage(svc: LifecycleSsrHost, principal: RequestPrincipal, q: InstrumentListPageQuery): Promise<Record<string, unknown>> {
  const filter = { q: q.q, status: q.status };
  const list = await svc.listInstruments({ ...filter, page: q.page, pageSize: q.pageSize });
  const canWrite = svc.canWrite(principal);
  const sel = buildInstrumentFilterSelects(filter);
  return pageInput(svc, principal, {
    heading: '计量器具',
    lead: `共 ${list.total} 台计量器具`,
    basePath: '/lifecycle/instruments',
    currentHref: '/lifecycle/instruments',
    backHref: '/lifecycle',
    backLabel: '返回全生命周期工作台',
    createHref: canWrite ? '/lifecycle/instruments/new' : null,
    createLabel: '新建计量器具',
    filters: [searchFilter('q', '搜索', q.q ?? '', '器具编号 / 编码 / 名称 / 型号 / 设备'), selectFilter('status', '状态', q.status ?? '', sel.status)],
    cards: list.items.map((v) => instrumentCard(toInstrumentRowVm(v))),
    emptyText: '暂无符合条件的计量器具。',
    pagination: buildListPagination('/lifecycle/instruments', { ...filter }, q.page, q.pageSize, list.total),
  });
}

export async function instrumentNewPage(svc: LifecycleSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  const [equipment, departments] = await Promise.all([equipmentOptions(svc), departmentOptions(svc)]);
  return { form: buildInstrumentForm('create', null, newSsrKey(), equipment, departments), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function instrumentEditPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getInstrument(id);
  const [equipment, departments] = await Promise.all([equipmentOptions(svc), departmentOptions(svc)]);
  return { form: buildInstrumentForm('edit', rec, newSsrKey(), equipment, departments), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function saveInstrumentForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  form: {
    readonly code: string;
    readonly name: string;
    readonly equipmentId?: string;
    readonly departmentId?: string;
    readonly model: string;
    readonly rangeText: string;
    readonly accuracyClass: string;
    readonly calibrationCycleMonths: number;
    readonly lastCalibratedOn?: string;
    readonly nextDueOn?: string;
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
    ...(form.equipmentId !== undefined ? { equipmentId: form.equipmentId } : {}),
    ...(form.departmentId !== undefined ? { departmentId: form.departmentId } : {}),
    model: form.model,
    rangeText: form.rangeText,
    accuracyClass: form.accuracyClass,
    calibrationCycleMonths: form.calibrationCycleMonths,
    ...(form.lastCalibratedOn !== undefined ? { lastCalibratedOn: form.lastCalibratedOn } : {}),
    ...(form.nextDueOn !== undefined ? { nextDueOn: form.nextDueOn } : {}),
    note: form.note,
  };
  if (opts.id !== undefined) {
    if (opts.expectedVersion === undefined) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少 expectedVersion');
    const current = await svc.getInstrument(opts.id);
    return svc.updateInstrument(principal, opts.id, { ...common, status: current.status as 'active' | 'retired', expectedVersion: opts.expectedVersion }, c);
  }
  return svc.createInstrument(principal, { ...common, status: 'active' }, c);
}

export async function instrumentDetailPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getInstrument(id);
  const cals = await svc.listCalibrations(id, 1, 50);
  const canWrite = svc.canWrite(principal);
  const isActive = rec.status === 'active';
  const actions: DetailActionVm[] = canWrite
    ? [
        actionVm({
          key: 'status', title: '器具状态', description: isActive ? '停用后不再纳入到期提醒。' : '启用后重新纳入到期提醒。',
          action: `/lifecycle/instruments/${rec.id}/status`, submitLabel: isActive ? '停用器具' : '启用器具', danger: isActive,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: 'status', value: isActive ? 'retired' : 'active' }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'instrument-status', rec.version) }],
          fields: [],
        }),
        actionVm({
          key: 'calibrate', title: '登记校准记录', description: '登记后自动更新上次校准日与下次到期日。',
          action: `/lifecycle/instruments/${rec.id}/calibrations`, submitLabel: '登记校准', danger: false,
          hiddenFields: [{ name: '_idempotencyKey', value: newSsrKey() }],
          fields: [
            fld('calibratedOn', '校准日期', 'date', '', { required: true }),
            statusField('passed', { passed: '合格', failed: '不合格', adjusted: '调整后合格' }, ['passed', 'failed', 'adjusted']),
            fld('certificateNo', '证书编号', 'text', '', { maxLength: 120 }),
            fld('agencyName', '校准机构', 'text', '', { maxLength: 200 }),
            fld('cost', '费用（元）', 'text', '0', { inputmode: 'decimal' }),
            fld('calibratedByName', '校准人', 'text', '', { maxLength: 100 }),
            fld('note', '备注', 'textarea', '', { maxLength: 2000 }),
          ],
        }),
      ]
    : [];
  const vm = detailPageVm({
    heading: `${rec.code} · ${rec.name}`,
    lead: `器具编号 ${rec.id} · 版本 v${rec.version}`,
    currentHref: '/lifecycle/instruments',
    backHref: '/lifecycle/instruments',
    backLabel: '返回计量器具',
    idValue: rec.id,
    version: rec.version,
    statusLabel: rec.statusLabel,
    statusTone: isActive ? 'ok' : 'muted',
    overdueLabel: rec.overdue ? '已超期' : '',
    readOnlyNotice: readonlyNotice(canWrite),
    links: canWrite ? [{ href: `/lifecycle/instruments/${rec.id}/edit`, label: '编辑器具', primary: true }] : [],
    kv: [
      { label: '器具编号', value: rec.id },
      { label: '器具编码', value: rec.code },
      { label: '器具名称', value: rec.name },
      { label: '关联设备', value: rec.equipmentId ? `${rec.equipmentName}（${rec.equipmentAssetCode}）` : '—' },
      { label: '使用科室', value: rec.departmentName || '—' },
      { label: '型号', value: rec.model || '—' },
      { label: '量程', value: rec.rangeText || '—' },
      { label: '准确度等级', value: rec.accuracyClass || '—' },
      { label: '校准周期（月）', value: String(rec.calibrationCycleMonths) },
      { label: '上次校准日', value: rec.lastCalibratedOn ?? '—' },
      { label: '下次到期日', value: rec.nextDueOn ?? '未设置' },
      { label: '状态', value: rec.statusLabel },
      { label: '备注', value: rec.note || '—' },
      { label: '创建时间', value: rec.createdAt },
      { label: '更新时间', value: rec.updatedAt },
    ],
    actions,
    sections: [
      {
        title: `校准记录（${cals.total} 条）`,
        emptyText: '暂无校准记录。',
        columns: ['校准日期', '结论', '证书编号', '校准机构', '费用（元）', '校准人'],
        rows: calibrationRows(cals.items).map((c) => ({ cells: [c.calibratedOn, c.resultLabel, c.certificateNo, c.agencyName, c.cost, c.calibratedByName] })),
      },
    ],
    principalName: principal.displayName,
  });
  return { ...vm, detail: vm, instrument: rec, calibrationForm: buildCalibrationForm(rec.id, newSsrKey()) };
}

export async function saveCalibrationForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  instrumentId: string,
  form: {
    readonly calibratedOn: string;
    readonly result: 'passed' | 'failed' | 'adjusted';
    readonly certificateNo: string;
    readonly agencyName: string;
    readonly cost: string;
    readonly calibratedByName: string;
    readonly note: string;
    readonly _idempotencyKey?: string;
  },
  ctx: RequestCtx = {},
): Promise<{ item: { id: string }; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  return svc.createCalibration(
    principal,
    instrumentId,
    {
      calibratedOn: form.calibratedOn,
      result: form.result,
      certificateNo: form.certificateNo,
      agencyName: form.agencyName,
      cost: form.cost,
      calibratedByName: form.calibratedByName,
      note: form.note,
      ...(form._idempotencyKey !== undefined ? { _idempotencyKey: form._idempotencyKey } : {}),
    },
    c,
  );
}
