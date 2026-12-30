/**
 * lifecycle HTTP API 路由（备件库存/流水）：/api/v2/lifecycle/spare-parts*。
 * 出入库/盘点调整走命令层：锁备件+库存行，校验 stock.version===expectedVersion，出库不足返回 LIFECYCLE_STOCK_INSUFFICIENT。
 */
import { z } from 'zod';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  activeStatusBodySchema,
  createMovementBodySchema,
  createSparePartBodySchema,
  errorResponses,
  listMovementsQuerySchema,
  listSparePartsQuerySchema,
  movementListResponseSchema,
  movementResponseSchema,
  spIdSchema,
  sparePartListResponseSchema,
  sparePartResponseSchema,
  updateSparePartBodySchema,
} from './schema.js';
import type { LifecycleService } from './service.js';
import { EMPTY_QUERY, LIFECYCLE_TAGS, reqMeta } from './route-kit.js';

const spParams = z.object({ id: spIdSchema });

export async function registerLifecyclePartRoutes(app: AppServer, svc: LifecycleService): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const TAGS = LIFECYCLE_TAGS;
  const base = `${API_PREFIX}/lifecycle/spare-parts`;

  typed.get(
    base,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '备件列表（q 搜索 + 状态/低库存筛选 + 服务端分页）',
        querystring: listSparePartsQuerySchema,
        response: { 200: sparePartListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listSpareParts(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    base,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建备件（默认 status=active；version=1；同事务审计/outbox）',
        body: createSparePartBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: sparePartResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createSparePart(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${base}/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '备件详情（含库存量/安全库存/低库存标记 lowStock）',
        params: spParams,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: sparePartResponseSchema, ...errorResponses },
      },
    },
    async (req) => ok({ item: await svc.getSparePart(req.params.id) }),
  );

  typed.put(
    `${base}/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑备件（expectedVersion 乐观锁）',
        params: spParams,
        body: updateSparePartBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: sparePartResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateSparePart(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/status`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '启用/停用备件（active ↔ inactive；expectedVersion 乐观锁）',
        params: spParams,
        body: activeStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: sparePartResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.setSparePartStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${base}/:id/movements`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '备件出入库流水列表（服务端分页）',
        params: spParams,
        querystring: listMovementsQuerySchema,
        response: { 200: movementListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      await svc.getSparePart(req.params.id);
      const { items, total } = await svc.listMovements(req.params.id, q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${base}/:id/movements`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '备件出入库/盘点调整（in/out/adjust；锁库存行；库存不足 422 LIFECYCLE_STOCK_INSUFFICIENT）',
        params: spParams,
        body: createMovementBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: movementResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createMovement(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
