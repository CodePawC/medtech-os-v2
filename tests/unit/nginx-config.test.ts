import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

/**
 * nginx 部署配置防回归（PM 验收阻塞项 1 + 建议项 3）：
 * 1) 所有反代 location 使用 `proxy_set_header Host $http_host;`（保留端口，CSRF Origin 严格匹配前提）；
 * 2) 每个 location / server 重复声明 5 项安全头，Referrer-Policy 统一 same-origin（与 server/security.ts 对齐）；
 * 3) scripts/check-nginx.mjs 作为门禁可执行且通过。
 */
const CONF = 'deploy/nginx/medtech-os-v2.conf';

function stripComments(src: string): string {
  return src
    .split(/\r?\n/)
    .map((line) => {
      const i = line.indexOf('#');
      return i >= 0 ? line.slice(0, i) : line;
    })
    .join('\n');
}

describe('nginx 配置（$http_host + 安全头继承）', () => {
  const raw = readFileSync(CONF, 'utf8');
  const clean = stripComments(raw);

  it('所有 proxy_set_header Host 均为 $http_host，且不存在 Host $host', () => {
    const hosts = [...clean.matchAll(/^\s*proxy_set_header\s+Host\s+(\S+)\s*;/gm)].map((m) => m[1]);
    expect(hosts.length).toBeGreaterThanOrEqual(3);
    expect(hosts.every((h) => h === '$http_host')).toBe(true);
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

  it('scripts/check-nginx.mjs 门禁脚本通过', () => {
    const res = spawnSync(process.execPath, ['scripts/check-nginx.mjs'], { encoding: 'utf8' });
    expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    expect(res.stdout).toContain('nginx 配置检查通过');
  });
});
