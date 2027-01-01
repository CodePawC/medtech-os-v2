import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildApp } from '../../server/app.js';
import { loadEnv } from '../../server/config/env.js';
import { createLogger } from '../../server/shared/logger.js';

const env = loadEnv({ ...process.env, DATABASE_URL: 'postgres://medtech_v2_app:placeholder@localhost:5432/placeholder', APP_ENV: 'test', APP_DOCS_ENABLED: 'true', LOG_LEVEL: 'silent' });

describe('OpenAPI 契约快照（门禁 5：每接口契约 + 权限矩阵基线）', () => {
  it('GET /api/v2/docs/json 与 tests/fixtures/openapi-s1.snapshot.json 一致', async () => {
    const app = await buildApp({ env, logger: createLogger({ level: 'silent' }) });
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/v2/docs/json' });
      expect(res.statusCode).toBe(200);
      const spec = res.json() as {
        openapi: string;
        info: { title: string; version: string };
        paths: Record<string, Record<string, { tags?: string[]; summary?: string; responses?: Record<string, unknown> }>>;
      };
      const actual = {
        openapi: spec.openapi,
        info: { title: spec.info.title, version: spec.info.version },
        paths: Object.fromEntries(
          Object.entries(spec.paths)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([p, ops]) => [
              p,
              Object.fromEntries(
                Object.entries(ops)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([m, op]) => [m, { tags: op.tags ?? [], summary: op.summary ?? '', responses: Object.keys(op.responses ?? {}).sort() }]),
              ),
            ]),
        ),
      };
      const snapshot = JSON.parse(readFileSync('tests/fixtures/openapi-s1.snapshot.json', 'utf8'));
      expect(actual).toEqual(snapshot);
    } finally {
      await app.close();
    }
  });

  it('接口权限矩阵基线：/api/health 公开；/api/v2/events 需会话 Cookie（匿名 401 AUTH_SESSION_INVALID）；/ 公开 SSR（匿名 302 /login）', async () => {
    const app = await buildApp({ env, logger: createLogger({ level: 'silent' }) });
    await app.ready();
    try {
      // 健康检查：匿名可访问
      const health = await app.inject({ method: 'GET', url: '/api/health' });
      expect(health.statusCode).not.toBe(401);
      // SSE：匿名 401 AUTH_SESSION_INVALID
      const anon = await app.inject({ method: 'GET', url: '/api/v2/events' });
      expect(anon.statusCode).toBe(401);
      expect(anon.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
      // 首页：匿名可访问（302 到 /login，不 401/403）
      const home = await app.inject({ method: 'GET', url: '/' });
      expect(home.statusCode).toBe(302);
      expect(home.headers.location).toBe('/login');
      expect(home.headers['cache-control']).toBe('no-store');
    } finally {
      await app.close();
    }
  });
});
