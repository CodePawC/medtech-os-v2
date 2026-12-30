/**
 * approvals 模块 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - GET  /api/v2/approvals                                  列表（标签筛选 + 搜索/类型/紧急度 + 分页）
 * - POST /api/v2/approvals                                  创建（可 submit=true 同事务提交）
 * - GET  /api/v2/approvals/:id                              详情（时间线/附件/脱敏/可执行动作）
 * - PUT  /api/v2/approvals/:id                              更新草稿（expectedVersion 乐观锁）
 * - POST /api/v2/approvals/:id/decisions                    决策（Idempotency-Key；事务内行锁 + 状态机 + 版本 + approval_audit_logs + outbox）
 * - POST /api/v2/approvals/:id/archive                      归档（已通过/已驳回 → 已归档）
 * - POST /api/v2/approvals/:id/attachments                  登记附件元数据
 * - GET  /api/v2/approvals/:id/attachments/:attachmentId/download  附件预签名下载
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  approvalIdParamSchema,
  approvalListResponseSchema,
  approvalResponseSchema,
  archiveBodySchema,
  archiveResponseSchema,
  attachmentDownloadResponseSchema,
  attachmentIdParamSchema,
  attachmentResponseSchema,
  attachBodySchema,
  decisionBodySchema,
  decisionResponseSchema,
  errorResponses,
  listApprovalsQuerySchema,
  submitBodySchema,
} from './schema.js';
import { createApprovalBodySchema, updateApprovalBodySchema } from './definitions/index.js';
import type { ApprovalService, RequestCtx } from './service.js';

export interface ApprovalRouteDeps {
  readonly approvalService: ApprovalService;
}

function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

const EMPTY_QUERY = { querystring: listApprovalsQuerySchema } as const;

export async function registerApprovalRoutes(app: AppServer, deps: ApprovalRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.approvalService;

  typed.get(
    `${API_PREFIX}/approvals`,
    {
      config: { permission: PERMISSIONS.APPROVAL_READ },
      schema: {
        tags: ['approvals'],
        summary: '审批列表（标签筛选 + 搜索/类型/紧急度 + 服务端分页；敏感字段按权限脱敏）',
        querystring: listApprovalsQuerySchema,
        response: { 200: approvalListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.list(requirePrincipal(req), q);
      return ok({ approvals: items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/approvals`,
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: {
        tags: ['approvals'],
        summary: '创建审批申请（6 类：采购增配/高额配件更换/报废鉴定/借用延期/超期备案/返厂大修；草稿或同事务提交；命令处理器 + 幂等 + 审计/outbox 同事务）',
        body: createApprovalBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: approvalResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.create(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ approval: out.approval });
    },
  );

  typed.get(
    `${API_PREFIX}/approvals/:id`,
    {
      config: { permission: PERMISSIONS.APPROVAL_READ },
      schema: {
        tags: ['approvals'],
        summary: '审批详情（申请信息、预算/比价/论证、附件、流转时间线、可执行动作；金额/手机号按权限脱敏）',
        params: approvalIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: approvalResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const approval = await svc.getDetail(requirePrincipal(req), req.params.id);
      return ok({ approval });
    },
  );

  typed.put(
    `${API_PREFIX}/approvals/:id`,
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: {
        tags: ['approvals'],
        summary: '更新草稿（仅申请人 + 草稿状态 + expectedVersion 乐观锁；写操作走命令处理器）',
        params: approvalIdParamSchema,
        body: updateApprovalBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: approvalResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.updateDraft(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      return ok({ approval: out.approval });
    },
  );

  typed.post(
    `${API_PREFIX}/approvals/:id/submit`,
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: {
        tags: ['approvals'],
        summary: '提交草稿进入审批链（仅申请人 + 草稿状态 + 守卫：金额>0 且论证/鉴定/原因≥10 字 + 类型附加守卫；expectedVersion 乐观锁）',
        params: approvalIdParamSchema,
        body: submitBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: approvalResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.submit(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      return ok({ approval: out.approval });
    },
  );

  typed.post(
    `${API_PREFIX}/approvals/:id/decisions`,
    {
      config: { permission: PERMISSIONS.APPROVAL_DECIDE },
      schema: {
        tags: ['approvals'],
        summary: '审批决策（同意/驳回；Idempotency-Key；事务内 SELECT FOR UPDATE + 节点角色/状态机/版本校验 + approval_audit_logs 与 outbox 同事务）',
        params: approvalIdParamSchema,
        body: decisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: decisionResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.decide(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ approval: out.approval, replayed: out.replayed });
    },
  );

  typed.post(
    `${API_PREFIX}/approvals/:id/archive`,
    {
      config: { permission: PERMISSIONS.APPROVAL_ARCHIVE },
      schema: {
        tags: ['approvals'],
        summary: '归档审批（已通过/已驳回 → 已归档；仅 admin；写操作走命令处理器）',
        params: approvalIdParamSchema,
        body: archiveBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: archiveResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.archive(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      return ok({ approval: out.approval, replayed: out.replayed });
    },
  );

  typed.post(
    `${API_PREFIX}/approvals/:id/attachments`,
    {
      config: { permission: PERMISSIONS.APPROVAL_CREATE },
      schema: {
        tags: ['approvals'],
        summary: '登记审批附件元数据（文件体走 MinIO 预签名直传；关系行落 approval_attachments）',
        params: approvalIdParamSchema,
        body: attachBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: attachmentResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.attach(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      return ok({ attachment: out.attachment, approval: out.approval });
    },
  );

  typed.get(
    `${API_PREFIX}/approvals/:id/attachments/:attachmentId/download`,
    {
      config: { permission: PERMISSIONS.APPROVAL_READ },
      schema: {
        tags: ['approvals'],
        summary: '附件预签名下载（MinIO 未配置时明确 503）',
        params: attachmentIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: attachmentDownloadResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const url = await svc.presignAttachmentDownload(requirePrincipal(req), req.params.id, req.params.attachmentId);
      return ok({ url });
    },
  );
}
