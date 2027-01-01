/**
 * 审批核心服务（S2-b 最小样板 + S3-c 6 类铺开，蓝图 §3.6 二 / §4 approvals）：
 * - 读：列表（标签筛选 + 搜索/类型/紧急度 + 服务端分页）、详情（时间线/附件/脱敏/可执行动作）；
 * - 写：全部走 kernel/command 的 runCommand（事务 + SELECT ... FOR UPDATE 行锁 + version 乐观锁 + 幂等键 +
 *   审计/outbox 同事务）；决策经状态机 executeTransition 校验节点角色 + 状态机 + 守卫，并同事务写 approval_audit_logs；
 * - 6 类共用同一状态机与通用 renderer：类型元数据（标题/字段/分组/默认值/打印）来自 definitions/index.ts。
 * 本文件为服务核心（构造/读写入口/SSR 视图模型）；命令实现见 commands.ts，状态机落库见 transition.ts。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, forbidden, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import { minioAdapter } from '../../adapters/minio/index.js';
import { formatContentDisposition } from '../../shared/attachment-validation.js';
import { DECISION_QUICK_TEMPLATES, describeGuardFailure } from './definitions/workflow.js';
import { URGENCY_OPTIONS } from './definitions/procurement-increase.js';
import {
  APPROVAL_TYPE_DEFINITIONS,
  APPROVAL_TYPE_OPTIONS,
  formGroupsFor,
  formToBody,
  getApprovalDefinition,
  type ApprovalType,
  type CreateApprovalBody,
  type UpdateApprovalBody,
} from './definitions/index.js';
import { LIST_TABS, LIST_TAB_LABELS, type ListTab } from './constants.js';
import * as repo from './repository.js';

import { buildActions, buildApprovalView, buildFormValues, buildTabViews, buildWorkflowData, canSeeSensitive, toListItemView } from './view-model.js';
import { ApprovalCommands } from './commands.js';
import type { AttachOutcome, BroadcastFn, CommandDeps, CommandOutcome, LoadedApproval, RequestCtx } from './types.js';
import type { ApprovalListItemView, ApprovalView, AttachBody, DecisionBody, ListApprovalsQuery } from './schema.js';

export interface ApprovalServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
  /** 测试/装配可覆盖附件存储可用性；默认读取 MinIO 适配器。 */
  readonly storageConfigured?: boolean;
}

export interface ListResult {
  readonly items: ApprovalListItemView[];
  readonly total: number;
}

export type { AttachOutcome, CommandDeps, CommandOutcome, LoadedApproval, RequestCtx };

const TAB_STATUSES: Record<ListTab, readonly string[] | undefined> = {
  pending_me: undefined,
  my_submitted: undefined,
  in_progress: ['pending_dept', 'pending_engineering', 'pending_committee'],
  approved: ['approved'],
  rejected: ['rejected'],
  all: undefined,
};

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function resolveType(type: string | undefined): ApprovalType {
  return type && getApprovalDefinition(type) ? (type as ApprovalType) : 'procurement_increase';
}

