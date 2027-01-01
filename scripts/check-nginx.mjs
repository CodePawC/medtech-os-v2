// nginx 部署配置防回归检查（PM 验收阻塞项 1 + 建议项 3 + 2027-01-01 安全整改 M-6/L-1/L-6/H-1）：
// 1) 所有反代 location 必须 `proxy_set_header Host $http_host;`（保留浏览器请求端口）：
//    CSRF 校验（server/shared/csrf.ts）要求 Origin 与 Host 含端口严格一致；`$host` 会丢端口 → 403 AUTH_CSRF_FAILED。
//    例外：仅 `location /medtech-v2/`（MinIO 对象直读）允许 `Host medtech-v2-nginx`（预签名 URL 的 SigV4 签名要求固定 Host）；
//    内部 listen 80 反代块仍为 `$http_host`，其他任何 proxy_pass 块仍必须 `$http_host`。
// 2) nginx 的 add_header 在 location 内会覆盖 server 级继承：每个 location（以及含 location 的 server）必须重复声明
//    5 项安全头，且 Referrer-Policy 必须为 same-origin（与 server/security.ts 对齐，保证同源写请求携带真实 Origin）。
// 3) 安全整改（M-6）：8443/18443/8080 显式 server_name 白名单（证书 SAN 内地址），未知 Host 由 default_server 444 拒绝；
//    内部 listen 80 仅允许 medtech-v2-nginx；禁止 `server_name _` 出现在非 default_server 的对外块；禁止 `$host` 用于 Host 头与改写；
//    proxy_redirect/sub_filter 必须使用白名单 map 规范化后的 `$v2_canonical_host`（不得把 `$http_host` 回写进响应）。
// 4) HSTS 全量 `"max-age=31536000; includeSubDomains"`；反代到 app 的 location 用 proxy_hide_header 隐藏 app helmet 重复输出
//    的 5 项安全头与 Cache-Control（响应头只出现一次且值一致，L-1）。
// 5) /medtech-v2/（内部 80/8443/18443）必须带 `Content-Disposition: attachment` 与 `Content-Security-Policy: "default-src 'none'; sandbox"`（H-1 配套）。
// 6) 登录限流（M-1）：http 级 limit_req_zone（$binary_remote_addr），8443/18443 的 `location = /login` 与
//    `location = /api/v2/auth/login` 必须带 `limit_req zone=v2_login burst=5 nodelay` + `limit_req_status 429`。
// 仅静态检查 deploy/nginx/medtech-os-v2.conf，不连接任何服务器（AI 会话不操作生产）。
import { readFileSync } from 'node:fs';

const CONF = 'deploy/nginx/medtech-os-v2.conf';

/** 去掉整行/行尾注释（配置值中不含 #）。 */
function stripComments(src) {
  return src
    .split(/\r?\n/)
    .map((line) => {
      const i = line.indexOf('#');
      return i >= 0 ? line.slice(0, i) : line;
    })
    .join('\n');
}

const HSTS_VALUE = '"max-age=31536000; includeSubDomains"';
const REQUIRED_HEADERS = [
  ['Strict-Transport-Security', HSTS_VALUE],
  ['X-Content-Type-Options', '"nosniff"'],
  ['X-Frame-Options', '"DENY"'],
  ['Referrer-Policy', '"same-origin"'],
  ['Permissions-Policy', '"camera=(), microphone=(), geolocation=(), payment=()"'],
];

/** 证书 SAN 内允许的 Host 白名单（8443/18443/8080）。 */
const ALLOWED_HOSTS = ['10.200.0.30', '43.143.80.14', 'localhost', '127.0.0.1', '10.200.0.200', '192.168.93.112', '172.16.1.126'];
/** 反代到 app 的 location 必须隐藏的 app helmet 重复头（CSP 仍由 app 输出，不在此列）。 */
const APP_DUPLICATE_HEADERS = [
  'Strict-Transport-Security',
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
  'Cache-Control',
];

const raw = readFileSync(CONF, 'utf8');
const lines = stripComments(raw).split(/\r?\n/);

