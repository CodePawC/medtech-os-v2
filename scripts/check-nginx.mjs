// nginx 部署配置防回归检查（PM 验收阻塞项 1 + 建议项 3）：
// 1) 所有反代 location 必须 `proxy_set_header Host $http_host;`（保留浏览器请求端口）：
//    CSRF 校验（server/shared/csrf.ts）要求 Origin 与 Host 含端口严格一致；`$host` 会丢端口 → 403 AUTH_CSRF_FAILED。
//    例外：仅 `location /medtech-v2/`（MinIO 对象直读）允许 `Host medtech-v2-nginx`（预签名 URL 的 SigV4 签名要求固定 Host）；
//    内部 listen 80 反代块仍为 `$http_host`，其他任何 proxy_pass 块仍必须 `$http_host`。
// 2) nginx 的 add_header 在 location 内会覆盖 server 级继承：每个 location（以及含 location 的 server）必须重复声明
//    5 项安全头，且 Referrer-Policy 必须为 same-origin（与 server/security.ts 对齐，保证同源写请求携带真实 Origin）。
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

const REQUIRED_HEADERS = [
  ['Strict-Transport-Security', '"max-age=31536000"'],
  ['X-Content-Type-Options', '"nosniff"'],
  ['X-Frame-Options', '"DENY"'],
  ['Referrer-Policy', '"same-origin"'],
  ['Permissions-Policy', '"camera=(), microphone=(), geolocation=(), payment=()"'],
];

const raw = readFileSync(CONF, 'utf8');
const lines = stripComments(raw).split(/\r?\n/);

/** 解析 server/location/upstream 块（本配置为两层结构，无嵌套 location）。 */
const blocks = [];
const stack = [];
for (let i = 0; i < lines.length; i += 1) {
  const line = lines[i];
  const open = /^\s*(server|location|upstream)\b([^{]*)\{\s*$/.exec(line);
  if (open) {
    const parent = stack.length > 0 ? stack[stack.length - 1] : null;
    const block = {
      kind: open[1],
      name: open[2].trim(),
      line: i + 1,
      parent,
      headers: [],
      hostHeaders: [],
      cacheControls: [],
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
  if (!current) continue;
  const h = /^\s*add_header\s+([A-Za-z0-9-]+)\s+("[^"]*"|\S+)(?:\s+always)?\s*;/.exec(line);
  if (h) {
    current.headers.push({ name: h[1], value: h[2] });
    if (h[1].toLowerCase() === 'cache-control') current.cacheControls.push(h[2]);
  }
  const p = /^\s*proxy_set_header\s+Host\s+(\S+)\s*;/.exec(line);
  if (p) current.hostHeaders.push({ value: p[1], line: i + 1 });
  if (/^\s*proxy_pass\s+/.test(line)) current.proxyPass = true;
}

const failures = [];
const locationBlocks = blocks.filter((b) => b.kind === 'location');
const proxyBlocks = blocks.filter((b) => b.proxyPass);
const serverBlocks = blocks.filter((b) => b.kind === 'server' && blocks.some((c) => c.parent === b));

function checkHeaders(block, label) {
  for (const [name, value] of REQUIRED_HEADERS) {
    const got = block.headers.filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value);
    if (!got.includes(value)) {
      failures.push(`${label} 缺少或错误的安全头 ${name} ${value}（实际：${got.join(', ') || '无'}）`);
    }
  }
}

for (const block of [...serverBlocks, ...locationBlocks]) {
  const label = block.kind === 'server' ? `server（第 ${block.line} 行）` : `location ${block.name}（第 ${block.line} 行）`;
  checkHeaders(block, label);
}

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

// 静态缓存策略（2027-01-01 .30 热修同步）：/public/ 无指纹资源必须 no-cache（配合 ETag 协商 304），禁止 max-age=3600；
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

if (failures.length > 0) {
  console.error(`nginx 配置检查失败：${failures.length} 项`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `nginx 配置检查通过：${proxyBlocks.length} 个反代 location 均使用 Host $http_host（仅 /medtech-v2/ 允许 SigV4 固定 Host medtech-v2-nginx）；${serverBlocks.length} 个 server + ${locationBlocks.length} 个 location 均声明 5 项安全头（Referrer-Policy same-origin）`,
);