export class ApprovalService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: (event: { entity: string; id: string; version: number; type: string }) => void;
  readonly storageConfigured: boolean;
  private readonly commands: ApprovalCommands;

  constructor(opts: ApprovalServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.storageConfigured = opts.storageConfigured ?? minioAdapter.configured;
    this.commands = new ApprovalCommands(() => this.cmdDeps(), () => this.storageConfigured);
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  private async outcome(principal: RequestPrincipal, id: string, replayed: boolean): Promise<CommandOutcome> {
    return { approval: await this.getDetail(principal, id), replayed };
  }

  // ---------- 读 ----------

  /** 根据列表标签推导过滤条件（我的待办按当前角色可审节点 + 排除本人申请）。 */
  private filterForTab(principal: RequestPrincipal, query: ListApprovalsQuery): repo.ListFilter {
    const base: { search?: string; type?: string; urgency?: string } = {};
    if (query.q) base.search = query.q;
    if (query.type) base.type = query.type;
    if (query.urgency) base.urgency = query.urgency;
    if (query.tab === 'pending_me') {
      const role = principal.role;
      const statuses = role === 'admin' ? ['pending_dept', 'pending_engineering', 'pending_committee'] : role === 'engineer' ? ['pending_dept', 'pending_engineering'] : [];
      return { ...base, statuses, excludeApplicantId: principal.userId };
    }
    if (query.tab === 'my_submitted') return { ...base, applicantId: principal.userId };
    return { ...base, statuses: TAB_STATUSES[query.tab] };
  }

  async list(principal: RequestPrincipal, query: ListApprovalsQuery): Promise<ListResult> {
    // 与路由层 config.permission 一致：service 公开入口被跨模块（如首页工作台）直接调用时同样强制 approval:read。
    if (!hasPermission(principal, PERMISSIONS.APPROVAL_READ)) {
      throw forbidden('无权限执行此操作', { requiredPermission: PERMISSIONS.APPROVAL_READ });
    }
    const filter = this.filterForTab(principal, query);
    if (filter.statuses !== undefined && filter.statuses.length === 0) return { items: [], total: 0 };
    const { rows, total } = await repo.listApplications(this.db(), filter, query.pageSize, (query.page - 1) * query.pageSize);
    const sensitive = canSeeSensitive(principal);
    return { items: rows.map((r) => toListItemView(r, sensitive)), total };
  }

  async load(id: string): Promise<LoadedApproval> {
    const db = this.db();
    const app = await repo.findApplicationById(db, id);
    if (!app) throw new AppError(ERROR_CODES.APPROVAL_NOT_FOUND, HTTP_STATUS.notFound, '审批申请不存在');
    const details = await repo.findDetailsByApplicationId(db, id, app.type);
    if (!details) throw new AppError(ERROR_CODES.APPROVAL_NOT_FOUND, HTTP_STATUS.notFound, '审批明细不存在');
    const [attachments, audits] = await Promise.all([repo.listAttachments(db, id), repo.listApprovalAudits(db, id)]);
    return { app, details, attachments, audits };
  }

  async toView(principal: RequestPrincipal, loaded: LoadedApproval): Promise<ApprovalView> {
    return buildApprovalView(principal, { ...loaded, storageConfigured: this.storageConfigured });
  }

  async getDetail(principal: RequestPrincipal, id: string): Promise<ApprovalView> {
    return this.toView(principal, await this.load(id));
  }

  // ---------- 写（全部 runCommand；实现见 commands.ts） ----------

  async create(principal: RequestPrincipal, body: CreateApprovalBody, reqCtx: RequestCtx = {}): Promise<CommandOutcome> {
    const res = await this.commands.create(principal, body, reqCtx);
    return this.outcome(principal, res.id, res.replayed);
  }

  async updateDraft(principal: RequestPrincipal, id: string, body: UpdateApprovalBody, reqCtx: RequestCtx = {}): Promise<CommandOutcome> {
    const res = await this.commands.updateDraft(principal, id, body, reqCtx);
    return this.outcome(principal, res.id, res.replayed);
  }

  async submit(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx = {}): Promise<CommandOutcome> {
    const res = await this.commands.submit(principal, id, expectedVersion, reqCtx);
    return this.outcome(principal, res.id, res.replayed);
  }

  async decide(principal: RequestPrincipal, id: string, body: DecisionBody, reqCtx: RequestCtx = {}): Promise<CommandOutcome> {
    const res = await this.commands.decide(principal, id, body, reqCtx);
    return this.outcome(principal, res.id, res.replayed);
  }

  async archive(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx = {}): Promise<CommandOutcome> {
    const res = await this.commands.archive(principal, id, expectedVersion, reqCtx);
    return this.outcome(principal, res.id, res.replayed);
  }

  async attach(principal: RequestPrincipal, id: string, body: AttachBody, reqCtx: RequestCtx = {}): Promise<AttachOutcome> {
    const res = await this.commands.attach(principal, id, body, reqCtx);
    const view = await this.getDetail(principal, res.id);
    const attachment = view.attachments.find((a) => a.id === res.attachmentId);
    if (!attachment) throw new AppError(ERROR_CODES.APPROVAL_NOT_FOUND, HTTP_STATUS.notFound, '附件不存在');
    return { approval: view, replayed: res.replayed, attachmentId: res.attachmentId, attachment };
  }

  /** 附件下载预签名（MinIO 未配置时明确 503，不伪装成功）。 */
  async presignAttachmentDownload(_principal: RequestPrincipal, id: string, attachmentId: string): Promise<string> {
    const db = this.db();
    const app = await repo.findApplicationById(db, id);
    if (!app) throw new AppError(ERROR_CODES.APPROVAL_NOT_FOUND, HTTP_STATUS.notFound, '审批申请不存在');
    const att = (await repo.listAttachments(db, id)).find((a) => a.id === attachmentId);
    if (!att) throw new AppError(ERROR_CODES.APPROVAL_NOT_FOUND, HTTP_STATUS.notFound, '附件不存在');
    if (!this.storageConfigured) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '附件存储未配置（MinIO）');
    // GET 预签名强制附件下载（response-content-disposition 参与 SigV4 签名）
    return minioAdapter.presignGet(att.object_key, 300, { contentDisposition: formatContentDisposition(att.file_name) });
  }

  // ---------- SSR 页面视图模型（预计算，模板只展示） ----------

  async listPage(principal: RequestPrincipal, query: ListApprovalsQuery): Promise<Record<string, unknown>> {
    const { items, total } = await this.list(principal, query);
    const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
    const counts = Object.fromEntries(LIST_TABS.map((t) => [t, null])) as Record<ListTab, number | null>;
    const pageHref = (page: number): string => {
      const p = new URLSearchParams();
      p.set('tab', query.tab);
      if (query.q) p.set('q', query.q);
      if (query.type) p.set('type', query.type);
      if (query.urgency) p.set('urgency', query.urgency);
      p.set('page', String(page));
      return `/approvals?${p.toString()}`;
    };
    return {
      items,
      total,
      tabs: buildTabViews(query.tab, counts, { q: query.q, type: query.type, urgency: query.urgency }),
      filters: {
        tab: query.tab,
        q: query.q ?? '',
        typeOptions: [
          { value: '', label: '全部类型', selected: query.type === undefined },
          ...APPROVAL_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label, selected: query.type === o.value })),
        ],
        urgencyOptions: [
          { value: '', label: '全部紧急度', selected: query.urgency === undefined },
          ...URGENCY_OPTIONS.map((o) => ({ value: o.value, label: o.label, selected: query.urgency === o.value })),
        ],
      },
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalPages,
        total,
        hasPrev: query.page > 1,
        hasNext: query.page < totalPages,
        prevHref: pageHref(Math.max(1, query.page - 1)),
        nextHref: pageHref(Math.min(totalPages, query.page + 1)),
      },
      canCreate: hasPermission(principal, PERMISSIONS.APPROVAL_CREATE),
      principalName: principal.displayName,
    };
  }

  async detailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const loaded = await this.load(id);
    const approval = await this.toView(principal, loaded);
    const isOwnDraft = loaded.app.status === 'draft' && loaded.app.applicant_id === principal.userId;
    // 草稿因提交守卫不满足而不显示「提交审批」按钮时，给出可操作的暂不可提交原因（模板只展示）。
    const submitBlockedReason =
      isOwnDraft && !approval.actions.some((a) => a.action === 'submit')
        ? describeGuardFailure({
            type: loaded.app.type,
            action: 'submit',
            actorId: principal.userId,
            applicantId: loaded.app.applicant_id,
            data: buildWorkflowData(loaded.app, loaded.details),
          })
        : null;
    return {
      approval,
      backHref: '/approvals',
      editHref: isOwnDraft ? `/approvals/${id}/edit` : null,
      submitBlockedReason,
    };
  }

  /** 打印页视图模型（红头/标题/副标题/通用分组与子表；复用详情视图的权限脱敏结果）。 */
  async printPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const loaded = await this.load(id);
    const approval = await this.toView(principal, loaded);
    return { approval, backHref: `/approvals/${id}` };
  }

  /** 新建页视图模型：按 type 取声明式定义（缺省采购增配，保持 `/approvals/new` 既有 e2e 兼容）。 */
  newPage(type?: string): Record<string, unknown> {
    const t = resolveType(type);
    const def = APPROVAL_TYPE_DEFINITIONS[t];
    return {
      mode: 'create',
      type: t,
      typeLabel: def.label,
      formAction: '/approvals',
      title: def.createTitle,
      panelTitle: def.panelTitle,
      fields: def.fields,
      groups: formGroupsFor(t),
      values: { ...def.defaults },
      submitHint: def.submitHint,
      error: null as string | null,
      idempotencyKey: newSsrKey(),
      expectedVersion: null as number | null,
      cancelHref: '/approvals',
      typeOptions: APPROVAL_TYPE_OPTIONS,
    };
  }

  async editPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const loaded = await this.load(id);
    if (loaded.app.status !== 'draft') throw unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, '仅草稿状态可编辑');
    if (loaded.app.applicant_id !== principal.userId) throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '仅申请人可编辑草稿');
    const t = resolveType(loaded.app.type);
    const def = APPROVAL_TYPE_DEFINITIONS[t];
    return {
      mode: 'edit',
      type: t,
      typeLabel: def.label,
      formAction: `/approvals/${id}`,
      title: '编辑审批草稿',
      panelTitle: def.panelTitle,
      fields: def.fields,
      groups: formGroupsFor(t),
      values: { ...def.defaults, ...buildFormValues(loaded.app, loaded.details, t) },
      submitHint: def.submitHint,
      error: null as string | null,
      idempotencyKey: newSsrKey(),
      expectedVersion: loaded.app.version,
      cancelHref: `/approvals/${id}`,
      typeOptions: APPROVAL_TYPE_OPTIONS,
    };
  }

  async decidePage(principal: RequestPrincipal, id: string, action: 'approve' | 'reject'): Promise<Record<string, unknown>> {
    const loaded = await this.load(id);
    const approval = await this.toView(principal, loaded);
    const allowed = await buildActions(principal, loaded.app, loaded.details);
    if (!allowed.some((a) => a.action === action)) {
      throw new AppError(ERROR_CODES.STATE_FORBIDDEN_ROLE, HTTP_STATUS.forbidden, '当前角色或状态下不可执行该审批动作');
    }
    return {
      approval,
      action,
      actionLabel: action === 'approve' ? '同意' : '驳回',
      actionHint: action === 'reject' ? '驳回必须填写审批意见' : '同意可选填审批意见，可点击下方快捷模板',
      templates: DECISION_QUICK_TEMPLATES[action],
      formAction: `/approvals/${id}/decisions`,
      expectedVersion: loaded.app.version,
      idempotencyKey: newSsrKey(),
      comment: '',
      error: null as string | null,
      backHref: `/approvals/${id}`,
    };
  }

  /** SSR 决策表单提交（action=approve/reject + comment + expectedVersion + 隐藏幂等键）。 */
  async decideFromForm(
    principal: RequestPrincipal,
    id: string,
    form: { action: 'approve' | 'reject'; comment: string; expectedVersion: number; _idempotencyKey?: string },
    reqCtx: RequestCtx = {},
  ): Promise<CommandOutcome> {
    return this.decide(principal, id, { action: form.action, comment: form.comment, expectedVersion: form.expectedVersion }, {
      ...reqCtx,
      idempotencyKey: reqCtx.idempotencyKey ?? form._idempotencyKey,
    });
  }

  /** SSR 扁平表单 → 创建/更新（按 type 转嵌套 details；创建时 intent=submit 同事务提交）。 */
  async saveForm(
    principal: RequestPrincipal,
    type: ApprovalType,
    form: Record<string, unknown>,
    opts: { id?: string; expectedVersion?: number },
    reqCtx: RequestCtx = {},
  ): Promise<CommandOutcome> {
    const body = formToBody(type, form);
    const ctx: RequestCtx = { ...reqCtx, idempotencyKey: reqCtx.idempotencyKey ?? (typeof form._idempotencyKey === 'string' ? form._idempotencyKey : undefined) };
    const submit = form.intent === 'submit';
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少 expectedVersion');
      const out = await this.updateDraft(principal, opts.id, { ...body, expectedVersion: opts.expectedVersion } as UpdateApprovalBody, ctx);
      if (submit) return this.submit(principal, opts.id, out.approval.version, { ...ctx, idempotencyKey: undefined });
      return out;
    }
    return this.create(principal, { ...body, submit } as CreateApprovalBody, ctx);
  }

  /** 提交/归档 SSR 表单（隐藏 expectedVersion + 幂等键）。 */
  async submitFromForm(principal: RequestPrincipal, id: string, form: { expectedVersion: number; _idempotencyKey?: string }, reqCtx: RequestCtx = {}): Promise<CommandOutcome> {
    return this.submit(principal, id, form.expectedVersion, { ...reqCtx, idempotencyKey: reqCtx.idempotencyKey ?? form._idempotencyKey });
  }

  async archiveFromForm(principal: RequestPrincipal, id: string, form: { expectedVersion: number; _idempotencyKey?: string }, reqCtx: RequestCtx = {}): Promise<CommandOutcome> {
    return this.archive(principal, id, form.expectedVersion, { ...reqCtx, idempotencyKey: reqCtx.idempotencyKey ?? form._idempotencyKey });
  }
}

export { LIST_TAB_LABELS };
