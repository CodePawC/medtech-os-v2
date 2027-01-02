/**
 * fixed-assets SSR 页面服务（变更申请 / 盘点单部分）：
 * 列表/新建/详情 + 写操作代理（创建、开始/完成/取消、明细盘点、批准/驳回/撤销）。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildFixedAssetsPagination, buildFixedAssetsTabs, fld } from './page-model.js';
import { toChangeRowVm, toInventoryRowVm } from './page-model-lists.js';
import { buildChangeDetailVm, buildInventoryDetailVm } from './page-model-detail.js';
import {
  buildChangeFilterSelects,
  buildChangeForm,
  buildInventoryFilterSelects,
  buildInventoryForm,
  buildInventoryItemForm,
} from './page-model-forms.js';
import { FixedAssetsCardPages } from './page-service-cards.js';
import type {
  ChangeDecisionForm,
  ChangeForm,
  InventoryActionForm,
  InventoryForm,
  InventoryItemForm,
} from './schema-forms.js';
import type {
  ChangeDecisionBody,
  ChangeListPageQuery,
  CreateChangeBody,
  CreateInventoryBody,
  InventoryActionBody,
  InventoryItemCheckBody,
  InventoryListPageQuery,
} from './schema.js';

export class FixedAssetsChangeInvPages extends FixedAssetsCardPages {
  // ---------- 变更申请 ----------

  async changeListPage(principal: RequestPrincipal, query: ChangeListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listChanges(principal, {
      q: query.q,
      assetId: query.assetId,
      changeType: query.changeType,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFixedAssets(principal);
    return {
      tabs: buildFixedAssetsTabs('changes'),
      rows: list.items.map(toChangeRowVm),
      total: list.total,
      filters: { q: query.q ?? '', assetId: query.assetId ?? '', changeType: query.changeType ?? '', status: query.status ?? '' },
      selects: buildChangeFilterSelects({ changeType: query.changeType, status: query.status }),
      pagination: buildFixedAssetsPagination({
        basePath: '/fixed-assets/changes',
        params: { q: query.q, assetId: query.assetId, changeType: query.changeType, status: query.status },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newChangePage(principal: RequestPrincipal, presetAssetId: string = ''): Promise<Record<string, unknown>> {
    const options = await this.assetOptions();
    const preset = options.some((o) => o.value === presetAssetId) ? presetAssetId : '';
    return {
      tabs: buildFixedAssetsTabs('changes'),
      form: buildChangeForm(newSsrKey(), options, preset),
      canWrite: this.canWriteFixedAssets(principal),
      principalName: principal.displayName,
    };
  }

  async changeDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const change = await this.svc.getChange(principal, id);
    const canWrite = this.canWriteFixedAssets(principal);
    const keys = {
      approve: newSsrKey(),
      reject: newSsrKey(),
      cancel: newSsrKey(),
      comment: newSsrKey(),
    };
    const decisionForm = buildChangeDecisionForm(keys.comment);
    const vm = buildChangeDetailVm(change, canWrite, keys, decisionForm);
    return { ...vm, tabs: buildFixedAssetsTabs('changes'), principalName: principal.displayName };
  }

  async saveChangeForm(
    principal: RequestPrincipal,
    form: ChangeForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: CreateChangeBody = {
      assetId: form.assetId,
      changeType: form.changeType,
      targetAssetId: form.targetAssetId,
      fromDepartment: form.fromDepartment,
      toDepartment: form.toDepartment,
      fromPerson: form.fromPerson,
      toPerson: form.toPerson,
      amount: form.amount,
      allocatedAmount: form.allocatedAmount,
      allocationRatio: form.allocationRatio,
      reason: form.reason,
      _idempotencyKey: form._idempotencyKey,
    };
    return this.svc.createChange(principal, body, c);
  }

  async changeDecisionAction(
    principal: RequestPrincipal,
    id: string,
    decision: 'approve' | 'reject' | 'cancel',
    form: ChangeDecisionForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: ChangeDecisionBody = { expectedVersion: form.expectedVersion, comment: form.comment, _idempotencyKey: form._idempotencyKey };
    if (decision === 'approve') return this.svc.approveChange(principal, id, body, c);
    if (decision === 'reject') return this.svc.rejectChange(principal, id, body, c);
    return this.svc.cancelChange(principal, id, body, c);
  }

  // ---------- 盘点单 ----------

  async inventoryListPage(principal: RequestPrincipal, query: InventoryListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listInventories(principal, {
      q: query.q,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFixedAssets(principal);
    return {
      tabs: buildFixedAssetsTabs('inventories'),
      rows: list.items.map(toInventoryRowVm),
      total: list.total,
      filters: { q: query.q ?? '', status: query.status ?? '' },
      selects: buildInventoryFilterSelects({ status: query.status }),
      pagination: buildFixedAssetsPagination({
        basePath: '/fixed-assets/inventories',
        params: { q: query.q, status: query.status },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newInventoryPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildFixedAssetsTabs('inventories'),
      form: buildInventoryForm(newSsrKey()),
      canWrite: this.canWriteFixedAssets(principal),
      principalName: principal.displayName,
    };
  }

  async inventoryDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const detail = await this.svc.getInventoryDetail(principal, id);
    const canWrite = this.canWriteFixedAssets(principal);
    const keys = { start: newSsrKey(), complete: newSsrKey(), cancel: newSsrKey() };
    const vm = buildInventoryDetailVm(detail.item, detail.items, canWrite, keys, buildInventoryItemForm(newSsrKey()));
    return { ...vm, tabs: buildFixedAssetsTabs('inventories'), principalName: principal.displayName };
  }

  async saveInventoryForm(
    principal: RequestPrincipal,
    form: InventoryForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: CreateInventoryBody = { title: form.title, remark: form.remark, _idempotencyKey: form._idempotencyKey };
    return this.svc.createInventory(principal, body, c);
  }

  async inventoryAction(
    principal: RequestPrincipal,
    id: string,
    action: 'start' | 'complete' | 'cancel',
    form: InventoryActionForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: InventoryActionBody = { expectedVersion: form.expectedVersion, _idempotencyKey: form._idempotencyKey };
    if (action === 'start') return this.svc.startInventory(principal, id, body, c);
    if (action === 'complete') return this.svc.completeInventory(principal, id, body, c);
    return this.svc.cancelInventory(principal, id, body, c);
  }

  async checkInventoryItemAction(
    principal: RequestPrincipal,
    id: string,
    itemId: number,
    form: InventoryItemForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: number }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: InventoryItemCheckBody = {
      result: form.result as InventoryItemCheckBody['result'],
      actualLocation: form.actualLocation,
      remark: form.remark,
      _idempotencyKey: form._idempotencyKey,
    };
    const out = await this.svc.checkInventoryItem(principal, id, itemId, body, c);
    return { item: { id: out.item.id }, replayed: out.replayed };
  }
}

// 变更审批意见行内表单（模板内联渲染，仅 pending 且可写时出现）。
function buildChangeDecisionForm(idempotencyKey: string): import('./page-model-forms.js').FixedAssetsFormVm {
  const fields = [fld('comment', '审批意见', 'textarea', '', { maxLength: 1000, placeholder: '批准/驳回/撤销说明（可选）' })];
  return {
    mode: 'create',
    title: '审批意见',
    action: '',
    fields,
    expectedVersion: null,
    idempotencyKey,
    submitLabel: '提交',
    cancelHref: '',
  };
}
