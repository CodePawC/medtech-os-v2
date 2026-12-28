// 行数门禁：单文件 ≤400 行（硬上限 600）；迁移文件（server/db/migrations/）与定义文件（definitions/）豁免。
// 另有蓝图 §2.2 专属上限：server/app.ts ≤150 行、server/server.ts ≤80 行（违反即 exit 1）。
// 依据：蓝图 §2.2 硬规则 1 + 目录结构注释。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const LIMIT = 400;
const HARD_LIMIT = 600;
/** 蓝图 §2.2 单文件专属上限（优先于通用 400 行）。 */
const FILE_LIMITS = new Map([
  ['server/app.ts', 150],
  ['server/server.ts', 80],
]);
const EXTS = new Set(['.ts', '.js', '.mjs', '.cjs', '.eta', '.css', '.sql']);
const ROOTS = ['server', 'public', 'scripts', 'tests'];
const EXEMPT = [/^server\/db\/migrations\//, /\/definitions\//];
// 忽略目录：node_modules / 构建产物 / 测试报告 / 第三方 htmx 原版（未改源码，SHA256 校验）
const IGNORE_PATHS = ['node_modules', 'dist', 'coverage', 'playwright-report', 'test-results', 'public/htmx'];

function isExempt(rel) {
  const norm = rel.replace(/\\/g, '/');
  return EXEMPT.some((re) => re.test(norm));
}

/** 行数：忽略文件末尾换行，与编辑器/wc -l 口径一致（如 159 行文件末尾有 \n 仍计 159 行）。 */
function countLines(text) {
  if (text.length === 0) return 0;
  return text.replace(/\r?\n$/, '').split(/\r?\n/).length;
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
const special = [];
for (const { rel, p } of files) {
  if (isExempt(rel)) continue;
  const lines = countLines(readFileSync(p, 'utf8'));
  const fileLimit = FILE_LIMITS.get(rel);
  if (lines > HARD_LIMIT) hard.push({ rel, lines });
  else if (fileLimit !== undefined && lines > fileLimit) special.push({ rel, lines, limit: fileLimit });
  else if (lines > LIMIT) over.push({ rel, lines });
}

if (hard.length > 0) {
  console.error(`行数超过硬上限 ${HARD_LIMIT}（CI 失败）：`);
  for (const h of hard) console.error(`  ${h.rel}: ${h.lines} 行`);
}
if (special.length > 0) {
  console.error('行数超过蓝图 §2.2 专属上限（CI 失败）：');
  for (const s of special) console.error(`  ${s.rel}: ${s.lines} 行 > ${s.limit} 行`);
}
if (over.length > 0) {
  console.error(`行数超过软上限 ${LIMIT}（需拆分；硬上限 ${HARD_LIMIT}）：`);
  for (const o of over) console.error(`  ${o.rel}: ${o.lines} 行`);
}
if (hard.length > 0 || special.length > 0 || over.length > 0) process.exit(1);
const specialNote = [...FILE_LIMITS.entries()].map(([f, l]) => `${f} ≤${l}`).join('、');
console.log(`行数门禁通过：${files.length} 个文件全部 ≤${LIMIT} 行（硬上限 ${HARD_LIMIT}；专属上限 ${specialNote}；迁移/定义文件豁免）`);
