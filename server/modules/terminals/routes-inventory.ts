/**
 * terminals 盘点单 API 路由：
 * - GET  /api/v2/terminals/inventories                              盘点单列表（q / status / departmentId + 分页）
 * - POST /api/v2/terminals/inventories                              新建盘点单（draft）
 * - GET  /api/v2/terminals/inventories/:id                          盘点单详情（含明细与统计）
 * - POST /api/v2/terminals/inventories/:id/start                    开始盘点（draft→in_progress；生成明细）
 * - PUT  /api/v2/terminals/inventories/:id/items/:itemId            登记明细（仅 in_progress）
 * - POST /api/v2/terminals/inventories/:id/complete                 完成盘点（in_progress→completed）
 * - POST /api/v2/terminals/inventories/:id/cancel                   取消盘点（draft/in_progress→cancelled）
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import { TERMINALS_TAGS, reqMeta } from './route-kit.js';
import {
  actionPlainBodySchema,
  createTerminalInventoryBodySchema,
  emptyQuerySchema,
  errorResponses,
  listTerminalInventoriesQuerySchema,
  terminalInventoryDetailResponseSchema,
  terminalInventoryIdParamSchema,
  terminalInventoryItemParamSchema,
  terminalInventoryListResponseSchema,
  terminalInventoryResponseSchema,
  updateTerminalInventoryItemBodySchema,
} from './schema.js';
import type { TerminalsService } from './service.js';

export interface TerminalsRouteDeps {
  readonly terminalsService: TerminalsService;
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const INV_BASE = `${API_PREFIX}/terminals/inventories`;

export async function registerTerminalInventoryRoutes(app: AppServer, deps: TerminalsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.terminalsService;

  typed.get(
    INV_BASE,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端盘点单列表（q 搜索 + 状态/科室筛选 + 分页；含盘点统计）',
        querystring: listTerminalInventoriesQuerySchema,
        response: { 200: terminalInventoryListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listInventories(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    INV_BASE,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '新建终端盘点单（departmentId 为空=全部未处置设备；draft）',
        body: createTerminalInventoryBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalInventoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createInventory(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${INV_BASE}/:id`,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端盘点单详情（含明细列表与账实统计）',
        params: terminalInventoryIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalInventoryDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getInventoryDetail(req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${INV_BASE}/:id/start`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '开始盘点（draft→in_progress；生成明细：未处置设备，已有明细跳过）',
        params: terminalInventoryIdParamSchema,
        body: actionPlainBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalInventoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.startInventory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${INV_BASE}/:id/items/:itemId`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '登记盘点明细（result / actualLocation / remark；仅 in_progress 盘点单）',
        params: terminalInventoryItemParamSchema,
        body: updateTerminalInventoryItemBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalInventoryDetailResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateInventoryItem(
        requirePrincipal(req),
        req.params.id,
        req.params.itemId,
        req.body,
        reqMeta(req),
      );
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${INV_BASE}/:id/complete`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '完成盘点（in_progress→completed；写 completed_by/completed_at）',
        params: terminalInventoryIdParamSchema,
        body: actionPlainBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalInventoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.completeInventory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${INV_BASE}/:id/cancel`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '取消盘点（draft/in_progress→cancelled；已完成不可取消）',
        params: terminalInventoryIdParamSchema,
        body: actionPlainBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalInventoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelInventory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
