/**
 * equipment CSV 导出 HTTP API 路由（薄入口：校验 → service → CSV 响应；不写 SQL、不写规则）：
 * - GET /api/v2/equipment/export?q&categoryId&departmentId&status&intakeBatchId
 * 注意：必须注册在 /api/v2/equipment/:id 之前（routes.ts 在 registerEquipmentBatchRoutes 之后调用本函数）。
 * 响应：Content-Type text/csv; charset=utf-8 + 安全 Content-Disposition（attachment + filename*）+ no-store + nosniff；
 * 超过 10000 行截断时追加响应头 X-Export-Truncated: true。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
import type { AppServer } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { csvDownloadHeaders } from '../../shared/csv.js';
import { API_PREFIX } from '../../config/constants.js';
import { errorResponses } from './schema.js';
import { exportEquipmentQuerySchema } from './schema-export.js';
import type { EquipmentService } from './service.js';

export interface EquipmentRouteDeps {
  readonly equipmentService: EquipmentService;
}

const TAGS = ['equipment'];

export async function registerEquipmentExportRoutes(app: AppServer, deps: EquipmentRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.equipmentService;

  typed.get(
    `${API_PREFIX}/equipment/export`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '导出医械台账 CSV（筛选同列表；上限 10000 行，超出截断并返回 X-Export-Truncated: true）',
        querystring: exportEquipmentQuerySchema,
        response: { 200: z.string(), ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.exportEquipment(req.query);
      reply.headers(csvDownloadHeaders(out.filename));
      if (out.truncated) reply.header('X-Export-Truncated', 'true');
      return reply.type('text/csv; charset=utf-8').send(out.csv);
    },
  );
}
