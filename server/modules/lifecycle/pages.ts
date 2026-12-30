/**
 * lifecycle SSR 页面入口：工作台 /lifecycle + 分域页面注册（维保/强检/计量/报废/调配/备件）。
 * 视图模型在 ssr-*.ts 预计算，模板只展示；写请求由全局守卫强制 CSRF，非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import type { LifecycleService } from './service.js';
import { FORM_QUERY, baseVm, createPageKit } from './pages-helpers.js';
import { registerLifecycleMaintPages } from './pages-maint.js';
import { registerLifecycleMedPages } from './pages-med.js';
import { registerLifecycleScrapPages } from './pages-scrap.js';
import { registerLifecycleLoanPages } from './pages-loans.js';
import { registerLifecyclePartPages } from './pages-parts.js';

export interface LifecyclePagesDeps {
  readonly lifecycleService: LifecycleService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

export async function registerLifecyclePages(app: AppInstance, deps: LifecyclePagesDeps): Promise<void> {
  const svc = deps.lifecycleService;
  const env = deps.env ?? app.env;
  const { viewPage } = createPageKit(env);

  // ================= 全生命周期工作台 =================
  app.get(
    '/lifecycle',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: { tags: ['pages'], summary: 'SSR 设备全生命周期工作台（维保/强检/计量/报废/调配/备件概览入口）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.workbenchPage(principal);
      return viewPage(reply, 'pages/lifecycle-home', { ...baseVm(env, '设备全生命周期 · MEDTECH OS v2'), ...vm });
    },
  );

  await registerLifecycleMaintPages(app, { lifecycleService: svc, env });
  await registerLifecycleMedPages(app, { lifecycleService: svc, env });
  await registerLifecycleScrapPages(app, { lifecycleService: svc, env });
  await registerLifecycleLoanPages(app, { lifecycleService: svc, env });
  await registerLifecyclePartPages(app, { lifecycleService: svc, env });
}
