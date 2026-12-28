// dependency-cruiser 边界规则（S1 钉死；见 docs/medtech-os-v2-s1-gates.md §1）
// 任何命中即 CI 失败；例外必须显式 pathNot 白名单并附注释说明理由。
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-server-to-frontend',
      comment: '禁止 server 导入前端代码（v1 实测 59 个前端模块被后端引用）',
      severity: 'error',
      from: { path: '^server/' },
      to: { path: '^src/|^public/js/|^client/' },
    },
    {
      name: 'no-cross-module-internal',
      comment: '跨模块只能走对方 service 公开入口，禁止读对方 repository/内部文件',
      severity: 'error',
      from: { path: '^server/modules/([^/]+)/' },
      to: {
        path: '^server/modules/(?!$1/)',
        pathNot: '(^|/)service/index\\.ts$|(^|/)service\\.ts$',
      },
    },
    {
      name: 'no-routes-to-db',
      comment: 'routes 禁止 import pg 或 repository.ts（以及任何 db/ 路径），只能调 service；SQL 只允许出现在 repository.ts',
      severity: 'error',
      from: { path: '^server/modules/[^/]+/(routes/|routes\\.ts$)' },
      to: { path: '(^|/)pg(/|$)|^pg$|(^|/)repository(\\.ts)?$|(^|/)db/' },
    },
    {
      name: 'no-module-to-external-sdk',
      comment: 'modules 禁止直接 import livekit-client / livekit-server-sdk / minio，只能走 adapters/',
      severity: 'error',
      from: { path: '^server/modules/' },
      to: { path: '(^|/)livekit-client$|(^|/)livekit-server-sdk$|(^|/)minio$' },
    },
    {
      name: 'no-business-to-adapter-internal',
      comment: '业务模块只能通过适配器公开入口调用，不得深入适配器内部实现',
      severity: 'error',
      from: { path: '^server/(kernel|modules)/' },
      to: {
        path: '^server/adapters/(?!index\\.ts$|livekit/index\\.ts$|minio/index\\.ts$|notification/index\\.ts$|pda-api/index\\.ts$)',
      },
    },
    {
      name: 'no-kernel-to-modules',
      comment: '内核不反向依赖业务模块（依赖倒置由调用方注入）',
      severity: 'error',
      from: { path: '^server/kernel/' },
      to: { path: '^server/modules/' },
    },
    {
      name: 'no-migrations-in-runtime',
      comment: '应用启动/运行期不得引用迁移模块（仅独立迁移脚本以 owner 角色执行）',
      severity: 'error',
      from: { path: '^server/(app|server|main)\\.ts$|^server/(kernel|modules|shared|config)/' },
      to: { path: '(^|/)db/migrations/' },
    },
    {
      name: 'no-circular',
      comment: '禁止循环依赖',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)node_modules/|^dist/|^tests/' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.mjs', '.cjs'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
