/**
 * lifecycle SSR 页面视图模型装配（二 b）：借用/应急调配。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { LifecycleSsrHost } from './ssr-host.js';
import type { RequestCtx } from './types.js';
import { buildListPagination, buildLoanFilterSelects, toLoanRowVm } from './vm-rows.js';
import { buildLoanForm } from './vm-forms.js';
import { loanCard, type DetailActionVm } from './vm-cards.js';
import { fld } from './pages-helpers.js';
import { actionVm, detailPageVm, keyFor, listPageVm, newSsrKey, readonlyNotice, searchFilter, selectFilter, type ListPageInput } from './ssr-kit.js';
import type { LoanListPageQuery } from './schema-ssr.js';
import { departmentOptions, equipmentOptions } from './ssr-options.js';

function pageInput(svc: LifecycleSsrHost, principal: RequestPrincipal, i: Omit<ListPageInput, 'canWrite' | 'principalName'>): Record<string, unknown> {
  return listPageVm({ ...i, canWrite: svc.canWrite(principal), principalName: principal.displayName });
}

// ================= 借用 / 应急调配 =================

export async function loansPage(svc: LifecycleSsrHost, principal: RequestPrincipal, q: LoanListPageQuery): Promise<Record<string, unknown>> {
  const filter = { q: q.q, status: q.status };
  const list = await svc.listLoans({ ...filter, page: q.page, pageSize: q.pageSize });
  const canWrite = svc.canWrite(principal);
  const sel = buildLoanFilterSelects(filter);
  return pageInput(svc, principal, {
    heading: '应急调配',
    lead: `共 ${list.total} 条借用/调配单`,
    basePath: '/lifecycle/loans',
    currentHref: '/lifecycle/loans',
    backHref: '/lifecycle',
    backLabel: '返回全生命周期工作台',
    createHref: canWrite ? '/lifecycle/loans/new' : null,
    createLabel: '新建借用/调配单',
    filters: [searchFilter('q', '搜索', q.q ?? '', '借用单号 / 借用人 / 原因 / 设备'), selectFilter('status', '状态', q.status ?? '', sel.status)],
    cards: list.items.map((v) => loanCard(toLoanRowVm(v))),
    emptyText: '暂无符合条件的借用/调配单。',
    pagination: buildListPagination('/lifecycle/loans', { ...filter }, q.page, q.pageSize, list.total),
  });
}

export async function loanNewPage(svc: LifecycleSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  const [equipment, departments] = await Promise.all([equipmentOptions(svc), departmentOptions(svc)]);
  return { form: buildLoanForm(newSsrKey(), equipment, departments), canWrite: svc.canWrite(principal), principalName: principal.displayName };
}

export async function saveLoanForm(
  svc: LifecycleSsrHost,
  principal: RequestPrincipal,
  form: {
    readonly equipmentId: string;
    readonly fromDepartmentId?: string;
    readonly toDepartmentId?: string;
    readonly borrowerName: string;
    readonly borrowerPhone: string;
    readonly reason: string;
    readonly loanedOn?: string;
    readonly dueOn: string;
    readonly approvalId?: string;
    readonly _idempotencyKey?: string;
  },
  ctx: RequestCtx = {},
): Promise<{ item: { id: string }; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  return svc.createLoan(
    principal,
    {
      equipmentId: form.equipmentId,
      ...(form.fromDepartmentId !== undefined ? { fromDepartmentId: form.fromDepartmentId } : {}),
      ...(form.toDepartmentId !== undefined ? { toDepartmentId: form.toDepartmentId } : {}),
      borrowerName: form.borrowerName,
      borrowerPhone: form.borrowerPhone,
      reason: form.reason,
      ...(form.loanedOn !== undefined ? { loanedOn: form.loanedOn } : {}),
      dueOn: form.dueOn,
      ...(form.approvalId !== undefined ? { approvalId: form.approvalId } : {}),
      ...(form._idempotencyKey !== undefined ? { _idempotencyKey: form._idempotencyKey } : {}),
    },
    c,
  );
}

export async function loanDetailPage(svc: LifecycleSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const rec = await svc.getLoan(id);
  const events = await svc.loanEvents(id);
  const canWrite = svc.canWrite(principal);
  const actions: DetailActionVm[] = [];
  if (canWrite) {
    const noteField = (label = '备注') => fld('note', label, 'textarea', '', { maxLength: 2000 });
    if (rec.status === 'pending') {
      actions.push(
        actionVm({
          key: 'approve', title: '批准借用', description: '批准后可确认借出。', action: `/lifecycle/loans/${rec.id}/approve`, submitLabel: '批准借用', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'loan-approve', rec.version) }],
          fields: [noteField('审批意见')],
        }),
      );
    }
    if (rec.status === 'approved') {
      actions.push(
        actionVm({
          key: 'loan', title: '确认借出', description: '确认设备已交付借用人。', action: `/lifecycle/loans/${rec.id}/loan`, submitLabel: '确认借出', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'loan-out', rec.version) }],
          fields: [fld('loanedOn', '借出日期', 'date', '', { required: true }), noteField()],
        }),
      );
    }
    if (rec.status === 'loaned' || rec.status === 'overdue') {
      actions.push(
        actionVm({
          key: 'return', title: '归还入库', description: '登记归还日期后借用单进入已归还。', action: `/lifecycle/loans/${rec.id}/return`, submitLabel: '归还入库', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'loan-return', rec.version) }],
          fields: [fld('returnedOn', '归还日期', 'date', '', { required: true }), noteField()],
        }),
      );
    }
    if (rec.status === 'approved' || rec.status === 'loaned' || rec.status === 'overdue') {
      actions.push(
        actionVm({
          key: 'extend', title: '借用延期', description: '填写新到期日（不得早于当前到期日），可关联 0006 借用延期审批单。', action: `/lifecycle/loans/${rec.id}/extend`, submitLabel: '登记延期', danger: false,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'loan-extend', rec.version) }],
          fields: [
            fld('dueOn', '新到期日', 'date', rec.dueOn, { required: true }),
            fld('approvalId', '关联审批单号', 'text', rec.approvalId ?? '', { maxLength: 70, placeholder: 'APR-…（可不填）' }),
            noteField('延期说明'),
          ],
        }),
      );
    }
    if (rec.status === 'pending' || rec.status === 'approved') {
      actions.push(
        actionVm({
          key: 'cancel', title: '取消借用', description: '取消后借用单进入终态。', action: `/lifecycle/loans/${rec.id}/cancel`, submitLabel: '取消借用', danger: true,
          hiddenFields: [{ name: 'expectedVersion', value: String(rec.version) }, { name: '_idempotencyKey', value: keyFor(principal, rec.id, 'loan-cancel', rec.version) }],
          fields: [noteField('取消原因')],
        }),
      );
    }
  }
  const vm = detailPageVm({
    heading: `${rec.equipmentName} · ${rec.borrowerName}`,
    lead: `借用单 ${rec.id} · 版本 v${rec.version}`,
    currentHref: '/lifecycle/loans',
    backHref: '/lifecycle/loans',
    backLabel: '返回应急调配',
    idValue: rec.id,
    version: rec.version,
    statusLabel: rec.statusLabel,
    statusTone: rec.status === 'returned' ? 'ok' : rec.status === 'overdue' ? 'danger' : rec.status === 'cancelled' ? 'muted' : rec.status === 'pending' || rec.status === 'approved' ? 'warn' : 'ok',
    overdueLabel: rec.overdue ? '已逾期' : '',
    readOnlyNotice: readonlyNotice(canWrite),
    links: [],
    kv: [
      { label: '借用单号', value: rec.id },
      { label: '设备', value: `${rec.equipmentName}（${rec.equipmentAssetCode}）` },
      { label: '调出科室', value: rec.fromDepartmentName || '—' },
      { label: '调入/借用科室', value: rec.toDepartmentName || '—' },
      { label: '借用人', value: rec.borrowerName },
      { label: '联系电话', value: rec.borrowerPhone || '—' },
      { label: '借用原因', value: rec.reason },
      { label: '借出日期', value: rec.loanedOn ?? '—' },
      { label: '到期日', value: rec.dueOn },
      { label: '归还日期', value: rec.returnedOn ?? '—' },
      { label: '延期次数', value: String(rec.extensionCount) },
      { label: '关联审批单', value: rec.approvalId ?? '—' },
      { label: '状态', value: rec.statusLabel },
      { label: '创建时间', value: rec.createdAt },
      { label: '更新时间', value: rec.updatedAt },
    ],
    actions,
    sections: [
      {
        title: `流转日志（${events.length} 条）`,
        emptyText: '暂无流转记录。',
        columns: ['时间', '动作', '从', '到', '操作人', '备注'],
        rows: events.map((e) => ({ cells: [e.decidedAt, e.actionLabel, e.fromStatusLabel, e.toStatusLabel, e.operatorName, e.comment || '—'] })),
      },
    ],
    principalName: principal.displayName,
  });
  return { ...vm, detail: vm, loan: rec, events };
}