/** 解析 server/location/upstream/map 块（本配置为两层结构，无嵌套 location）。 */
const blocks = [];
const stack = [];
const httpDirectives = [];
for (let i = 0; i < lines.length; i += 1) {
  const line = lines[i];
  const open = /^\s*(server|location|upstream|map)\b([^{]*)\{\s*$/.exec(line);
  if (open) {
    const parent = stack.length > 0 ? stack[stack.length - 1] : null;
    const block = {
      kind: open[1],
      name: open[2].trim(),
      line: i + 1,
      parent,
      headers: [],
      hiddenHeaders: [],
      hostHeaders: [],
      cacheControls: [],
      listens: [],
      limitReqs: [],
      directives: [],
      proxyPass: false,
    };
    blocks.push(block);
    stack.push(block);
    continue;
  }
  if (/^\s*\}\s*$/.test(line)) {
    stack.pop();
    continue;
  }
  const current = stack[stack.length - 1];
  if (!current) {
    if (line.trim() !== '') httpDirectives.push({ text: line.trim(), line: i + 1 });
    continue;
  }
  const h = /^\s*add_header\s+([A-Za-z0-9-]+)\s+("[^"]*"|\S+)(?:\s+always)?\s*;/.exec(line);
  if (h) {
    current.headers.push({ name: h[1], value: h[2] });
    if (h[1].toLowerCase() === 'cache-control') current.cacheControls.push(h[2]);
  }
  const hh = /^\s*proxy_hide_header\s+([A-Za-z0-9-]+)\s*;/.exec(line);
  if (hh) current.hiddenHeaders.push(hh[1].toLowerCase());
  const p = /^\s*proxy_set_header\s+Host\s+(\S+)\s*;/.exec(line);
  if (p) current.hostHeaders.push({ value: p[1], line: i + 1 });
  if (/^\s*proxy_pass\s+/.test(line)) current.proxyPass = true;
  const l = /^\s*listen\s+(.+?)\s*;/.exec(line);
  if (l) current.listens.push(l[1].trim());
  const lr = /^\s*limit_req\s+(.+?)\s*;/.exec(line);
  if (lr) current.limitReqs.push(lr[1].trim());
  const sn = /^\s*server_name\s+(.+?)\s*;/.exec(line);
  if (sn) current.serverName = sn[1].trim().split(/\s+/);
  const d = /^\s*(return|proxy_redirect|sub_filter|limit_req_status)\b(.*);\s*$/.exec(line);
  if (d) current.directives.push(`${d[1]}${d[2]}`.replace(/\s+/g, ' ').trim());
}

const failures = [];
const locationBlocks = blocks.filter((b) => b.kind === 'location');
const proxyBlocks = blocks.filter((b) => b.proxyPass);
const serverBlocks = blocks.filter((b) => b.kind === 'server');
const serverWithLocations = serverBlocks.filter((b) => blocks.some((c) => c.parent === b));
const mapBlocks = blocks.filter((b) => b.kind === 'map');

function isDefaultServer(b) {
  return b.listens.some((l) => /\bdefault_server\b/.test(l));
}

function checkHeaders(block, label) {
  for (const [name, value] of REQUIRED_HEADERS) {
    const got = block.headers.filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value);
    if (!got.includes(value)) {
      failures.push(`${label} 缺少或错误的安全头 ${name} ${value}（实际：${got.join(', ') || '无'}）`);
    }
  }
}

for (const block of [...serverWithLocations, ...locationBlocks]) {
  const label = block.kind === 'server' ? `server（第 ${block.line} 行）` : `location ${block.name}（第 ${block.line} 行）`;
  checkHeaders(block, label);
}

// ---- 1) Host 规则 ----
for (const block of proxyBlocks) {
  const label = `反代 location ${block.name || '/'}（第 ${block.line} 行）`;
  if (block.hostHeaders.length === 0) {
    failures.push(`${label} 缺少 proxy_set_header Host（必须为 $http_host）`);
    continue;
  }
  // 仅 /medtech-v2/（MinIO 对象直读）允许固定 Host medtech-v2-nginx（SigV4 签名要求）；其他反代块仍必须 $http_host。
  const allowMinioFixedHost = block.name === '/medtech-v2/';
  for (const h of block.hostHeaders) {
    if (h.value === '$http_host') continue;
    if (allowMinioFixedHost && h.value === 'medtech-v2-nginx') continue;
    if (allowMinioFixedHost) {
      failures.push(`${label} 第 ${h.line} 行 proxy_set_header Host 仅允许 $http_host 或 medtech-v2-nginx（SigV4 固定 Host），实际：${h.value}`);
    } else {
      failures.push(`${label} 第 ${h.line} 行 proxy_set_header Host 必须为 $http_host，实际：${h.value}（$host 会丢端口导致 403 AUTH_CSRF_FAILED）`);
    }
  }
}

if (proxyBlocks.length === 0) failures.push('未扫描到任何反代 location（proxy_pass），配置解析异常');
if (locationBlocks.length === 0) failures.push('未扫描到任何 location 块，配置解析异常');

