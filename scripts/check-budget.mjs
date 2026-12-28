// 首屏预算检查（蓝图 §3.4 / §2.6 门禁 8）：首页 HTML + CSS + JS（gzip）≤100KB。
// 首页引用的资源：HTML（实际渲染首页）、CSS（tokens.css）、JS（htmx.min.js + htmx-init.js + app.js）。
// 若提供 HOME_URL 则抓取该地址；否则自动以 tsx 启动本机应用（需要 DATABASE_URL，指向本地/CI 测试库）后抓取。
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { spawn } from 'node:child_process';

const BUDGET = 100 * 1024;
const gzSize = (buf) => gzipSync(buf, { level: 9 }).length;

const assets = ['public/css/tokens.css', 'public/htmx/htmx.min.js', 'public/js/htmx-init.js', 'public/js/app.js'];
const parts = [];
for (const file of assets) {
  const buf = readFileSync(file);
  parts.push({ file, raw: buf.length, gz: gzSize(buf) });
}

async function fetchHome(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return Buffer.from(await res.text(), 'utf8');
}

async function withLocalServer(fn) {
  if (!process.env.DATABASE_URL) {
    console.error('首屏预算检查需要 HOME_URL，或 DATABASE_URL（用于自动启动应用）');
    process.exit(1);
  }
  const port = 3210;
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], {
    env: {
      ...process.env,
      APP_ENV: 'test',
      APP_PORT: String(port),
      APP_HOST: '127.0.0.1',
      LOG_LEVEL: 'silent',
      OUTBOX_WORKER_ENABLED: 'false',
    },
    stdio: 'ignore',
  });
  try {
    let ready = false;
    for (let i = 0; i < 60; i += 1) {
      try {
        const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {
        // 继续等待
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!ready) throw new Error('本地应用在 30s 内未就绪（/api/health）');
    return await fn(base);
  } finally {
    child.kill();
  }
}

const homeUrl = process.env.HOME_URL;
const htmlBuf = homeUrl ? await fetchHome(homeUrl) : await withLocalServer((base) => fetchHome(`${base}/`));
parts.unshift({ file: 'GET / (HTML)', raw: htmlBuf.length, gz: gzSize(htmlBuf) });

let totalGz = 0;
let totalRaw = 0;
console.log('首屏资源（gzip 预算 100KB）：');
for (const p of parts) {
  totalGz += p.gz;
  totalRaw += p.raw;
  console.log(`  ${p.file.padEnd(28)} raw=${String(p.raw).padStart(7)} B  gzip=${String(p.gz).padStart(6)} B`);
}
console.log(`  ${'TOTAL'.padEnd(28)} raw=${String(totalRaw).padStart(7)} B  gzip=${String(totalGz).padStart(6)} B (${(totalGz / 1024).toFixed(1)} KB)`);
if (totalGz > BUDGET) {
  console.error(`首屏预算超限：gzip ${totalGz} B > ${BUDGET} B（100KB）`);
  process.exit(1);
}
console.log(`首屏预算通过：gzip ${(totalGz / 1024).toFixed(1)} KB ≤ 100 KB`);
