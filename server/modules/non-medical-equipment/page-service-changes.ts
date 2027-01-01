/**
 * non-medical-equipment SSR 页面服务（设备变动单部分）：变动单列表/新建/详情、写代理（saveChangeForm / changeDecision）。
 * 继承 NmeBatchPages 的依赖与公共助手。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildChangeFilterSelects, buildNmePagination, buildNmeTabs } from './page-model.js';
import { toChangeRowVm } from './page-model-lists.js';
import { buildChangeForm } from './page-model-forms.js';
import { buildChangeDetailVm } from './page-model-detail.js';
import { NmeBatchPages } from './page-service-batches.js';
import type { ChangeDecisionForm, ChangeForm, ChangeListPageQuery } from './schema-forms.js';
import type { ChangeDecisionBody, CreateChangeBody } from './schema.js';

export class NmeChangePages extends NmeBatchPages {
  async changeListPage(principal: RequestPrincipal, query: ChangeListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listChanges({
      q: query.q,
      equipmentId: query.equipmentId,
      changeType: query.changeType,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWrite(principal);
    const opts = await this.options();
    const filter = { q: query.q, equipmentId: query.equipmentId, changeType: query.changeType, status: query.status };
    return {
      tabs: buildNmeTabs('changes'),
      rows: list.items.map(toChangeRowVm),
      total: list.total,
      filters: {
        q: query.q ?? '',
        equipmentId: query.equipmentId ?? '',
        changeType: query.changeType ?? '',
        status: query.status ?? '',
      },
      selects: buildChangeFilterSelects(filter, opts),
      pagination: buildNmePagination({
        basePath: '/non-medical-equipment/changes',
        params: { q: query.q, equipmentId: query.equipmentId, changeType: query.changeType, status: query.status },
        page: query.page,
        pageSize: query.pageSize,
        total: list.total,
      }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newChangePage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const opts = await this.options();
    return {
      tabs: buildNmeTabs('changes'),
      form: buildChangeForm(opts, newSsrKey()),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  async changeDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const change = await this.svc.getChange(id);
    const canWrite = this.canWrite(principal);
    const vm = buildChangeDetailVm(
      change,
      canWrite,
      { approveKey: newSsrKey(), rejectKey: newSsrKey(), cancelKey: newSsrKey(), approveNoteKey: newSsrKey(), rejectNoteKey: newSsrKey() },
      buildNmeTabs('changes'),
    );
    return { ...vm, principalName: principal.displayName };
  }

  async saveChangeForm(principal: RequestPrincipal, form: ChangeForm, ctx: RequestCtx = {}): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: CreateChangeBody = {
      equipmentId: form.equipmentId,
      changeType: form.changeType,
      toDepartmentId: form.toDepartmentId,
      toStaffId: form.toStaffId,
      reason: form.reason,
    };
    return this.svc.createChange(principal, body, { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey });
  }

  async changeDecision(
    principal: RequestPrincipal,
    id: string,
    action: 'approve' | 'reject' | 'cancel',
    form: ChangeDecisionForm,
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const body: ChangeDecisionBody = { expectedVersion: form.expectedVersion, decisionComment: form.decisionComment };
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    if (action === 'approve') return this.svc.approveChange(principal, id, body, c);
    if (action === 'reject') return this.svc.rejectChange(principal, id, body, c);
    return this.svc.cancelChange(principal, id, body, c);
  }
}
