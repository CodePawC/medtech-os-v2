import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppInstance } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { PUBLIC_PERMISSION } from '../../shared/rbac.js';
import { probeDatabase } from '../health/service.js';
import { buildHomeViewModel } from './view-model.js';
import { z } from 'zod';

const homeQuerySchema = z.object({}).strict();
const pageResponseSchema = z.any();

/**
 * GET /：SSR 首页（系统状态 / 健康检查摘要 + 登录态入口），无内联脚本/样式。
 * 登录态由全局 auth 守卫（public 路由可选解析会话 Cookie）写入 request-auth；视图模型在 service/VM 构建。
 */
export async function registerHomeRoutes(app: AppInstance): Promise<void> {
  app.withTypeProvider<ZodTypeProvider>().get(
    '/',
    { config: { permission: PUBLIC_PERMISSION }, schema: { tags: ['pages'], summary: 'SSR 首页', querystring: homeQuerySchema, response: { 200: pageResponseSchema } } },
    async (req, reply) => {
      const dbOk = await probeDatabase(app.pg);
      const principal = getPrincipal(req);
      const vm = buildHomeViewModel(app.env, dbOk, principal ? { displayName: principal.displayName, mustChangePassword: principal.mustChangePassword } : null);
      return reply.header('Cache-Control', 'no-store').view('pages/home', vm, { layout: 'layouts/base' });
    },
  );
}

export { ok };
