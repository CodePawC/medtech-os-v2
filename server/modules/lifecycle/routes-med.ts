/**
 * lifecycle HTTP API 路由（强检 / 计量）：/api/v2/lifecycle/{mandatory,instruments}*。
 * 薄入口：校验 → service → 统一响应包；每条路由显式声明 config.permission 与 zod schema。
 */
import { z } from 'zod';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  actionBodySchema,
  calibrationListResponseSchema,
  calibrationResponseSchema,
  createCalibrationBodySchema,
  createInstrumentBodySchema,
  createMandatoryBodySchema,
  errorResponses,
  instrumentListResponseSchema,
  instrumentResponseSchema,
  instrumentStatusBodySchema,
  listInstrumentsQuerySchema,
  listMandatoryQuerySchema,
  mandatoryListResponseSchema,
  mandatoryRecordBodySchema,
  mandatoryResponseSchema,
  miIdSchema,
  siIdSchema,
  updateInstrumentBodySchema,
  updateMandatoryBodySchema,
} from './schema.js';
import type { LifecycleService } from './service.js';
import { EMPTY_QUERY, LIFECYCLE_TAGS, reqMeta } from './route-kit.js';

const siParams = z.object({ id: siIdSchema });
const miParams = z.object({ id: miIdSchema });
const calQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }).strict();

export async function registerLifecycleMedRoutes(app: AppServer, svc: LifecycleService): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const TAGS = LIFECYCLE_TAGS;
  const base = `${API_PREFIX}/lifecycle`;

  // ---------- 强制检定 ----------
  typed.get(
    `${base}/mandatory`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '强检记录列表（q 搜索 + 状态/设备筛选 + 服务端分页）',
        querystring: listMandatoryQuerySchema,
        response: { 200: mandatoryListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listMandatory(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${base}/mandatory`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建强检记录（默认 planned/pending；version=1；同事务审计/outbox）',
        body: createMandatoryBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: mandatoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createMandatory(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${base}/mandatory/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '强检记录详情（含超期标记 overdue）',
        params: siParams,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: mandatoryResponseSchema, ...errorResponses },
      },
    },
    async (req) => ok({ item: await svc.getMandatory(req.params.id) }),
  );

  typed.put(
    `${base}/mandatory/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑强检记录（expectedVersion 乐观锁）',
        params: siParams,
        body: updateMandatoryBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: mandatoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateMandatory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/mandatory/:id/record`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记检定结果（→ certified；按周期计算下次到期日；expectedVersion 乐观锁）',
        params: siParams,
        body: mandatoryRecordBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: mandatoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.recordMandatory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/mandatory/:id/overdue`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '标记强检超期（planned/certified → overdue；expectedVersion 乐观锁）',
        params: siParams,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: mandatoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.mandatoryAction(requirePrincipal(req), req.params.id, 'overdue', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/mandatory/:id/suspend`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '停用强检记录（→ suspended；expectedVersion 乐观锁）',
        params: siParams,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: mandatoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.mandatoryAction(requirePrincipal(req), req.params.id, 'suspend', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/mandatory/:id/resume`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '恢复强检计划（suspended → planned；expectedVersion 乐观锁）',
        params: siParams,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: mandatoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.mandatoryAction(requirePrincipal(req), req.params.id, 'resume', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  // ---------- 计量器具 ----------
  typed.get(
    `${base}/instruments`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '计量器具列表（q 搜索 + 状态/设备/科室筛选 + 服务端分页）',
        querystring: listInstrumentsQuerySchema,
        response: { 200: instrumentListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listInstruments(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${base}/instruments`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建计量器具（默认 status=active；version=1；同事务审计/outbox）',
        body: createInstrumentBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: instrumentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createInstrument(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${base}/instruments/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '计量器具详情（含超期标记 overdue）',
        params: miParams,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: instrumentResponseSchema, ...errorResponses },
      },
    },
    async (req) => ok({ item: await svc.getInstrument(req.params.id) }),
  );

  typed.put(
    `${base}/instruments/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑计量器具（expectedVersion 乐观锁）',
        params: miParams,
        body: updateInstrumentBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: instrumentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateInstrument(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/instruments/:id/status`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '启用/停用计量器具（active ↔ retired；expectedVersion 乐观锁）',
        params: miParams,
        body: instrumentStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: instrumentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.setInstrumentStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${base}/instruments/:id/calibrations`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '计量器具校准记录列表（服务端分页）',
        params: miParams,
        querystring: calQuery,
        response: { 200: calibrationListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listCalibrations(req.params.id, q.page, q.pageSize);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${base}/instruments/:id/calibrations`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记校准记录（同步更新器具上次校准日/下次到期日；同事务审计/outbox）',
        params: miParams,
        body: createCalibrationBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: calibrationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createCalibration(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
