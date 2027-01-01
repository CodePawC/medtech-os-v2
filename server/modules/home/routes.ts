import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppInstance } from '../../shared/types.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { ok } from '../../shared/response.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { PUBLIC_PERMISSION } from '../../shared/rbac.js';
import { probeDatabase } from '../health/service.js';
import type { ApprovalService } from '../approvals/service.js';
import type { NoticesService } from '../notices/service.js';
import type { WorkordersService } from '../workorders/service.js';
import { buildHomeViewModel, type HomeApprovalList, type HomeWorkbenchInput } from './view-model.js';
import { z } from 'zod';

const homeQuerySchema = z.object({}).strict();
const pageResponseSchema = z.any();
const WORKBENCH_LIST_LIMIT = 5;

export interface HomeRoutesDeps {
  /** 审批服务（工作台“我的待办/我发起的”数据源；跨模块只走 service 公开入口）。 */
  readonly approvalService?: ApprovalService;
  /** 公告服务（工作台未读公告入口/数量；跨模块只走 service 公开入口）。 */
  readonly noticesService?: NoticesService;
  /** 工单服务（工作台工单池入口；跨模块只走 service 公开入口）。 */
  readonly workordersService?: WorkordersService;
}

/** 查询工作台审批数据：单次查询失败降级为 null（首页展示空态 + 警告，不 500）。 */
async function loadWorkbench(
  approvalService: ApprovalService | undefined,
  noticesService: NoticesService | undefined,
  workordersService: WorkordersService | undefined,
  principal: RequestPrincipal,
): Promise<HomeWorkbenchInput> {
  const safeList = async (tab: 'pending_me' | 'my_submitted'): Promise<HomeApprovalList | null> => {
    if (!approvalService) return null;
    try {
      return await approvalService.list(principal, { tab, page: 1, pageSize: WORKBENCH_LIST_LIMIT });
    } catch {
      return null;
    }
  };
  const safeUnread = async (): Promise<number | null> => {
    if (!noticesService) return null;
    try {
      return await noticesService.unreadCount(principal);
    } catch {
      return null;
    }
  };
  const safeWorkorderCount = async (): Promise<number | null> => {
    if (!workordersService) return null;
    try {
      const res = await workordersService.list({ page: 1, pageSize: 1 });
      return res.total;
    } catch {
      return null;
    }
  };
  const [pending, submitted, noticeUnread, workorderTotal] = await Promise.all([safeList('pending_me'), safeList('my_submitted'), safeUnread(), safeWorkorderCount()]);
  return { principal, pending, submitted, noticeUnread, workorderTotal };
}

/**
 * GET /：SSR 首页。匿名 302 到 `/login`（Cache-Control: no-store，不查库）；已登录展示工作台（我的待办 / 我发起的 / 模块入口 / 折叠系统状态）；
 * mustChangePassword 保留首次登录改密提示与登出。无内联脚本/样式，视图模型在 VM 纯函数预计算。
 */
export async function registerHomeRoutes(app: AppInstance, deps: HomeRoutesDeps = {}): Promise<void> {
  app.withTypeProvider<ZodTypeProvider>().get(
    '/',
    { config: { permission: PUBLIC_PERMISSION }, schema: { tags: ['pages'], summary: 'SSR 首页', querystring: homeQuerySchema, response: { 200: pageResponseSchema } } },
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.header('Cache-Control', 'no-store').redirect('/login');
      const dbOk = await probeDatabase(app.pg);
      let vm;
      if (principal.mustChangePassword) {
        vm = buildHomeViewModel(app.env, dbOk, { displayName: principal.displayName, mustChangePassword: true });
      } else {
        const workbenchInput = await loadWorkbench(deps.approvalService, deps.noticesService, deps.workordersService, principal);
        vm = buildHomeViewModel(app.env, dbOk, { displayName: principal.displayName, mustChangePassword: false }, workbenchInput);
      }
      return reply.header('Cache-Control', 'no-store').view('pages/home', vm, { layout: 'layouts/base' });
    },
  );
}

export { ok };
