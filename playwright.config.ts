// Playwright 配置（e2e 门禁 9）：现代 Chromium 回归；真实 Chrome 109 真机验收留给 S6。
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.E2E_EXTERNAL_SERVER
    ? undefined
    : {
        command: `node --import tsx server/main.ts`,
        url: `${BASE_URL}/api/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
        env: {
          ...process.env,
          APP_ENV: 'test',
          APP_PORT: String(PORT),
          APP_HOST: '127.0.0.1',
          LOG_LEVEL: 'silent',
          OUTBOX_WORKER_ENABLED: 'false',
          // 全量 e2e 串行共用一个进程内限流窗口（默认 600/min），规格增多后会触发 429；测试环境放宽（与集成夹具一致）
          RATE_LIMIT_MAX: '5000',
          // 登录路由级限流（默认 10/min）在全量 e2e 串行下偏紧；测试环境放宽，专门的安全用例用 APIRequestContext 验证 CSRF
          AUTH_LOGIN_RATE_LIMIT_MAX: '10000',
        },
      },
});