// ---- 2) server_name 白名单 + default_server 444（M-6）----
const defaultServers = serverBlocks.filter(isDefaultServer);
if (defaultServers.length < 4) {
  failures.push(`default_server 块数量不足（期望 80/8080/8443/18443 共 4 个，实际 ${defaultServers.length} 个）`);
}
for (const block of defaultServers) {
  const label = `default_server（第 ${block.line} 行，listen ${block.listens.join(' ')}）`;
  if (!block.directives.some((d) => /^return 444$/.test(d))) {
    failures.push(`${label} 必须 return 444 拒绝未知 Host（实际：${block.directives.join('; ') || '无'}）`);
  }
  if (block.headers.length > 0) {
    failures.push(`${label} 不应声明 add_header（444 直接断连，无响应体）`);
  }
}
const externalServers = serverBlocks.filter((b) => !isDefaultServer(b));
for (const block of externalServers) {
  const label = `server（第 ${block.line} 行，listen ${block.listens.join(' ')}）`;
  const port = block.listens[0] ?? '';
  const names = block.serverName ?? [];
  if (names.includes('_')) {
    failures.push(`${label} 不得使用 server_name _（必须显式白名单）`);
    continue;
  }
  if (/^80\b/.test(port)) {
    if (names.length !== 1 || names[0] !== 'medtech-v2-nginx') {
      failures.push(`${label} 内部 listen 80 仅允许 server_name medtech-v2-nginx（实际：${names.join(' ') || '无'}）`);
    }
    continue;
  }
  if (!/^(8080|8443|18443)\b/.test(port)) continue;
  const missing = ALLOWED_HOSTS.filter((h) => !names.includes(h));
  const extra = names.filter((n) => !ALLOWED_HOSTS.includes(n));
  if (missing.length > 0 || extra.length > 0) {
    failures.push(`${label} server_name 必须严格等于证书 SAN 白名单（缺少：${missing.join(', ') || '无'}；多余：${extra.join(', ') || '无'}）`);
  }
}

// 对外块必须监听 8080/8443/18443 且非 default_server 的 server 均在上面的白名单校验内；default_server 的 server_name 应为 _
for (const block of defaultServers) {
  const names = block.serverName ?? [];
  if (names.length !== 1 || names[0] !== '_') failures.push(`default_server（第 ${block.line} 行）server_name 必须为 _（实际：${names.join(' ') || '无'}）`);
}

// ---- 3) 预签名 URL 改写必须使用白名单 map 结果（不得使用 $http_host）----
const mapBlock = mapBlocks.find((b) => b.name === '$host $v2_canonical_host');
if (!mapBlock) {
  failures.push('缺少 map $host $v2_canonical_host（Host 白名单规范化映射）');
} else {
  const mapText = lines.slice(mapBlock.line, lines.findIndex((ln, idx) => idx >= mapBlock.line && /^\s*\}\s*$/.test(ln))).join('\n');
  for (const host of ALLOWED_HOSTS) {
    const re = new RegExp(`^\\s*${host.replace(/\./g, '\\.')}\\s+${host.replace(/\./g, '\\.')}\\s*;\\s*$`, 'm');
    if (!re.test(mapText)) failures.push(`map $host $v2_canonical_host 缺少白名单项 ${host} ${host};`);
  }
  if (!/^\s*default\s+""\s*;\s*$/m.test(mapText)) failures.push('map $host $v2_canonical_host 缺少 default ""（非白名单 Host 必须映射为空串）');
}
for (const block of locationBlocks) {
  const label = `location ${block.name}（第 ${block.line} 行）`;
  for (const d of block.directives) {
    if (/^proxy_redirect\b/.test(d)) {
      if (/\$http_host/.test(d)) failures.push(`${label} proxy_redirect 不得使用 $http_host（必须使用 $v2_canonical_host）`);
      if (!/https:\/\/\$v2_canonical_host:8443\/$/.test(d)) failures.push(`${label} proxy_redirect 目标必须为 https://$v2_canonical_host:8443/（实际：${d}）`);
    }
    if (/^sub_filter\b/.test(d) && /\$http_host/.test(d)) {
      failures.push(`${label} sub_filter 不得使用 $http_host（必须使用 $v2_canonical_host）`);
    }
    if (/^sub_filter\b/.test(d) && !/https:\/\/\$v2_canonical_host:8443\//.test(d)) {
      failures.push(`${label} sub_filter 目标必须为 https://$v2_canonical_host:8443/（实际：${d}）`);
    }
  }
}
if (/\$http_host/.test(raw)) {
  for (let i = 0; i < lines.length; i += 1) {
    if (/proxy_redirect|sub_filter/.test(lines[i]) && /\$http_host/.test(lines[i])) {
      failures.push(`第 ${i + 1} 行 proxy_redirect/sub_filter 不得使用 $http_host`);
    }
  }
}

