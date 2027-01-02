/**
 * fixed-assets SSR 页面服务（资产卡片与折旧部分）：
 * 卡片列表/新建/编辑/详情（卡片 + 履历 + 折旧明细 + 关联变更 + 计提表单）与写操作代理。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildFixedAssetsPagination, buildFixedAssetsTabs, buildAssetStatusActions } from './page-model.js';
import { toAssetRowVm } from './page-model-lists.js';
import { buildAssetDetailVm } from './page-model-detail.js';
import { buildAssetFilterSelects, buildAssetForm, buildBatchDepreciateForm, buildDepreciateForm } from './page-model-forms.js';
import { shanghaiToday, toBatchDepreciateResultVm, type BatchDepreciateResultVm } from './view-model.js';
import { FixedAssetsPageCore, badRequest, readonlyError } from './page-service-core.js';
import type { AssetForm, BatchDepreciateForm, DepreciateForm } from './schema-forms.js';
import type {
  AssetListPageQuery,
  AssetStatusBody,
  BatchDepreciateBody,
  CreateAssetBody,
  DepreciateBody,
  UpdateAssetBody,
} from './schema.js';

export class FixedAssetsCardPages extends FixedAssetsPageCore {
  // ---------- 固定资产卡片 ----------

  async assetListPage(principal: RequestPrincipal, query: AssetListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listAssets(principal, {
      q: query.q,
      category: query.category,
      status: query.status,
      usingDepartment: query.usingDepartment,
      page: query.page,
      pageSize: query.pageSize,
    });
    const summary = await this.svc.assetsSummary(principal, {
      q: query.q,
      category: query.category,
      status: query.status,
      usingDepartment: query.usingDepartment,
    });
    const canWrite = this.canWriteFixedAssets(principal);
    const filter = { q: query.q, category: query.category, status: query.status, usingDepartment: query.usingDepartment };
    // 导出链接保留当前筛选 querystring（与列表/汇总同口径；空值/未定义不写入）
    const exportParams = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) {
      if (v !== undefined && v !== '') exportParams.set(k, v);
    }
    const exportQs = exportParams.toString();
    const exportHref = `/api/v2/fixed-assets/export${exportQs ? `?${exportQs}` : ''}`;
    return {
      tabs: buildFixedAssetsTabs('cards'),
      rows: list.items.map((v) => toAssetRowVm(v, canWrite)),
      total: list.total,
      summary: {
        count: summary.count,
        originalLabel: `¥${summary.originalTotal}`,
        accumulatedLabel: `¥${summary.accumulatedTotal}`,
        netLabel: `¥${summary.netTotal}`,
      },
      exportHref,
      filters: {
        q: query.q ?? '',
        category: query.category ?? '',
        status: query.status ?? '',
        usingDepartment: query.usingDepartment ?? '',
      },
      selects: buildAssetFilterSelects(filter),
      pagination: buildFixedAssetsPagination({
        basePath: '/fixed-assets',
        params: { q: query.q, category: query.category, status: query.status, usingDepartment: query.usingDepartment },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newAssetPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildFixedAssetsTabs('cards'),
      form: buildAssetForm('create', null, newSsrKey(), await this.equipmentOptions()),
      canWrite: this.canWriteFixedAssets(principal),
      principalName: principal.displayName,
    };
  }

  async editAssetPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const asset = await this.svc.getAsset(principal, id);
    if (asset.status === 'disposed') throw readonlyError('已处置固定资产为只读，不可编辑');
    return {
      tabs: buildFixedAssetsTabs('cards'),
      form: buildAssetForm('edit', asset, newSsrKey(), await this.equipmentOptions()),
      canWrite: this.canWriteFixedAssets(principal),
      principalName: principal.displayName,
    };
  }

  async assetDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const detail = await this.svc.getAssetDetail(principal, id);
    const [history, changes] = await Promise.all([
      this.svc.listAssetHistoryForPage(principal, id),
      this.svc.listAssetChanges(principal, id),
    ]);
    const canWrite = this.canWriteFixedAssets(principal);
    const period = shanghaiToday().slice(0, 7);
    const statusKeys: Record<string, string> = {};
    for (const s of ['in_use', 'idle', 'pending_scrap', 'disposed']) statusKeys[s] = newSsrKey();
    const statusActions = buildAssetStatusActions(detail.item, canWrite, statusKeys);
    const form = buildDepreciateForm(id, newSsrKey(), period);
    const vm = buildAssetDetailVm(detail.item, history, detail.entries, changes, canWrite, form, statusActions);
    return { ...vm, tabs: buildFixedAssetsTabs('cards'), principalName: principal.displayName };
  }

  async saveAssetForm(
    principal: RequestPrincipal,
    form: AssetForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      name: form.name,
      category: form.category,
      originalValue: form.originalValue,
      residualRate: form.residualRate,
      usefulLifeYears: form.usefulLifeYears,
      depreciationMethod: form.depreciationMethod,
      startDate: form.startDate,
      usingDepartment: form.usingDepartment,
      responsiblePerson: form.responsiblePerson,
      equipmentId: form.equipmentId,
      remark: form.remark,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      if (!form.cardNo) throw badRequest('卡片编号不能为空');
      const body: UpdateAssetBody = { expectedVersion: opts.expectedVersion, ...common, cardNo: form.cardNo, status: form.status };
      return this.svc.updateAsset(principal, opts.id, body, c);
    }
    const body: CreateAssetBody = { ...common, cardNo: form.cardNo, status: form.status };
    return this.svc.createAsset(principal, body, c);
  }

  async assetStatusAction(
    principal: RequestPrincipal,
    id: string,
    body: AssetStatusBody,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    return this.svc.changeAssetStatus(principal, id, body, c);
  }

  async depreciateAction(
    principal: RequestPrincipal,
    id: string,
    form: DepreciateForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: DepreciateBody = { period: form.period, note: form.note, _idempotencyKey: form._idempotencyKey };
    return this.svc.depreciate(principal, id, body, c);
  }

  // ---------- 批量折旧 ----------

  async batchDepreciatePage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const period = shanghaiToday().slice(0, 7);
    const canWrite = this.canWriteFixedAssets(principal);
    return {
      tabs: buildFixedAssetsTabs('cards'),
      form: canWrite ? buildBatchDepreciateForm(newSsrKey(), period) : null,
      canWrite,
      principalName: principal.displayName,
    };
  }

  async depreciateBatchAction(
    principal: RequestPrincipal,
    form: BatchDepreciateForm,
    ctx: RequestCtx = {},
  ): Promise<{ resultVm: BatchDepreciateResultVm; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const body: BatchDepreciateBody = { period: form.period, note: form.note, _idempotencyKey: form._idempotencyKey };
    const out = await this.svc.depreciateBatch(principal, body, c);
    return { resultVm: toBatchDepreciateResultVm(out.item), replayed: out.replayed };
  }
}
