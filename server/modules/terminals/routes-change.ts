/**
 * terminals 变动单 API 路由：
 * - GET  /api/v2/terminals/changes              变动单列表（q / changeType / status / deviceId + 分页）
 * - POST /api/v2/terminals/changes              发起变动单（pending；记录原科室/原责任人）
 * - GET  /api/v2/terminals/changes/:id          变动单详情
 * - POST /api/v2/terminals/changes/:id/approve  批准并同事务执行设备变更（写设备履历 action='change'）
 * - POST /api/v2/terminals/changes/:id/reject   驳回（pending → rejected）
 * - POST /api/v2/terminals/changes/:id/cancel   取消（pending → cancelled）
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import { TERMINALS_TAGS, reqMeta } from './route-kit.js';
import {
  createTerminalChangeBodySchema,
  emptyQuerySchema,
  errorResponses,
  listTerminalChangesQuerySchema,
  terminalChangeCancelBodySchema,
  terminalChangeDecideBodySchema,
  terminalChangeIdParamSchema,
  terminalChangeListResponseSchema,
  terminalChangeResponseSchema,
} from './schema.js';
import type { TerminalsService } from './service.js';

export interface TerminalsRouteDeps {
  readonly terminalsService: TerminalsService;
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const CHANGE_BASE = `${API_PREFIX}/terminals/changes`;

export async function registerTerminalChangeRoutes(app: AppServer, deps: TerminalsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.terminalsService;

  typed.get(
    CHANGE_BASE,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端变动单列表（q 搜索 + 类型/状态/设备筛选 + 分页）',
        querystring: listTerminalChangesQuerySchema,
        response: { 200: terminalChangeListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listChanges(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    CHANGE_BASE,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '发起终端变动单（transfer/assign/return/repair/scrap/dispose；pending）',
        body: createTerminalChangeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalChangeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createChange(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${CHANGE_BASE}/:id`,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端变动单详情（含原/目标科室与责任人、审批信息）',
        params: terminalChangeIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalChangeResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getChange(req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${CHANGE_BASE}/:id/approve`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '批准变动单（pending→approved；同事务执行设备变更并写设备履历 action=change）',
        params: terminalChangeIdParamSchema,
        body: terminalChangeDecideBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalChangeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.approveChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${CHANGE_BASE}/:id/reject`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '驳回变动单（pending→rejected；设备不变更）',
        params: terminalChangeIdParamSchema,
        body: terminalChangeDecideBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalChangeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.rejectChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${CHANGE_BASE}/:id/cancel`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '取消变动单（pending→cancelled；设备不变更）',
        params: terminalChangeIdParamSchema,
        body: terminalChangeCancelBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalChangeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
