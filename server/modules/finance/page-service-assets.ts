/**
 * finance SSR 页面服务（固定资产与折旧部分，从 page-service.ts 拆出）：
 * 固定资产列表/新建/编辑/详情（卡片 + 折旧明细 + 计提表单）与折旧明细列表/计提提交。
 * 继承 FinanceBudgetPages（链式复用 FinancePageCore 的依赖与公共助手）。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildFinancePagination, buildFinanceTabs } from './page-model.js';
import { toAssetRowVm, toDepreciationRowVm } from './page-model-lists.js';
import { buildAssetDetailVm } from './page-model-detail.js';
import { buildAssetFilterSelects, buildAssetForm, buildDepreciationFilterSelects, buildDepreciationForm } from './page-model-forms.js';
import { shanghaiToday } from './view-model.js';
import { FinanceBudgetPages } from './page-service-budget.js';
import { badRequest, readonlyError } from './page-service-core.js';
import type { AssetForm, DepreciationForm } from './schema-forms.js';
import type {
  AccrueDepreciationBody,
  AssetListPageQuery,
  CreateAssetBody,
  DepreciationListPageQuery,
  UpdateAssetBody,
} from './schema.js';

export class FinanceAssetPages extends FinanceBudgetPages {
  // ---------- 固定资产 ----------

  async assetListPage(principal: RequestPrincipal, query: AssetListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listAssets(principal, {
      q: query.q,
      category: query.category,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFinance(principal);
    const filter = { q: query.q, category: query.category, status: query.status };
    return {
      tabs: buildFinanceTabs('assets'),
      rows: list.items.map((v) => toAssetRowVm(v, canWrite)),
      total: list.total,
      filters: { q: query.q ?? '', category: query.category ?? '', status: query.status ?? '' },
      selects: buildAssetFilterSelects(filter),
      pagination: buildFinancePagination({ basePath: '/finance/fixed-assets', params: { q: query.q, category: query.category, status: query.status }, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newAssetPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildFinanceTabs('assets'),
      form: buildAssetForm('create', null, newSsrKey(), await this.equipmentOptions()),
      canWrite: this.canWriteFinance(principal),
      principalName: principal.displayName,
    };
  }

  async editAssetPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const asset = await this.svc.getAsset(principal, id);
    if (asset.status === 'disposed') throw readonlyError('已处置固定资产为只读，不可编辑');
    return {
      tabs: buildFinanceTabs('assets'),
      form: buildAssetForm('edit', asset, newSsrKey(), await this.equipmentOptions()),
      canWrite: this.canWriteFinance(principal),
      principalName: principal.displayName,
    };
  }

  async assetDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const detail = await this.svc.getAssetDetail(principal, id);
    const canWrite = this.canWriteFinance(principal);
    const period = shanghaiToday().slice(0, 7);
    const vm = buildAssetDetailVm(detail.item, detail.entries, canWrite, buildDepreciationForm(id, newSsrKey(), period, [], true), []);
    return { ...vm, tabs: buildFinanceTabs('assets'), principalName: principal.displayName };
  }

  async saveAssetForm(
    principal: RequestPrincipal,
    form: AssetForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      cardNo: form.cardNo,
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
      const body: UpdateAssetBody = { expectedVersion: opts.expectedVersion, ...common, status: form.status };
      return this.svc.updateAsset(principal, opts.id, body, c);
    }
    const body: CreateAssetBody = { ...common, status: form.status };
    return this.svc.createAsset(principal, body, c);
  }

  // ---------- 折旧 ----------

  async depreciationListPage(principal: RequestPrincipal, query: DepreciationListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listDepreciation(principal, {
      assetId: query.assetId,
      period: query.period,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFinance(principal);
    const filter = { assetId: query.assetId, period: query.period };
    const assetOptions = await this.assetOptions();
    return {
      tabs: buildFinanceTabs('depreciation'),
      rows: list.items.map(toDepreciationRowVm),
      total: list.total,
      filters: { assetId: query.assetId ?? '', period: query.period ?? '' },
      selects: buildDepreciationFilterSelects(filter, assetOptions),
      pagination: buildFinancePagination({ basePath: '/finance/depreciation', params: { assetId: query.assetId, period: query.period }, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
      form: buildDepreciationForm('', newSsrKey(), shanghaiToday().slice(0, 7), assetOptions),
    };
  }

  async saveDepreciationForm(principal: RequestPrincipal, form: DepreciationForm, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: AccrueDepreciationBody = { assetId: form.assetId, period: form.period, note: form.note, _idempotencyKey: form._idempotencyKey };
    return this.svc.accrueDepreciation(principal, body, { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey });
  }
}