// ---- 4) 登录限流（M-1）：http 级 zone + 8443/18443 两处登录 location ----
const zoneLine = httpDirectives.find((d) => /^limit_req_zone\b/.test(d.text));
if (!zoneLine) {
  failures.push('http 级缺少 limit_req_zone（登录限流区 v2_login）');
} else {
  if (!/\$binary_remote_addr\s+zone=v2_login:10m\s+rate=10r\/m\s*;/.test(zoneLine.text)) {
    failures.push(`http 级 limit_req_zone 必须为 $binary_remote_addr zone=v2_login:10m rate=10r/m（实际：${zoneLine.text}）`);
  }
}
const loginLocations = locationBlocks.filter((b) => b.name === '= /login' || b.name === '= /api/v2/auth/login');
for (const target of ['= /login', '= /api/v2/auth/login']) {
  const found = loginLocations.filter((b) => b.name === target);
  if (found.length !== 2) {
    failures.push(`location ${target} 必须恰好在 8443 与 18443 两个 server 中各出现一次（实际 ${found.length} 个）`);
  }
}
for (const block of loginLocations) {
  const label = `location ${block.name}（第 ${block.line} 行）`;
  if (!block.limitReqs.some((r) => /^zone=v2_login\b/.test(r) && /\bburst=5\b/.test(r) && /\bnodelay\b/.test(r))) {
    failures.push(`${label} 必须配置 limit_req zone=v2_login burst=5 nodelay（实际：${block.limitReqs.join('; ') || '无'}）`);
  }
  if (!block.directives.some((d) => /^limit_req_status 429$/.test(d))) {
    failures.push(`${label} 必须配置 limit_req_status 429`);
  }
}
for (const block of locationBlocks) {
  for (const r of block.limitReqs) {
    if (!/^zone=v2_login\b/.test(r)) failures.push(`location ${block.name}（第 ${block.line} 行）limit_req 使用了未声明的 zone：${r}`);
  }
}

// ---- 5) 反代到 app 的 location 必须去重（L-1）----
const appProxyLocations = locationBlocks.filter((b) => b.proxyPass && b.name !== '/medtech-v2/');
for (const block of appProxyLocations) {
  const label = `反代 location ${block.name}（第 ${block.line} 行）`;
  for (const h of APP_DUPLICATE_HEADERS) {
    if (!block.hiddenHeaders.includes(h.toLowerCase())) {
      failures.push(`${label} 缺少 proxy_hide_header ${h}（app helmet 已输出同名头，必须去重仅保留一套）`);
    }
  }
  const cspAdds = block.headers.filter((h) => h.name.toLowerCase() === 'content-security-policy');
  if (cspAdds.length > 0) failures.push(`${label} 不得覆盖 app 输出的 Content-Security-Policy`);
}

// ---- 6) /medtech-v2/ 响应加固（H-1）：三处（内部 80/8443/18443）----
const minioBlocks = locationBlocks.filter((b) => b.name === '/medtech-v2/');
if (minioBlocks.length !== 3) failures.push(`location /medtech-v2/ 必须恰好 3 处（内部 80/8443/18443），实际 ${minioBlocks.length} 处`);
for (const block of minioBlocks) {
  const label = `location /medtech-v2/（第 ${block.line} 行）`;
  if (!block.headers.some((h) => h.name.toLowerCase() === 'content-disposition' && h.value === '"attachment"')) {
    failures.push(`${label} 缺少 Content-Disposition "attachment"`);
  }
  if (!block.headers.some((h) => h.name.toLowerCase() === 'content-security-policy' && h.value === '"default-src \'none\'; sandbox"')) {
    failures.push(`${label} 缺少 Content-Security-Policy "default-src 'none'; sandbox"`);
  }
  if (!block.hiddenHeaders.includes('content-disposition')) {
    failures.push(`${label} 缺少 proxy_hide_header Content-Disposition（避免上游内联 Disposition 重复/覆盖）`);
  }
  if (!block.headers.some((h) => h.name.toLowerCase() === 'x-content-type-options' && h.value === '"nosniff"')) {
    failures.push(`${label} 缺少 X-Content-Type-Options "nosniff"`);
  }
}

