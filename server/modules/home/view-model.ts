/** 首页视图模型：所有状态/文案在 service 层准备，模板只做展示（模板不算状态）。 */
export interface HomeViewModel {
  readonly title: string;
  readonly appVersion: string;
  readonly environment: string;
  readonly statusState: 'ok' | 'warn';
  readonly statusLabel: string;
  readonly dbLabel: string;
  readonly checks: ReadonlyArray<{ readonly label: string; readonly value: string; readonly state: 'ok' | 'warn' }>;
  readonly assets: { readonly css: string; readonly htmx: string; readonly htmxInit: string; readonly appJs: string };
  readonly user: { readonly displayName: string; readonly mustChangePassword: boolean } | null;
}

export function buildHomeViewModel(
  env: { APP_ENV: string },
  dbOk: boolean,
  user: { displayName: string; mustChangePassword: boolean } | null = null,
): HomeViewModel {
  return {
    title: 'MEDTECH OS v2',
    appVersion: '0.1.0',
    environment: env.APP_ENV,
    statusState: dbOk ? 'ok' : 'warn',
    statusLabel: dbOk ? '运行正常' : '数据库不可用',
    dbLabel: dbOk ? 'PostgreSQL 已连接' : 'PostgreSQL 未连接',
    checks: [
      { label: '应用进程', value: 'Fastify 5 · Node 24 LTS', state: 'ok' },
      { label: '数据库', value: dbOk ? 'SELECT 1 正常' : '探测失败', state: dbOk ? 'ok' : 'warn' },
      { label: '安全头', value: 'CSP 已启用（无 inline/eval）', state: 'ok' },
      { label: '实时通道', value: 'SSE /api/v2/events', state: 'ok' },
    ],
    assets: {
      css: '/public/css/tokens.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
    user,
  };
}
