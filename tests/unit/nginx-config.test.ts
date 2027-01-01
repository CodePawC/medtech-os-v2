import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

/**
 * nginx 部署配置防回归（PM 验收阻塞项 1 + 建议项 3 + 2027-01-01 安全整改 M-6/L-1/L-6/H-1）：
 * 1) 所有反代 location 使用 `proxy_set_header Host $http_host;`（保留端口，CSRF Origin 严格匹配前提）；
 *    例外：仅 `location /medtech-v2/`（MinIO 对象直读）允许固定 `Host medtech-v2-nginx`（SigV4 签名要求）；
 * 2) 每个 location / server 重复声明 5 项安全头（HSTS includeSubDomains），Referrer-Policy 统一 same-origin（与 server/security.ts 对齐）；
 * 3) server_name 白名单 + default_server 444 拒绝未知 Host；内部 listen 80 仅 medtech-v2-nginx；
 * 4) 预签名 URL 改写使用白名单 map 结果 `$v2_canonical_host`，不得使用 `$http_host`；
 * 5) 反代到 app 的 location 用 proxy_hide_header 隐藏 app helmet 重复头（去重）；CSP 仍由 app 输出；
 * 6) /medtech-v2/ 三处带 Content-Disposition: attachment + CSP "default-src 'none'; sandbox"；
 * 7) 登录限流：http 级 limit_req_zone v2_login 10r/m；8443/18443 的 `= /login` 与 `= /api/v2/auth/login` 带 burst=5 nodelay + 429；
 * 8) scripts/check-nginx.mjs 作为门禁可执行且通过。
 */
const CONF = 'deploy/nginx/medtech-os-v2.conf';
const HSTS = '"max-age=31536000; includeSubDomains"';
const ALLOWED_HOSTS = ['10.200.0.30', '43.143.80.14', 'localhost', '127.0.0.1', '10.200.0.200', '192.168.93.112', '172.16.1.126'];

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

interface ParsedBlock {
  kind: string;
  name: string;
  line: number;
  body: string;
  listens: string[];
  serverName: string[];
  headers: Array<{ name: string; value: string }>;
  hidden: string[];
  limitReqs: string[];
  directives: string[];
}

