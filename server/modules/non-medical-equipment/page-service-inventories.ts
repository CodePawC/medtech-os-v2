/**
 * non-medical-equipment SSR 页面服务（盘点单部分）：盘点列表/新建/详情、写代理（saveInventoryForm / inventoryAction / checkInventoryItem）。
 * 继承 NmeChangePages 的依赖与公共助手，并作为页面服务聚合类被 index.ts 使用。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildInventoryFilterSelects, buildNmePagination, buildNmeTabs } from './page-model.js';
import { toInventoryRowVm } from './page-model-lists.js';
import { buildInventoryForm } from './page-model-forms.js';
import { buildInventoryDetailVm } from './page-model-detail.js';
import { NmeChangePages } from './page-service-changes.js';
import type { InventoryActionForm, InventoryForm, InventoryItemForm, InventoryListPageQuery } from './schema-forms.js';
import type { CreateInventoryBody, InventoryActionBody, InventoryItemUpdateBody } from './schema.js';

export class NmePageService extends NmeChangePages {
  async inventoryListPage(principal: RequestPrincipal, query: InventoryListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listInventories({
      q: query.q,
      status: query.status,
      departmentId: query.departmentId,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWrite(principal);
    const opts = await this.options();
    const filter = { q: query.q, status: query.status, departmentId: query.departmentId };
    return {
      tabs: buildNmeTabs('inventories'),
      rows: list.items.map(toInventoryRowVm),
      total: list.total,
      filters: { q: query.q ?? '', status: query.status ?? '', departmentId: query.departmentId ?? '' },
      selects: buildInventoryFilterSelects(filter, opts),
      pagination: buildNmePagination({
        basePath: '/non-medical-equipment/inventories',
        params: { q: query.q, status: query.status, departmentId: query.departmentId },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newInventoryPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const opts = await this.options();
    return {
      tabs: buildNmeTabs('inventories'),
      form: buildInventoryForm(opts, newSsrKey()),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  async inventoryDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const inventory = await this.svc.getInventory(id);
    const items = await this.svc.inventoryItems(id);
    const canWrite = this.canWrite(principal);
    const vm = buildInventoryDetailVm(
      inventory,
      items,
      canWrite,
      { startKey: newSsrKey(), completeKey: newSsrKey(), cancelKey: newSsrKey(), itemKeys: items.map(() => newSsrKey()) },
      buildNmeTabs('inventories'),
    );
    return { ...vm, principalName: principal.displayName };
  }

  async saveInventoryForm(principal: RequestPrincipal, form: InventoryForm, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: CreateInventoryBody = { title: form.title, departmentId: form.departmentId, remark: form.remark };
    return this.svc.createInventory(principal, body, { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey });
  }

  async inventoryAction(
    principal: RequestPrincipal,
    id: string,
    action: 'start' | 'complete' | 'cancel',
    form: InventoryActionForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: InventoryActionBody = { expectedVersion: form.expectedVersion, comment: form.comment };
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    if (action === 'start') return this.svc.startInventory(principal, id, body, c);
    if (action === 'complete') return this.svc.completeInventory(principal, id, body, c);
    return this.svc.cancelInventory(principal, id, body, c);
  }

  async checkInventoryItem(
    principal: RequestPrincipal,
    id: string,
    itemId: string,
    form: InventoryItemForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: number }; replayed: boolean }> {
    const body: InventoryItemUpdateBody = { result: form.result, actualLocation: form.actualLocation, remark: form.remark };
    const out = await this.svc.checkInventoryItem(principal, id, itemId, body, {
      ...ctx,
      idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey,
    });
    return { item: { id: out.item.id }, replayed: out.replayed };
  }
}
