/**
 * fixed-assets SSR 页面服务（导入批次 / 对账部分）：
 * 列表/新建/详情 + 写操作代理（导入批次 CSV 解析创建、处理、取消；对账创建/计算/关闭/取消）。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildFixedAssetsPagination, buildFixedAssetsTabs } from './page-model.js';
import { toImportBatchRowVm, toReconciliationRowVm } from './page-model-lists.js';
import { buildImportBatchDetailVm, buildReconciliationDetailVm } from './page-model-detail.js';
import {
  buildImportFilterSelects,
  buildImportForm,
  buildReconciliationFilterSelects,
  buildReconciliationForm,
} from './page-model-forms.js';
import { FixedAssetsChangeInvPages } from './page-service-ledgers.js';
import { parseImportCsv, type ImportForm, type ImportActionForm, type ReconciliationActionForm, type ReconciliationForm } from './schema-forms.js';
import { shanghaiToday } from './view-model.js';
import type {
  CreateImportBatchBody,
  CreateReconciliationBody,
  ImportActionBody,
  ImportBatchListPageQuery,
  ReconciliationActionBody,
  ReconciliationListPageQuery,
} from './schema.js';

export class FixedAssetsLedgerPages extends FixedAssetsChangeInvPages {
  // ---------- 导入批次 ----------

  async importBatchListPage(principal: RequestPrincipal, query: ImportBatchListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listImportBatches(principal, {
      q: query.q,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFixedAssets(principal);
    return {
      tabs: buildFixedAssetsTabs('imports'),
      rows: list.items.map(toImportBatchRowVm),
      total: list.total,
      filters: { q: query.q ?? '', status: query.status ?? '' },
      selects: buildImportFilterSelects({ status: query.status }),
      pagination: buildFixedAssetsPagination({
        basePath: '/fixed-assets/import-batches',
        params: { q: query.q, status: query.status },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newImportBatchPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildFixedAssetsTabs('imports'),
      form: buildImportForm(newSsrKey()),
      canWrite: this.canWriteFixedAssets(principal),
      principalName: principal.displayName,
    };
  }

  async importBatchDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const detail = await this.svc.getImportBatchDetail(principal, id);
    const canWrite = this.canWriteFixedAssets(principal);
    const keys = { process: newSsrKey(), cancel: newSsrKey() };
    const vm = buildImportBatchDetailVm(detail.item, detail.rows, canWrite, keys);
    return { ...vm, tabs: buildFixedAssetsTabs('imports'), principalName: principal.displayName };
  }

  async saveImportBatchForm(
    principal: RequestPrincipal,
    form: ImportForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const parsed = parseImportCsv(form.rowsText);
    if (parsed.error !== null) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, parsed.error);
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: CreateImportBatchBody = {
      batchNo: form.batchNo,
      sourceFilename: form.sourceFilename,
      remark: form.remark,
      importMode: form.importMode,
      rows: parsed.rows,
      _idempotencyKey: form._idempotencyKey,
    };
    return this.svc.createImportBatch(principal, body, c);
  }

  async importAction(
    principal: RequestPrincipal,
    id: string,
    action: 'process' | 'cancel',
    form: ImportActionForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: ImportActionBody = { expectedVersion: form.expectedVersion, _idempotencyKey: form._idempotencyKey };
    if (action === 'process') return this.svc.processImportBatch(principal, id, body, c);
    return this.svc.cancelImportBatch(principal, id, body, c);
  }

  // ---------- 对账单 ----------

  async reconciliationListPage(principal: RequestPrincipal, query: ReconciliationListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listReconciliations(principal, {
      q: query.q,
      period: query.period,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFixedAssets(principal);
    return {
      tabs: buildFixedAssetsTabs('reconciliations'),
      rows: list.items.map(toReconciliationRowVm),
      total: list.total,
      filters: { q: query.q ?? '', period: query.period ?? '', status: query.status ?? '' },
      selects: buildReconciliationFilterSelects({ status: query.status }),
      pagination: buildFixedAssetsPagination({
        basePath: '/fixed-assets/reconciliations',
        params: { q: query.q, period: query.period, status: query.status },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newReconciliationPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildFixedAssetsTabs('reconciliations'),
      form: buildReconciliationForm(newSsrKey(), shanghaiToday().slice(0, 7)),
      canWrite: this.canWriteFixedAssets(principal),
      principalName: principal.displayName,
    };
  }

  async reconciliationDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const rec = await this.svc.getReconciliation(principal, id);
    const canWrite = this.canWriteFixedAssets(principal);
    const keys = { compute: newSsrKey(), close: newSsrKey(), cancel: newSsrKey() };
    const vm = buildReconciliationDetailVm(rec, canWrite, keys);
    return { ...vm, tabs: buildFixedAssetsTabs('reconciliations'), principalName: principal.displayName };
  }

  async saveReconciliationForm(
    principal: RequestPrincipal,
    form: ReconciliationForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: CreateReconciliationBody = {
      title: form.title,
      period: form.period,
      note: form.note,
      _idempotencyKey: form._idempotencyKey,
    };
    return this.svc.createReconciliation(principal, body, c);
  }

  async reconciliationAction(
    principal: RequestPrincipal,
    id: string,
    action: 'compute' | 'close' | 'cancel',
    form: ReconciliationActionForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: ReconciliationActionBody = { expectedVersion: form.expectedVersion, _idempotencyKey: form._idempotencyKey };
    if (action === 'compute') return this.svc.computeReconciliation(principal, id, body, c);
    if (action === 'close') return this.svc.closeReconciliation(principal, id, body, c);
    return this.svc.cancelReconciliation(principal, id, body, c);
  }
}
