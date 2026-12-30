/**
 * finance SSR 详情页视图模型单元测试（纯函数，无 DB）：合同/发票/预算/固定资产详情页的
 * 状态动作、编辑/变更/执行/计提入口、只读提示与核验人展示。列表/表单/筛选见 finance-page.test.ts。
 */
import { describe, it, expect } from 'vitest';
import { buildContractChangeForm, buildBudgetExecutionForm, buildDepreciationForm } from '../../server/modules/finance/page-model-forms.js';
import {
  buildAssetDetailVm,
  buildBudgetDetailVm,
  buildContractDetailVm,
  buildInvoiceDetailVm,
} from '../../server/modules/finance/page-model-detail.js';
import { toAssetView, toBudgetView, toContractChangeView, toContractView, toDepreciationView, toInvoiceView } from '../../server/modules/finance/view-model.js';
import { TODAY, bdgRow, ccRow, ctRow, dprRow, faRow, invRow } from './finance-fixture.js';

describe('finance page-model 详情页视图模型', () => {
  const keys = (actions: readonly string[]): Record<string, string> => Object.fromEntries(actions.map((a) => [a, `key-${a}`]));

  it('buildContractDetailVm：按状态给出动作/编辑/变更入口；归档只读；只读角色无动作', () => {
    const active = toContractView(ctRow({ end_date: '2026-07-10' }), TODAY);
    const changeForm = buildContractChangeForm(active.id, 'ck', TODAY);
    const vm = buildContractDetailVm(active, [toContractChangeView(ccRow())], [toInvoiceView(invRow())], true, { statusKeys: keys(['mark_partially_invoiced', 'mark_fully_invoiced', 'mark_expiring', 'archive']), changeCreateKey: 'ck', today: TODAY }, changeForm);
    expect(vm).toMatchObject({
      statusTone: 'info',
      expiryTone: 'warn',
      hasExpiry: true,
      amountLabel: '¥1200000.00',
      invoicedTotalLabel: '¥0.00',
      projectLabel: '—',
      periodLabel: '2026-01-01 至 2026-07-10',
      canWrite: true,
      canEdit: true,
      canAddChange: true,
      editHref: `/finance/contracts/${active.id}/edit`,
      backHref: '/finance/contracts',
      readOnlyNotice: null,
    });
    expect(vm.statusActions.map((a) => a.action)).toEqual(['mark_partially_invoiced', 'mark_fully_invoiced', 'mark_expiring', 'archive']);
    expect(vm.statusActions[0]).toMatchObject({ label: '标记部分开票', key: 'key-mark_partially_invoiced', primary: false });
    expect(vm.changes).toHaveLength(1);
    expect(vm.invoices[0]?.editHref).toBe(`/finance/invoices/${vm.invoices[0]?.id}/edit`);
    expect(vm.changeForm.idempotencyKey).toBe('ck');

    const archived = toContractView(ctRow({ status: 'archived' }), TODAY);
    const av = buildContractDetailVm(archived, [], [], true, { statusKeys: keys(['reopen']), changeCreateKey: 'k', today: TODAY }, changeForm);
    expect(av).toMatchObject({ canEdit: false, canAddChange: false, editHref: null, readOnlyNotice: '合同已归档，资料只读；如需修改请先恢复履行。' });
    expect(av.statusActions).toEqual([{ action: 'reopen', label: '恢复履行', key: 'key-reopen', primary: true }]);

    const ro = buildContractDetailVm(active, [], [], false, { statusKeys: {}, changeCreateKey: 'k', today: TODAY }, changeForm);
    expect(ro).toMatchObject({ canWrite: false, canEdit: false, canAddChange: false, editHref: null, statusActions: [] });
    expect(ro.invoices).toEqual([]);
  });

  it('buildInvoiceDetailVm：按状态给出动作；仅待核验可编辑；核验人展示', () => {
    const pending = toInvoiceView(invRow());
    const vm = buildInvoiceDetailVm(pending, true, keys(['verify', 'reject']));
    expect(vm).toMatchObject({
      statusTone: 'warn',
      exclTaxLabel: '¥1000.00',
      taxLabel: '¥130.00（税率 13.00%）',
      totalLabel: '¥1130.00',
      contractLabel: '未关联合同',
      canEdit: true,
      editHref: `/finance/invoices/${pending.id}/edit`,
      backHref: '/finance/invoices',
      verifiedLabel: '尚未核验',
    });
    expect(vm.statusActions.map((a) => a.action)).toEqual(['verify', 'reject']);
    expect(vm.statusActions[0]).toMatchObject({ label: '核验通过', key: 'key-verify', primary: true });

    const paid = toInvoiceView(invRow({ status: 'paid_archived', verified_by: 'U', verified_by_name: '财务甲', verified_at: new Date('2026-02-03T04:05:00Z'), contract_code: 'CT-2026-001', contract_name: '影像设备采购合同' }));
    const pv = buildInvoiceDetailVm(paid, true, {});
    expect(pv).toMatchObject({ canEdit: false, editHref: null, verifiedLabel: '财务甲 · 2026-02-03 12:05', contractLabel: 'CT-2026-001 · 影像设备采购合同', statusActions: [] });
    const rejected = buildInvoiceDetailVm(toInvoiceView(invRow({ status: 'rejected' })), true, keys(['reopen']));
    expect(rejected.statusActions.map((a) => a.action)).toEqual(['reopen']);
    expect(rejected.canEdit).toBe(false);
    const ro = buildInvoiceDetailVm(pending, false, {});
    expect(ro).toMatchObject({ canWrite: false, canEdit: false, editHref: null, statusActions: [] });
  });

  it('buildBudgetDetailVm：按状态给出动作/执行登记/只读提示', () => {
    const draft = toBudgetView(bdgRow({ status: 'draft', executed_amount: '0.00' }));
    const form = buildBudgetExecutionForm(draft.id, 'ek');
    const dv = buildBudgetDetailVm(draft, true, { statusKeys: keys(['approve']) }, form);
    expect(dv).toMatchObject({ statusTone: 'warn', amountLabel: '¥1000000.00', executedLabel: '¥0.00', remainingLabel: '¥1000000.00', percentLabel: '0%', canEdit: true, canExecute: false, editHref: `/finance/budgets/${draft.id}/edit`, readOnlyNotice: null });
    expect(dv.statusActions.map((a) => a.action)).toEqual(['approve']);

    const executing = toBudgetView(bdgRow({ status: 'executing' }));
    const ev = buildBudgetDetailVm(executing, true, { statusKeys: keys(['close']) }, form);
    expect(ev).toMatchObject({ canEdit: true, canExecute: true, percentLabel: '25%' });
    expect(ev.statusActions.map((a) => a.action)).toEqual(['close']);

    const closed = toBudgetView(bdgRow({ status: 'closed' }));
    const cv = buildBudgetDetailVm(closed, true, { statusKeys: {} }, form);
    expect(cv).toMatchObject({ canEdit: false, canExecute: false, editHref: null, readOnlyNotice: '预算已关闭，资料与执行金额只读。', statusActions: [] });

    const ro = buildBudgetDetailVm(executing, false, { statusKeys: {} }, form);
    expect(ro).toMatchObject({ canWrite: false, canEdit: false, canExecute: false, statusActions: [] });
  });

  it('buildAssetDetailVm：折旧明细、处置只读、关联设备标签、可写/只读角色', () => {
    const asset = toAssetView(faRow({ equipment_id: 'EQ-00000001', equipment_name: 'DR 主机' }));
    const form = buildDepreciationForm(asset.id, 'dk', '2026-07', [], true);
    const vm = buildAssetDetailVm(asset, [toDepreciationView(dprRow())], true, form, []);
    expect(vm).toMatchObject({
      statusTone: 'ok',
      originalLabel: '¥10000.00',
      accumulatedLabel: '¥0.00',
      netLabel: '¥10000.00',
      equipmentLabel: 'EQ-00000001 · DR 主机',
      canEdit: true,
      canAccrue: true,
      editHref: `/finance/fixed-assets/${asset.id}/edit`,
      backHref: '/finance/fixed-assets',
      readOnlyNotice: null,
    });
    expect(vm.entries).toHaveLength(1);
    expect(vm.entries[0]?.assetHref).toBe(`/finance/fixed-assets/${asset.id}`);
    expect(vm.depreciationForm.idempotencyKey).toBe('dk');

    const disposed = toAssetView(faRow({ status: 'disposed', equipment_id: 'EQ-00000001', equipment_name: null }));
    const dv = buildAssetDetailVm(disposed, [], true, form, []);
    expect(dv).toMatchObject({ canEdit: false, canAccrue: false, editHref: null, equipmentLabel: 'EQ-00000001', readOnlyNotice: '资产已处置，卡片与折旧记录只读。' });
    expect(buildAssetDetailVm(toAssetView(faRow()), [], true, form, []).equipmentLabel).toBe('—');

    const ro = buildAssetDetailVm(asset, [], false, form, []);
    expect(ro).toMatchObject({ canWrite: false, canEdit: false, canAccrue: false, editHref: null });
  });
});