// ---- 7) HSTS 全量 includeSubDomains（禁止旧值 "max-age=31536000" 单独出现）----
const hstsHeaders = [...raw.matchAll(/add_header\s+Strict-Transport-Security\s+("[^"]*")/g)].map((m) => m[1]);
if (hstsHeaders.length === 0) failures.push('未扫描到任何 Strict-Transport-Security add_header');
for (const v of hstsHeaders) {
  if (v !== HSTS_VALUE) failures.push(`Strict-Transport-Security 必须为 ${HSTS_VALUE}（实际：${v}）`);
}
if (/add_header\s+Strict-Transport-Security\s+"max-age=31536000"\s+always;/.test(raw)) {
  failures.push('配置仍包含缺少 includeSubDomains 的 HSTS 旧值 "max-age=31536000"');
}

// ---- 8) 静态缓存策略（2027-01-01 .30 热修同步）：/public/ 无指纹资源必须 no-cache（配合 ETag 协商 304），禁止 max-age=3600；
// /public/htmx/ 为固定版本第三方资源，保持一年 immutable。
const publicBlocks = locationBlocks.filter((b) => b.name === '/public/');
const htmxBlocks = locationBlocks.filter((b) => b.name === '/public/htmx/');
if (publicBlocks.length === 0) failures.push('未扫描到 location /public/ 块，配置解析异常');
for (const block of publicBlocks) {
  const label = `location /public/（第 ${block.line} 行）`;
  if (!block.cacheControls.includes('"no-cache"')) {
    failures.push(`${label} 的 Cache-Control 必须为 "no-cache"（实际：${block.cacheControls.join(', ') || '无'}）`);
  }
  if (block.cacheControls.some((v) => /max-age=\d+/.test(v))) {
    failures.push(`${label} 不得声明 max-age（实际：${block.cacheControls.join(', ')}；无指纹静态资源必须走 no-cache 协商缓存）`);
  }
}
if (htmxBlocks.length === 0) failures.push('未扫描到 location /public/htmx/ 块，配置解析异常');
for (const block of htmxBlocks) {
  const label = `location /public/htmx/（第 ${block.line} 行）`;
  if (!block.cacheControls.includes('"public, max-age=31536000, immutable"')) {
    failures.push(`${label} 的 Cache-Control 必须为 "public, max-age=31536000, immutable"（实际：${block.cacheControls.join(', ') || '无'}）`);
  }
}
if (/\bCache-Control\s+"public,\s*max-age=3600"/i.test(lines.join('\n'))) {
  failures.push('配置仍包含 Cache-Control "public, max-age=3600"（/public/ 必须 no-cache）');
}
if (/Referrer-Policy\s+"no-referrer"/i.test(lines.join('\n'))) {
  failures.push('配置仍包含 Referrer-Policy "no-referrer"（必须为 same-origin，否则同源表单 Origin: null 被 CSRF 拒绝）');
}

// ---- 9) 18443 真实 IP（limit_req 依赖）：server 级 set_real_ip_from + real_ip_header proxy_protocol ----
const s18443 = externalServers.find((b) => b.listens.some((l) => /^18443\b/.test(l)));
if (!s18443) {
  failures.push('未扫描到 18443 server 块');
} else {
  const body = lines.slice(s18443.line, lines.findIndex((ln, idx) => idx >= s18443.line && /^\s*\}\s*$/.test(ln))).join('\n');
  if (!/set_real_ip_from\s+172\.19\.0\.0\/16\s*;/.test(body)) failures.push('18443 server 缺少 set_real_ip_from 172.19.0.0/16');
  if (!/real_ip_header\s+proxy_protocol\s*;/.test(body)) failures.push('18443 server 缺少 real_ip_header proxy_protocol');
  const firstLocation = body.indexOf('location ');
  const realIpAt = body.indexOf('real_ip_header');
  const limitReqAt = body.indexOf('limit_req');
  if (firstLocation >= 0 && realIpAt > firstLocation) failures.push('18443 server 的 real_ip 必须在 location/limit_req 之前生效');
  if (limitReqAt >= 0 && realIpAt > limitReqAt) failures.push('18443 server 的 real_ip 必须在 limit_req 之前生效');
}

if (failures.length > 0) {
  console.error(`nginx 配置检查失败：${failures.length} 项`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `nginx 配置检查通过：${proxyBlocks.length} 个反代 location 均使用 Host $http_host（仅 /medtech-v2/ 允许 SigV4 固定 Host medtech-v2-nginx）；` +
    `${serverWithLocations.length} 个 server + ${locationBlocks.length} 个 location 均声明 5 项安全头（HSTS includeSubDomains，Referrer-Policy same-origin）；` +
    `${defaultServers.length} 个 default_server 444 拒绝未知 Host；${loginLocations.length} 个登录 location 启用 limit_req 10r/m burst=5；` +
    `${minioBlocks.length} 处 /medtech-v2/ 带 attachment + sandbox CSP`,
);