/** 简化块解析：server / location / map（顶层到两级），返回块列表。 */
function parseBlocks(clean: string): ParsedBlock[] {
  const lines = clean.split(/\r?\n/);
  const blocks: ParsedBlock[] = [];
  const stack: ParsedBlock[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const open = /^\s*(server|location|map)\b([^{]*)\{\s*$/.exec(line);
    if (open) {
      for (const frame of stack) frame.body += `${line}\n`;
      const block: ParsedBlock = {
        kind: open[1] ?? '',
        name: (open[2] ?? '').trim(),
        line: i + 1,
        body: '',
        listens: [],
        serverName: [],
        headers: [],
        hidden: [],
        limitReqs: [],
        directives: [],
      };
      blocks.push(block);
      stack.push(block);
      continue;
    }
    if (/^\s*\}\s*$/.test(line)) {
      stack.pop();
      continue;
    }
    for (const frame of stack) frame.body += `${line}\n`;
    const cur = stack[stack.length - 1];
    if (!cur) continue;
    const l = /^\s*listen\s+(.+?)\s*;/.exec(line);
    if (l?.[1]) cur.listens.push(l[1].trim());
    const sn = /^\s*server_name\s+(.+?)\s*;/.exec(line);
    if (sn?.[1]) cur.serverName.push(...sn[1].trim().split(/\s+/));
    const h = /^\s*add_header\s+([A-Za-z0-9-]+)\s+("[^"]*"|\S+)(?:\s+always)?\s*;/.exec(line);
    if (h?.[1] && h[2]) cur.headers.push({ name: h[1], value: h[2] });
    const hh = /^\s*proxy_hide_header\s+([A-Za-z0-9-]+)\s*;/.exec(line);
    if (hh?.[1]) cur.hidden.push(hh[1].toLowerCase());
    const lr = /^\s*limit_req\s+(.+?)\s*;/.exec(line);
    if (lr?.[1]) cur.limitReqs.push(lr[1].trim());
    const d = /^\s*(return|proxy_redirect|sub_filter|limit_req_status)\b(.*);\s*$/.exec(line);
    if (d?.[1]) cur.directives.push(`${d[1]}${d[2] ?? ''}`.replace(/\s+/g, ' ').trim());
  }
  return blocks;
}

describe('nginx 配置（$http_host + 安全头继承 + 安全整改）', () => {
  const raw = readFileSync(CONF, 'utf8');
  const clean = stripComments(raw);
  const blocks = parseBlocks(clean);
  const servers = blocks.filter((b) => b.kind === 'server');
  const locations = blocks.filter((b) => b.kind === 'location');
  const external = servers.filter((b) => !b.listens.some((l) => /\bdefault_server\b/.test(l)));
  const defaults = servers.filter((b) => b.listens.some((l) => /\bdefault_server\b/.test(l)));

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

  it('HSTS 全量 includeSubDomains（无旧值 "max-age=31536000"）且 server/security.ts 同步 includeSubDomains: true', () => {
    const hsts = [...clean.matchAll(/add_header\s+Strict-Transport-Security\s+("[^"]*")\s+always;/g)].map((m) => m[1]);
    expect(hsts.length).toBeGreaterThanOrEqual(15);
    expect(hsts.every((v) => v === HSTS)).toBe(true);
    expect(clean).not.toMatch(/add_header\s+Strict-Transport-Security\s+"max-age=31536000"\s+always;/);
    const security = readFileSync('server/security.ts', 'utf8');
    expect(security).toMatch(/hsts:\s*env\.APP_ENV === 'production' \? \{ maxAge: 31536000, includeSubDomains: true \} : false/);
  });

  it('每个 location 块都重复声明 5 项安全头（add_header 不被覆盖丢失）', () => {
    expect(locations.length).toBeGreaterThanOrEqual(5);
    for (const block of locations) {
      expect(block.body).toMatch(/add_header\s+Strict-Transport-Security\s+"max-age=31536000; includeSubDomains"\s+always;/);
      expect(block.body).toMatch(/add_header\s+X-Content-Type-Options\s+"nosniff"\s+always;/);
      expect(block.body).toMatch(/add_header\s+X-Frame-Options\s+"DENY"\s+always;/);
      expect(block.body).toMatch(/add_header\s+Referrer-Policy\s+"same-origin"\s+always;/);
      expect(block.body).toMatch(/add_header\s+Permissions-Policy\s+"camera=\(\), microphone=\(\), geolocation=\(\), payment=\(\)"\s+always;/);
    }
  });

  it('server_name 白名单：8443/18443/8080 仅 SAN 内地址，内部 80 仅 medtech-v2-nginx，未知 Host 由 default_server 444 拒绝', () => {
    expect(defaults.length).toBe(4);
    for (const d of defaults) {
      expect(d.directives).toContain('return 444');
      expect(d.serverName).toEqual(['_']);
    }
    const ports = external.map((s) => s.listens[0] ?? '').sort();
    expect(ports.some((p) => /^80\b/.test(p))).toBe(true);
    for (const s of external) {
      const port = s.listens[0] ?? '';
      if (/^80\b/.test(port)) {
        expect(s.serverName).toEqual(['medtech-v2-nginx']);
        continue;
      }
      expect(s.serverName).not.toContain('_');
      expect([...s.serverName].sort()).toEqual([...ALLOWED_HOSTS].sort());
    }
    const nonDefaultUnderscore = external.filter((s) => s.serverName.includes('_'));
    expect(nonDefaultUnderscore).toEqual([]);
  });

  it('预签名 URL 改写使用白名单 map 的 $v2_canonical_host（不得使用 $http_host），8080 跳转同用白名单值', () => {
    const map = blocks.find((b) => b.kind === 'map' && b.name === '$host $v2_canonical_host');
    expect(map).toBeDefined();
    for (const host of ALLOWED_HOSTS) {
      expect(map?.body).toMatch(new RegExp(`^\\s*${host.replace(/\./g, '\\.')}\\s+${host.replace(/\./g, '\\.')}\\s*;\\s*$`, 'm'));
    }
    expect(map?.body).toMatch(/^\s*default\s+""\s*;\s*$/m);
    const rewrites = [...clean.matchAll(/^\s*(proxy_redirect|sub_filter)\s+(.+);\s*$/gm)];
    expect(rewrites.length).toBeGreaterThanOrEqual(6);
    for (const m of rewrites) {
      expect(m[2]).not.toContain('$http_host');
      expect(m[2]).toContain('https://$v2_canonical_host:8443/');
    }
    const redirect8080 = external.find((s) => s.listens.some((l) => /^8080\b/.test(l)));
    expect(redirect8080?.directives).toContain('return 301 https://$v2_canonical_host:8443$request_uri');
    expect(clean).not.toMatch(/https:\/\/\$http_host/);
  });

  it('反代到 app 的 location 用 proxy_hide_header 去重（5 项安全头 + Cache-Control），CSP 仍由 app 输出', () => {
    const appProxy = locations.filter((b) => /proxy_pass\s+http:\/\/medtech_v2_app/.test(b.body));
    expect(appProxy.length).toBeGreaterThanOrEqual(8);
    for (const b of appProxy) {
      for (const h of ['strict-transport-security', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'cache-control']) {
        expect(b.hidden, `${b.name}@${b.line} 缺少 proxy_hide_header ${h}`).toContain(h);
      }
      expect(b.headers.some((h) => h.name.toLowerCase() === 'content-security-policy')).toBe(false);
    }
    // /medtech-v2/ 上游为 MinIO，不应隐藏任何安全头
    const minio = locations.filter((b) => b.name === '/medtech-v2/');
    expect(minio.length).toBe(3);
    for (const b of minio) expect(b.hidden).not.toContain('x-frame-options');
  });

  it('/medtech-v2/ 三处（内部 80/8443/18443）带 Content-Disposition attachment + sandbox CSP + nosniff/X-Frame DENY', () => {
    const minio = locations.filter((b) => b.name === '/medtech-v2/');
    expect(minio.length).toBe(3);
    for (const b of minio) {
      expect(b.body).toMatch(/add_header\s+Content-Disposition\s+"attachment"\s+always;/);
      expect(b.body).toMatch(/add_header\s+Content-Security-Policy\s+"default-src 'none'; sandbox"\s+always;/);
      expect(b.body).toMatch(/proxy_hide_header\s+Content-Disposition\s*;/);
      expect(b.headers.some((h) => h.name === 'X-Content-Type-Options' && h.value === '"nosniff"')).toBe(true);
      expect(b.headers.some((h) => h.name === 'X-Frame-Options' && h.value === '"DENY"')).toBe(true);
    }
  });

  it('登录限流：http 级 limit_req_zone v2_login 10r/m；8443/18443 的 = /login 与 = /api/v2/auth/login 带 burst=5 nodelay + 429', () => {
    expect(clean).toMatch(/^\s*limit_req_zone\s+\$binary_remote_addr\s+zone=v2_login:10m\s+rate=10r\/m\s*;/m);
    for (const target of ['= /login', '= /api/v2/auth/login']) {
      const found = locations.filter((b) => b.name === target);
      expect(found.length, target).toBe(2);
      for (const b of found) {
        expect(b.limitReqs.some((r) => /^zone=v2_login\b/.test(r) && /\bburst=5\b/.test(r) && /\bnodelay\b/.test(r))).toBe(true);
        expect(b.directives).toContain('limit_req_status 429');
        expect(b.body).toMatch(/proxy_pass\s+http:\/\/medtech_v2_app/);
      }
    }
    // 18443 server 的 real_ip 在 location/limit_req 之前生效
    const s18443 = external.find((s) => s.listens.some((l) => /^18443\b/.test(l)));
    expect(s18443?.body).toMatch(/set_real_ip_from\s+172\.19\.0\.0\/16\s*;/);
    expect(s18443?.body).toMatch(/real_ip_header\s+proxy_protocol\s*;/);
    const body = s18443?.body ?? '';
    expect(body.indexOf('real_ip_header')).toBeLessThan(body.indexOf('limit_req'));
    expect(body.indexOf('real_ip_header')).toBeLessThan(body.indexOf('location '));
  });

  it('静态缓存策略：/public/ 无指纹资源为 no-cache（禁止 max-age=3600），/public/htmx/ 为一年 immutable', () => {
    const blocksMap: Record<string, string[]> = {};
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
      (blocksMap[name] ??= []).push(m?.[1] ?? '');
    }
    expect(blocksMap['/public/']).toEqual(['"no-cache"', '"no-cache"']);
    expect(blocksMap['/public/htmx/']).toEqual(['"public, max-age=31536000, immutable"', '"public, max-age=31536000, immutable"']);
    expect(clean).not.toMatch(/Cache-Control\s+"public,\s*max-age=3600"/);
  });

  it('scripts/check-nginx.mjs 门禁脚本通过', () => {
    const res = spawnSync(process.execPath, ['scripts/check-nginx.mjs'], { encoding: 'utf8' });
    expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    expect(res.stdout).toContain('nginx 配置检查通过');
  });
});
