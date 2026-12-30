/**
 * lifecycle SSR 页面视图模型装配（二 a）：报废申请/处置。
 */
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { LifecycleSsrHost } from './ssr-host.js';
import type { RequestCtx } from './types.js';
import { fmtMoney } from './view-model.js';
import { buildListPagination, toOptions, toScrapRowVm } from './vm-rows.js';
import { buildScrapForm } from './vm-forms.js';
import { scrapCard, type DetailActionVm } from './vm-cards.js';
import { fld, selectField } from './pages-helpers.js';
import { actionVm, detailPageVm, keyFor, listPageVm, newSsrKey, readonlyNotice, searchFilter, selectFilter, type ListPageInput } from './ssr-kit.js';
import { buildScrapFilterSelects } from './vm-rows.js';
import { LIFECYCLE_DISPOSAL_METHODS, LIFECYCLE_DISPOSAL_METHOD_LABELS } from './constants.js';
import type { ScrapListPageQuery } from './schema-ssr.js';
import { equipmentOptions } from './ssr-options.js';

function pageInput(svc: LifecycleSsrHost, principal: RequestPrincipal, i: Omit<ListPageInput, 'canWrite' | 'principalName'>): Record<string, unknown> {
  return listPageVm({ ...i, canWrite: svc.canWrite(principal), principalName: principal.displayName });
}

// ================= 报废申请 =================

export async function scrapPage(svc: LifecycleSsrHost, principal: RequestPrincipal, q: ScrapListPageQuery): Promise<Record<string, unknown>> {
  const filter = { q: q.q, status: q.status };
  const list = await svc.listScrap({ ...filter, page: q.page, pageSize: q.pageSize });
  const canWrite = svc.canWrite(principal);
  const sel = buildScrapFilterSelects(filter);
  return pageInput(svc, principal, {
    heading: '报废处置',
    lead: `共 ${list.total} 条报废申请`,
    basePath: '/lifecycle/scrap',
    currentHref: '/lifecycle/scrap',
    backHref: '/lifecycle',
    backLabel: '返回全生命周期工作台',
    createHref: canWrite ? '/lifecycle/scrap/new' : null,
    createLabel: '新建报废申请',
    filters: [searchFilter('q', '搜索', q.q ?? '', '申请编号 / 原因 / 审批单号 / 设备'), selectFilter('status', '状态', q.status ?? '', sel.status)],
    cards: list.items.map((v) => scrapCard(toScrapRowVm(v))),
    emptyText: '暂无符合条件的报废申请。',
    pagination: buildListPagination('/lifecycle/scrap', { ...filter }, q.page, q.pageSize, list.total),
  });
}

