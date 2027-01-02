/**
 * terminals 验收入库批次 API 路由：
 * - GET  /api/v2/terminals/intake-batches             批次列表（q / status + 分页）
 * - POST /api/v2/terminals/intake-batches             新建批次（batch_no 唯一 409；draft）
 * - GET  /api/v2/terminals/intake-batches/:id         批次详情
 * - POST /api/v2/terminals/intake-batches/:id/complete 完成批次（重算 item_count/total_amount）
 * - POST /api/v2/terminals/intake-batches/:id/cancel   取消批次（已挂设备 422 LEDGER_INVALID_STATE）
 * - POST /api/v2/terminals/intake-batches/:id/intake   批量入库（rows 数组；单事务整批原子，任一行失败 422 带行号）
 * 批次 6 条；聚合见 routes.ts。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import { TERMINALS_TAGS, reqMeta } from './route-kit.js';
import {
  createTerminalBatchBodySchema,
  emptyQuerySchema,
  errorResponses,
  listTerminalBatchesQuerySchema,
  terminalBatchActionBodySchema,
  terminalBatchIdParamSchema,
  terminalBatchListResponseSchema,
  terminalBatchResponseSchema,
  terminalIntakeBatchBodySchema,
} from './schema.js';
import type { TerminalsService } from './service.js';

export interface TerminalsRouteDeps {
  readonly terminalsService: TerminalsService;
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const BATCH_BASE = `${API_PREFIX}/terminals/intake-batches`;

export async function registerTerminalBatchRoutes(app: AppServer, deps: TerminalsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.terminalsService;

  typed.get(
    BATCH_BASE,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端验收入库批次列表（q 搜索 + 状态筛选 + 分页）',
        querystring: listTerminalBatchesQuerySchema,
        response: { 200: terminalBatchListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listBatches(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    BATCH_BASE,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '新建终端验收入库批次（batch_no 唯一；草稿状态可挂设备）',
        body: createTerminalBatchBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalBatchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createBatch(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${BATCH_BASE}/:id`,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端验收入库批次详情',
        params: terminalBatchIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalBatchResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getBatch(req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${BATCH_BASE}/:id/complete`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '完成入库批次（仅 draft；重算 item_count/total_amount）',
        params: terminalBatchIdParamSchema,
        body: terminalBatchActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalBatchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.completeBatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${BATCH_BASE}/:id/cancel`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '取消入库批次（仅 draft 且未挂设备；已挂设备 422 LEDGER_INVALID_STATE）',
        params: terminalBatchIdParamSchema,
        body: terminalBatchActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalBatchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelBatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${BATCH_BASE}/:id/intake`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端批量入库（rows 数组；单事务整批原子，任一行失败返回 422 含行号/字段错误且不产生部分数据）',
        params: terminalBatchIdParamSchema,
        body: terminalIntakeBatchBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalBatchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.intakeBatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
