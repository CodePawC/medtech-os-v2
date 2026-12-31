import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

/**
 * nginx 部署配置防回归（PM 验收阻塞项 1 + 建议项 3）：
 * 1) 所有反代 location 使用 `proxy_set_header Host $http_host;`（保留端口，CSRF Origin 严格匹配前提）；
 *    例外：仅 `location /medtech-v2/`（MinIO 对象直读）允许固定 `Host medtech-v2-nginx`（SigV4 签名要求）；
 * 2) 每个 location / server 重复声明 5 项安全头，Referrer-Policy 统一 same-origin（与 server/security.ts 对齐）；
 * 3) scripts/check-nginx.mjs 作为门禁可执行且通过。
 */
const CONF = 'deploy/nginx/medtech-os-v2.conf';

/** 允许固定 Host medtech-v2-nginx 的 location（仅 MinIO 对象直读；其他反代仍必须 $http_host）。 */
const MINIO_FIXED_HOST_LOCATIONS = new Set(['/medtech-v2/']);

function stripComments(src: string): string {
  return src
    .split(/\r?\n/)
    .map((line) => {
      const i = line.indexOf('#');
      return i >= 0 ? line.slice(0, i) : line;
    })
    .join('\n');
}

/** 按 location 块解析 proxy_set_header Host 值，返回 [{ location, value }]。 */
function collectProxyHosts(clean: string): Array<{ location: string; value: string }> {
  const out: Array<{ location: string; value: string }> = [];
  let location: string | null = null;
  for (const line of clean.split(/\r?\n/)) {
    const open = /^\s*location\s+(.+?)\s*\{\s*$/.exec(line);
    if (open?.[1]) {
      location = open[1].trim();
      continue;
    }
    if (/^\s*\}\s*$/.test(line)) {
      location = null;
      continue;
    }
    const m = /^\s*proxy_set_header\s+Host\s+(\S+)\s*;/.exec(line);
    if (m?.[1] && location !== null) out.push({ location, value: m[1] });
  }
  return out;
}

describe('nginx 配置（$http_host + 安全头继承）', () => {
  const raw = readFileSync(CONF, 'utf8');
  const clean = stripComments(raw);

  it('所有 proxy_set_header Host 均为 $http_host（仅 /medtech-v2/ 允许 SigV4 固定 Host medtech-v2-nginx），且不存在 Host $host', () => {
    const hosts = [...clean.matchAll(/^\s*proxy_set_header\s+Host\s+(\S+)\s*;/gm)].map((m) => m[1]);
    expect(hosts.length).toBeGreaterThanOrEqual(3);
    const parsed = collectProxyHosts(clean);
    expect(parsed.length).toBe(hosts.length);
    expect(
      parsed.every((h) => h.value === '$http_host' || (MINIO_FIXED_HOST_LOCATIONS.has(h.location) && h.value === 'medtech-v2-nginx')),
    ).toBe(true);
    expect(parsed.some((h) => h.location === '/medtech-v2/' && h.value === 'medtech-v2-nginx')).toBe(true);
    expect(clean).not.toMatch(/proxy_set_header\s+Host\s+\$host\s*;/);
  });

  it('Referrer-Policy 统一 same-origin（无 no-referrer）', () => {
    expect(clean).not.toMatch(/Referrer-Policy\s+"no-referrer"/i);
    const policies = [...clean.matchAll(/add_header\s+Referrer-Policy\s+("[^"]*")/g)].map((m) => m[1]);
    expect(policies.length).toBeGreaterThanOrEqual(6);
    expect(policies.every((v) => v === '"same-origin"')).toBe(true);
  });

  it('每个 location 块都重复声明 5 项安全头（add_header 不被覆盖丢失）', () => {
    const lines = clean.split(/\r?\n/);
    const blocks: string[][] = [];
    let current: string[] | null = null;
    for (const line of lines) {
      if (/^\s*location\s+/.test(line) && /\{\s*$/.test(line)) {
        current = [];
      } else if (current && /^\s*\}\s*$/.test(line)) {
        blocks.push(current);
        current = null;
      } else if (current) {
        current.push(line);
      }
    }
    expect(blocks.length).toBeGreaterThanOrEqual(5);
    for (const block of blocks) {
      const text = block.join('\n');
      expect(text).toMatch(/add_header\s+Strict-Transport-Security\s+"max-age=31536000"\s+always;/);
      expect(text).toMatch(/add_header\s+X-Content-Type-Options\s+"nosniff"\s+always;/);
      expect(text).toMatch(/add_header\s+X-Frame-Options\s+"DENY"\s+always;/);
      expect(text).toMatch(/add_header\s+Referrer-Policy\s+"same-origin"\s+always;/);
      expect(text).toMatch(/add_header\s+Permissions-Policy\s+"camera=\(\), microphone=\(\), geolocation=\(\), payment=\(\)"\s+always;/);
    }
  });

  it('静态缓存策略：/public/ 无指纹资源为 no-cache（禁止 max-age=3600），/public/htmx/ 为一年 immutable', () => {
    const blocks: Record<string, string[]> = {};
    const lines = clean.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      const open = /^\s*location\s+(.+?)\s*\{\s*$/.exec(line);
      const name = open?.[1]?.trim();
      if (!name) continue;
      const body: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const l = lines[j] ?? '';
        if (/^\s*\}\s*$/.test(l)) break;
        body.push(l);
      }
      const m = body.join('\n').match(/add_header\s+Cache-Control\s+("[^"]*")\s+always\s*;/);
      (blocks[name] ??= []).push(m?.[1] ?? '');
    }
    expect(blocks['/public/']).toEqual(['"no-cache"', '"no-cache"']);
    expect(blocks['/public/htmx/']).toEqual(['"public, max-age=31536000, immutable"', '"public, max-age=31536000, immutable"']);
    expect(clean).not.toMatch(/Cache-Control\s+"public,\s*max-age=3600"/);
  });

  it('scripts/check-nginx.mjs 门禁脚本通过', () => {
    const res = spawnSync(process.execPath, ['scripts/check-nginx.mjs'], { encoding: 'utf8' });
    expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    expect(res.stdout).toContain('nginx 配置检查通过');
  });
});