export async function scrapNewPage(svc: LifecycleSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  const equipment = await equipmentOptions(svc);
  return { form: buildScrapForm('create', null, newSsrKey(), equipment), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function scrapEditPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getScrap(id);
  const equipment = await equipmentOptions(svc);
  return { form: buildScrapForm('edit', rec, newSsrKey(), equipment), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function saveScrapForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  form: {
    readonly equipmentId: string;
    readonly approvalId?: string;
    readonly reason: string;
    readonly appraisalNote: string;
    readonly salvageValue: string;
    readonly suggestedMethod: 'scrap' | 'sale' | 'donate' | 'return' | 'other';
    readonly expectedVersion?: number;
    readonly _idempotencyKey?: string;
  },
  opts: { id?: string; expectedVersion?: number },
  ctx: RequestCtx = {},
): Promise<{ item: { id: string }; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  const common = {
    equipmentId: form.equipmentId,
    ...(form.approvalId !== undefined ? { approvalId: form.approvalId } : {}),
    reason: form.reason,
    appraisalNote: form.appraisalNote,
    salvageValue: form.salvageValue,
    suggestedMethod: form.suggestedMethod,
  };
  if (opts.id !== undefined) {
    if (opts.expectedVersion === undefined) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少 expectedVersion');
    return svc.updateScrap(principal, opts.id, { ...common, expectedVersion: opts.expectedVersion }, c);
  }
  return svc.createScrap(principal, common, c);
}

export async function scrapDetailPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getScrap(id);
  const canWrite = svc.canWrite(principal);
  const actions: DetailActionVm[] = [];
  if (canWrite) {
    if (rec.status === 'draft') {
      actions.push(
        actionVm({
          key: 'submit', title: '提交审批', description: '提交后进入待审批；可填写 0006 报废处置审批单号。',
          action: `/lifecycle/scrap/${rec.id}/submit`, submitLabel: '提交审批', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'scrap-submit', rec.version) }],
          fields: [fld('approvalId', '关联审批单号', 'text', rec.approvalId ?? '', { maxLength: 70, placeholder: 'APR-…（可不填）' })],
        }),
      );
    }
    if (rec.status === 'pending') {
      actions.push(
        actionVm({
          key: 'approve', title: '审批通过', description: '通过后可登记处置并生成报废处置单。', action: `/lifecycle/scrap/${rec.id}/approve`, submitLabel: '审批通过', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'scrap-approve', rec.version) }],
          fields: [fld('note', '审批意见', 'textarea', '', { maxLength: 2000 })],
        }),
        actionVm({
          key: 'reject', title: '审批驳回', description: '驳回后申请进入终态。', action: `/lifecycle/scrap/${rec.id}/reject`, submitLabel: '审批驳回', danger: true,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'scrap-reject', rec.version) }],
          fields: [fld('note', '驳回原因', 'textarea', '', { maxLength: 2000, required: true })],
        }),
      );
    }
    if (rec.status === 'approved') {
      actions.push(
        actionVm({
          key: 'dispose', title: '登记处置', description: '登记后生成报废处置单（SD-xxxx），申请进入已处置。', action: `/lifecycle/scrap/${rec.id}/dispose`, submitLabel: '登记处置', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'scrap-dispose', rec.version) }],
          fields: [
            fld('disposedOn', '处置日期', 'date', '', { required: true }),
            selectField('disposalMethod', '处置方式', rec.suggestedMethod, toOptions(LIFECYCLE_DISPOSAL_METHOD_LABELS, LIFECYCLE_DISPOSAL_METHODS), { required: true }),
            fld('salvageIncome', '残值收入（元）', 'text', '0', { inputmode: 'decimal' }),
            fld('handledByName', '经办人', 'text', '', { maxLength: 100 }),
            fld('remark', '处置说明', 'textarea', '', { maxLength: 2000 }),
          ],
        }),
      );
    }
  }
  const sections: Array<{ title: string; emptyText: string; columns: string[]; rows: Array<{ cells: string[] }> }> = [];
  if (rec.disposal) {
    sections.push({
      title: '报废处置单',
      emptyText: '',
      columns: ['处置单号', '处置日期', '处置方式', '残值收入（元）', '经办人', '处置说明'],
      rows: [{ cells: [rec.disposal.id, rec.disposal.disposedOn, rec.disposal.disposalMethodLabel, fmtMoney(rec.disposal.salvageIncome), rec.disposal.handledByName || '—', rec.disposal.remark || '—'] }],
    });
  }
  const vm = detailPageVm({
    heading: rec.equipmentName,
    lead: `报废申请 ${rec.id} · 版本 v${rec.version}`,
    currentHref: '/lifecycle/scrap',
    backHref: '/lifecycle/scrap',
    backLabel: '返回报废处置',
    idValue: rec.id,
    version: rec.version,
    statusLabel: rec.statusLabel,
    statusTone: rec.status === 'approved' ? 'ok' : rec.status === 'rejected' ? 'danger' : rec.status === 'pending' ? 'warn' : 'muted',
    overdueLabel: '',
    readOnlyNotice: readonlyNotice(canWrite),
    links: canWrite && rec.status === 'draft' ? [{ href: `/lifecycle/scrap/${rec.id}/edit`, label: '编辑申请', primary: true }] : [],
    kv: [
      { label: '申请编号', value: rec.id },
      { label: '设备', value: `${rec.equipmentName}（${rec.equipmentAssetCode}）` },
      { label: '关联审批单', value: rec.approvalId ?? '—' },
      { label: '报废原因', value: rec.reason },
      { label: '技术鉴定', value: rec.appraisalNote || '—' },
      { label: '预估残值（元）', value: fmtMoney(rec.salvageValue) },
      { label: '建议处置方式', value: rec.suggestedMethodLabel },
      { label: '状态', value: rec.statusLabel },
      { label: '审批人', value: rec.decidedByName || '—' },
      { label: '审批时间', value: rec.decidedAt ?? '—' },
      { label: '审批意见', value: rec.decisionNote || '—' },
      { label: '创建时间', value: rec.createdAt },
      { label: '更新时间', value: rec.updatedAt },
    ],
    actions,
    sections,
    principalName: principal.displayName,
  });
  return { ...vm, detail: vm, scrap: rec };
}
