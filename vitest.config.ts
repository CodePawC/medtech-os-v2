import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

/** 单元测试（tests/unit）：不连接真实数据库；覆盖率行 ≥70%（蓝图 §2.6 门禁 2）。 */
export default defineConfig({
  root,
  test: {
    name: 'unit',
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    setupFiles: ['tests/helpers/unit-env.ts'],
    coverage: {
      provider: 'v8',
      include: ['server/kernel/**/*.ts', 'server/shared/**/*.ts', 'server/config/**/*.ts'],
      exclude: ['server/**/*.d.ts', 'server/kernel/index.ts', 'server/shared/index.ts'],
      thresholds: { lines: 70, functions: 70, branches: 60, statements: 70 },
    },
  },
});
