// 行数门禁：单文件 ≤400 行（硬上限 600）；迁移文件（server/db/migrations/）与定义文件（definitions/）豁免。
// 依据：蓝图 §2.2 硬规则 1。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const LIMIT = 400;
const HARD_LIMIT = 600;
const EXTS = new Set(['.ts', '.js', '.mjs', '.cjs', '.eta', '.css', '.sql']);
const ROOTS = ['server', 'public', 'scripts', 'tests'];
const EXEMPT = [/^server\/db\/migrations\//, /\/definitions\//];
// 忽略目录：node_modules / 构建产物 / 测试报告 / 第三方 htmx 原版（未改源码，SHA256 校验）
const IGNORE_PATHS = ['node_modules', 'dist', 'coverage', 'playwright-report', 'test-results', 'public/htmx'];

function isExempt(rel) {
  const norm = rel.replace(/\\/g, '/');
  return EXEMPT.some((re) => re.test(norm));
}

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const p = join(dir, name);
    const rel = relative(process.cwd(), p).replace(/\\/g, '/');
    if (IGNORE_PATHS.some((d) => rel === d || rel.startsWith(`${d}/`))) continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (EXTS.has(extname(name))) out.push({ rel, p });
  }
}

const files = [];
for (const r of ROOTS) walk(r, files);

const over = [];
const hard = [];
for (const { rel, p } of files) {
  if (isExempt(rel)) continue;
  const lines = readFileSync(p, 'utf8').split(/\r?\n/).length;
  if (lines > HARD_LIMIT) hard.push({ rel, lines });
  else if (lines > LIMIT) over.push({ rel, lines });
}

if (over.length > 0) {
  console.error(`行数超过软上限 ${LIMIT}（需拆分；硬上限 ${HARD_LIMIT}）：`);
  for (const o of over) console.error(`  ${o.rel}: ${o.lines} 行`);
}
if (hard.length > 0) {
  console.error(`行数超过硬上限 ${HARD_LIMIT}（CI 失败）：`);
  for (const h of hard) console.error(`  ${h.rel}: ${h.lines} 行`);
}
if (hard.length > 0) process.exit(1);
if (over.length > 0) {
  console.error('请拆分上述文件至 ≤400 行（迁移/定义文件豁免）');
  process.exit(1);
}
console.log(`行数门禁通过：${files.length} 个文件全部 ≤${LIMIT} 行（硬上限 ${HARD_LIMIT}；迁移/定义文件豁免）`);
