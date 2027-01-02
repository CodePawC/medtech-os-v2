/**
 * terminals 设备台账 API 路由（薄入口：zod 校验 → service → 统一响应包；不写 SQL）：
 * - GET  /api/v2/terminals              终端台账列表（q / deviceType / categoryId / departmentId / status + 分页）
 * - GET  /api/v2/terminals/export       导出 CSV（同列表筛选口径，不分页；shared/csv 清洗/转义/BOM/下载头）
 * - POST /api/v2/terminals              新增终端设备（同事务写履历 create v1 + 审计/outbox）
 * - GET  /api/v2/terminals/:id          终端设备详情
 * - PUT  /api/v2/terminals/:id          更新终端设备（expectedVersion 乐观锁；同事务写履历）
 * - POST /api/v2/terminals/:id/status   状态变更（仅改状态；同事务写 status_change 履历）
 * - GET  /api/v2/terminals/:id/history  设备履历时间线
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import { TERMINALS_TAGS, reqMeta } from './route-kit.js';
import {
  createTerminalBodySchema,
  emptyQuerySchema,
  errorResponses,
  exportTerminalsQuerySchema,
  listTerminalsQuerySchema,
  terminalDeviceIdParamSchema,
  terminalDeviceListResponseSchema,
  terminalDeviceResponseSchema,
  terminalHistoryResponseSchema,
  terminalStatusChangeBodySchema,
  updateTerminalBodySchema,
} from './schema.js';
import type { TerminalsService } from './service.js';

export interface TerminalsRouteDeps {
  readonly terminalsService: TerminalsService;
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const BASE = `${API_PREFIX}/terminals`;

export async function registerTerminalDeviceRoutes(app: AppServer, deps: TerminalsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.terminalsService;

  typed.get(
    `${BASE}`,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端台账列表（q 搜索 + 类型/分类/科室/状态筛选 + 服务端分页）',
        querystring: listTerminalsQuerySchema,
        response: { 200: terminalDeviceListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.list(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${BASE}/export`,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端台账 CSV 导出（同列表筛选口径 q/类型/分类/科室/状态，不分页；UTF-8 BOM + 公式注入清洗 + attachment 下载头）',
        querystring: exportTerminalsQuerySchema,
        response: { 200: z.string(), ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.exportTerminals(req.query);
      for (const [k, v] of Object.entries(out.headers)) reply.header(k, v);
      return reply.send(out.body);
    },
  );

  typed.post(
    `${BASE}`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '新增终端设备（分类须为终端台账分类；同事务写履历 + 审计/outbox）',
        body: createTerminalBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalDeviceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.create(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${BASE}/:id/status`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端设备状态变更（expectedVersion 乐观锁；同事务写 status_change 履历）',
        params: terminalDeviceIdParamSchema,
        body: terminalStatusChangeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalDeviceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.statusChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${BASE}/:id/history`,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端设备履历时间线（按时间正序；每版本一条）',
        params: terminalDeviceIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalHistoryResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const items = await svc.history(req.params.id);
      return ok({ items }, { page: 1, pageSize: items.length, total: items.length });
    },
  );

  typed.get(
    `${BASE}/:id`,
    {
      config: { permission: PERMISSIONS.TERMINAL_READ },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '终端设备详情（含分类/科室/供应商/责任人/入库批次名称）',
        params: terminalDeviceIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalDeviceResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.get(req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${BASE}/:id`,
    {
      config: { permission: PERMISSIONS.TERMINAL_WRITE },
      schema: {
        tags: TERMINALS_TAGS,
        summary: '更新终端设备（expectedVersion 乐观锁；asset_code 不可改；同事务写履历）',
        params: terminalDeviceIdParamSchema,
        body: updateTerminalBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: terminalDeviceResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.update(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
