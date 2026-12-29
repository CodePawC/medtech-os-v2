// 命名规范防回归检查（用户 2026-12-29 拍板）：仓库/包/镜像/文档 = medtech-os-v2（kebab）；
// 容器 = medtech-v2-*（kebab）；PG 库名/角色/upstream = medtech_v2*（snake）。
// 1) 全仓（排除 .git/node_modules/dist/coverage/playwright-report/test-results/public/htmx/package-lock.json）
//    禁止再出现 Neon 默认库名遗留 `neondb` 与旧容器名 `medtech-app-v2`；
// 2) docker-compose.yml 的 container_name 必须为 medtech-v2-*；POSTGRES_DB 默认值必须为 medtech_v2；
// 3) CI env 的 APP_DB_NAME 必须为 medtech_v2_ci；.env.example / README / deploy 脚本 / 测试 helper 中库名均为 medtech_v2*。
// 仅静态检查仓库文件，不连接任何服务器（AI 会话不操作生产）。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage', 'playwright-report', 'test-results']);
const IGNORE_FILES = new Set(['package-lock.json']);
const TEXT_EXTS = new Set(['.ts', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.sh', '.sql', '.conf', '.eta', '.css', '.example', '.html', '.txt', '']);

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(ROOT, full).replace(/\\/g, '/');
    if (IGNORE_DIRS.has(name)) continue;
    if (rel === 'public/htmx') continue;
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, out);
    } else if (!IGNORE_FILES.has(name)) {
      const dot = name.lastIndexOf('.');
      const ext = dot >= 0 ? name.slice(dot) : '';
      if (TEXT_EXTS.has(ext) || name === '.env.example' || name === 'Dockerfile') out.push(rel);
    }
  }
}

const files = [];
walk(ROOT, files);

const failures = [];
const BANNED = [
  [/neondb/gi, '禁止出现 Neon 默认库名遗留 neondb（应为 medtech_v2*）'],
  [/medtech-app-v2/gi, '禁止出现旧容器名 medtech-app-v2（应为 medtech-v2-*）'],
];

for (const rel of files) {
  // 本脚本自身含禁用词字面量（用于检测），跳过自检。
  if (rel === 'scripts/check-naming.mjs') continue;
  const text = readFileSync(join(ROOT, rel), 'utf8');
  for (const [re, msg] of BANNED) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const line = text.slice(0, m.index).split('\n').length;
      failures.push(`${rel}:${line} ${msg}（实际：${m[0]}）`);
    }
  }
}

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

// docker-compose.yml：container_name 必须 medtech-v2-*
const compose = read('docker-compose.yml');
const containerNames = [...compose.matchAll(/^\s*container_name:\s*(\S+)\s*$/gm)].map((m) => m[1]);
if (containerNames.length === 0) failures.push('docker-compose.yml 未扫描到任何 container_name');
for (const n of containerNames) {
  if (!/^medtech-v2-[a-z0-9-]+$/.test(n)) {
    failures.push(`docker-compose.yml container_name 必须匹配 medtech-v2-*（实际：${n}）`);
  }
}
for (const required of ['medtech-v2-app', 'medtech-v2-migrate', 'medtech-v2-postgres', 'medtech-v2-redis']) {
  if (!containerNames.includes(required)) {
    failures.push(`docker-compose.yml 缺少规范容器名 ${required}（实际：${containerNames.join(', ')}）`);
  }
}
if (!/POSTGRES_DB:\s*\$\{POSTGRES_DB:-medtech_v2\}/.test(compose)) {
  failures.push('docker-compose.yml POSTGRES_DB 默认值必须为 medtech_v2');
}
for (const m of compose.matchAll(/postgres:\/\/[^:\s]+:[^@\s]+@postgres:5432\/([a-z0-9_]+)/g)) {
  if (!/^medtech_v2/.test(m[1])) failures.push(`docker-compose.yml 默认库名必须为 medtech_v2*（实际：${m[1]}）`);
}

// CI env：APP_DB_NAME 与 DATABASE_URL* 库名必须 medtech_v2_ci
const ci = read('.github/workflows/ci.yml');
if (!/APP_DB_NAME:\s*medtech_v2_ci\b/.test(ci)) failures.push('.github/workflows/ci.yml APP_DB_NAME 必须为 medtech_v2_ci');
for (const m of ci.matchAll(/postgres:\/\/medtech_v2_[a-z]+:[^@\s]+@localhost:5432\/([a-z0-9_]+)/g)) {
  if (!/^medtech_v2_/.test(m[1])) failures.push(`.github/workflows/ci.yml 库名必须为 medtech_v2_*（实际：${m[1]}）`);
}

// 关键文件库名默认值
const DB_DEFAULTS = [
  ['.env.example', /APP_DB_NAME=medtech_v2_test/],
  ['deploy/postgres/init-roles.sh', /DB_NAME="\$\{POSTGRES_DB:-medtech_v2\}"/],
  ['deploy/backup/backup.sh', /DB_NAME="\$\{PGDATABASE:-medtech_v2\}"/],
  ['scripts/db-setup-roles.ts', /'medtech_v2_test'/],
  ['scripts/db-prepare-test.ts', /'medtech_v2_test'/],
  ['tests/helpers/integration-env.ts', /localhost:55432\/medtech_v2_test/],
  ['tests/helpers/unit-env.ts', /localhost:5432\/medtech_v2_unit/],
  ['tests/unit/env.test.ts', /localhost:5432\/medtech_v2'/],
];
for (const [rel, re] of DB_DEFAULTS) {
  if (!re.test(read(rel))) failures.push(`${rel} 库名默认值不符合规范（期望匹配 ${re}）`);
}

if (failures.length > 0) {
  console.error(`命名规范检查失败：${failures.length} 项`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `命名规范检查通过：${files.length} 个文件无 neondb / medtech-app-v2 遗留；${containerNames.length} 个容器名均为 medtech-v2-*；库名均为 medtech_v2*`,
);
