/**
 * non-medical-equipment SSR 页面服务（设备台账部分）：设备列表/新建/编辑/详情与写代理（saveForm / changeStatus）。
 * 继承 NmePageCore 的依赖与公共助手；批次/变动单/盘点见 page-service-batches.ts / page-service-changes.ts / page-service-inventories.ts。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildEquipmentFilterSelects, buildNmePagination, buildNmeTabs } from './page-model.js';
import { toEquipmentRowVm } from './page-model-lists.js';
import { buildEquipmentForm, type NmeFormVm } from './page-model-forms.js';
import { buildEquipmentDetailVm } from './page-model-detail.js';
import { formatMoney } from './view-model.js';
import { NmePageCore, badRequest } from './page-service-core.js';
import type { EquipmentForm, EquipmentStatusForm, EquipmentListPageQuery } from './schema-forms.js';
import type { CreateEquipmentBody, EquipmentStatusBody, UpdateEquipmentBody } from './schema.js';

export class NmeEquipmentPages extends NmePageCore {
  async equipmentListPage(principal: RequestPrincipal, query: EquipmentListPageQuery): Promise<Record<string, unknown>> {
    const filter = { q: query.q, categoryId: query.categoryId, departmentId: query.departmentId, status: query.status };
    const [list, sum] = await Promise.all([this.svc.listEquipment({ ...filter, page: query.page, pageSize: query.pageSize }), this.svc.equipmentSummary(filter)]);
    const canWrite = this.canWrite(principal);
    const opts = await this.options();
    const exportParams = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) {
      if (v !== undefined && v !== '') exportParams.set(k, v);
    }
    const exportQs = exportParams.toString();
    const exportHref = `/api/v2/non-medical-equipment/export${exportQs ? `?${exportQs}` : ''}`;
    return {
      tabs: buildNmeTabs('equipment'),
      rows: list.items.map(toEquipmentRowVm),
      total: list.total,
      summary: {
        totalCount: sum.totalCount,
        totalAmountLabel: formatMoney(sum.totalAmount) || '¥0.00',
      },
      exportHref,
      filters: {
        q: query.q ?? '',
        categoryId: query.categoryId ?? '',
        departmentId: query.departmentId ?? '',
        status: query.status ?? '',
      },
      selects: buildEquipmentFilterSelects(filter, opts),
      pagination: buildNmePagination({
        basePath: '/non-medical-equipment',
        params: { q: query.q, categoryId: query.categoryId, departmentId: query.departmentId, status: query.status },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newEquipmentPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const opts = await this.options();
    return {
      tabs: buildNmeTabs('equipment'),
      form: buildEquipmentForm('create', null, opts, newSsrKey()),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  async editEquipmentPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const equipment = await this.svc.getEquipment(id);
    const opts = await this.options();
    return {
      tabs: buildNmeTabs('equipment'),
      form: buildEquipmentForm('edit', equipment, opts, newSsrKey()),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  async equipmentDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const equipment = await this.svc.getEquipment(id);
    const history = await this.svc.equipmentHistory(id);
    const canWrite = this.canWrite(principal);
    const vm = buildEquipmentDetailVm(equipment, history, canWrite, buildNmeTabs('equipment'), newSsrKey());
    return { ...vm, principalName: principal.displayName };
  }

  async saveEquipmentForm(
    principal: RequestPrincipal,
    form: EquipmentForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      name: form.name,
      categoryId: form.categoryId,
      departmentId: form.departmentId,
      supplierId: form.supplierId,
      responsibleStaffId: form.responsibleStaffId,
      model: form.model,
      serialNo: form.serialNo,
      manufacturer: form.manufacturer,
      status: form.status,
      location: form.location,
      purchaseAmount: form.purchaseAmount === '' ? null : form.purchaseAmount,
      purchasedAt: form.purchasedAt === '' ? null : form.purchasedAt,
      warrantyUntil: form.warrantyUntil === '' ? null : form.warrantyUntil,
      intakeBatchId: form.intakeBatchId,
      remark: form.remark,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      const body: UpdateEquipmentBody = {
        expectedVersion: opts.expectedVersion,
        ...common,
        comment: form.comment,
      };
      return this.svc.updateEquipment(principal, opts.id, body, c);
    }
    const body: CreateEquipmentBody = { assetCode: form.assetCode, ...common };
    return this.svc.createEquipment(principal, body, c);
  }

  async equipmentStatusAction(
    principal: RequestPrincipal,
    id: string,
    form: EquipmentStatusForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: EquipmentStatusBody = {
      status: form.status,
      expectedVersion: form.expectedVersion,
      comment: form.comment,
    };
    return this.svc.changeEquipmentStatus(principal, id, body, {
      ...ctx,
      idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey,
    });
  }

  /** 供页面路由回填表单字段类型。 */
  asFormVm(form: NmeFormVm): NmeFormVm {
    return form;
  }
}