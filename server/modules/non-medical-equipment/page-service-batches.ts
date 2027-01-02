/**
 * non-medical-equipment SSR 页面服务（入库批次部分）：批次列表/新建/详情、写代理（saveBatchForm / batchAction / batchIntakeForm）。
 * 继承 NmeEquipmentPages 的依赖与公共助手。
 */
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildBatchFilterSelects, buildNmePagination, buildNmeTabs } from './page-model.js';
import { toBatchRowVm } from './page-model-lists.js';
import { buildBatchForm } from './page-model-forms.js';
import { buildBatchDetailVm } from './page-model-detail.js';
import { shanghaiToday } from './view-model.js';
import { NmeEquipmentPages } from './page-service-equipment.js';
import type { BatchActionForm, BatchForm, BatchListPageQuery } from './schema-forms.js';
import type { BatchActionBody, CreateBatchBody } from './schema.js';
import { parseIntakeRows } from './schema-intake.js';

export class NmeBatchPages extends NmeEquipmentPages {
  async batchListPage(principal: RequestPrincipal, query: BatchListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listBatches({
      q: query.q,
      status: query.status,
      supplierId: query.supplierId,
      departmentId: query.departmentId,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWrite(principal);
    const opts = await this.options();
    const filter = { q: query.q, status: query.status, supplierId: query.supplierId, departmentId: query.departmentId };
    return {
      tabs: buildNmeTabs('batches'),
      rows: list.items.map(toBatchRowVm),
      total: list.total,
      filters: {
        q: query.q ?? '',
        status: query.status ?? '',
        supplierId: query.supplierId ?? '',
        departmentId: query.departmentId ?? '',
      },
      selects: buildBatchFilterSelects(filter, opts),
      pagination: buildNmePagination({
        basePath: '/non-medical-equipment/intake-batches',
        params: { q: query.q, status: query.status, supplierId: query.supplierId, departmentId: query.departmentId },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newBatchPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const opts = await this.options();
    return {
      tabs: buildNmeTabs('batches'),
      form: buildBatchForm(null, opts, newSsrKey(), shanghaiToday()),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  async batchDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const batch = await this.svc.getBatch(id);
    const items = await this.svc.batchEquipment(id);
    const canWrite = this.canWrite(principal);
    const vm = buildBatchDetailVm(
      batch,
      items,
      canWrite,
      { completeKey: newSsrKey(), cancelKey: newSsrKey(), intakeKey: newSsrKey() },
      buildNmeTabs('batches'),
    );
    return { ...vm, principalName: principal.displayName };
  }

  async saveBatchForm(principal: RequestPrincipal, form: BatchForm, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: CreateBatchBody = {
      batchNo: form.batchNo,
      supplierId: form.supplierId,
      departmentId: form.departmentId,
      intakeDate: form.intakeDate,
      remark: form.remark,
    };
    return this.svc.createBatch(principal, body, { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey });
  }

  async batchAction(
    principal: RequestPrincipal,
    id: string,
    action: 'complete' | 'cancel',
    form: BatchActionForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: BatchActionBody = { expectedVersion: form.expectedVersion, comment: form.comment };
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    return action === 'complete' ? this.svc.completeBatch(principal, id, body, c) : this.svc.cancelBatch(principal, id, body, c);
  }

  /** 批量入库表单：解析 rowsText → rows 后走 intakeBatch；解析失败抛 400 VALIDATION_ERROR（带行号/字段）。 */
  async batchIntakeForm(
    principal: RequestPrincipal,
    id: string,
    rowsText: string,
    expectedVersion: number,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const parsed = parseIntakeRows(rowsText);
    if (!parsed.ok) {
      const first = parsed.errors[0]!;
      const msg = first.line > 0 ? `第 ${first.line} 行：${first.message}` : first.message;
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, msg, { row: first.line, field: first.field, errors: parsed.errors });
    }
    return this.svc.intakeBatch(principal, id, { rows: parsed.rows, expectedVersion }, ctx);
  }
}
